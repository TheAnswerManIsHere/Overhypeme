/**
 * @purpose Keep the AI cost record whole over time: identifier-free daily totals, finality and the 120-day detail purge, coverage evidence, and the repair of render receipts
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 1 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Two layers*, *A process that stops mid-call*, *One accounting decision*,
 * *The completeness statement*; Issue #1435).
 *
 * - A day's totals are recomputed from its detail while the day is open, so a
 *   late bill corrects them once. A day is made final first, with its coverage
 *   frozen, and only then is its detail removed, all of it together.
 * - Coverage defaults to "unknown": a day is covered only when recording
 *   servers were observed in every ten-minute slot of it and no server
 *   started during it. A rollback to an older release writes nothing, so a gap
 *   never counts as coverage.
 * - The repair gives an image request that reached fal (or may have) a cost
 *   row when the live write never landed, through the same atomic decision as
 *   the live write, never for a day already final or before recording began.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  aiCostDaysTable,
  costRecordingObservationsTable,
  creditLedgerTable,
  imageGenerationRequestsTable,
  pictureEnlargementsTable,
  serverStartsTable,
  type AiCostInitiator,
} from "@workspace/db/schema";
import { codeVersion } from "../codeVersion";
import { logger } from "../logger";
import { WORKER_INSTANCE_ID } from "../workerHeartbeats";
import { pictureFunding, pictureRef } from "../credits/pictures";
import { withCostContext, type CostContext, type CostKind } from "./context";
import { intendedSize } from "../enlargements/recipe";
import { falSubmissionCost } from "./pricing";
import { ADVISORY_LOCK_KEYS } from "../advisoryLockKeys";
import { DAY_MS, noteWriteResult, utcDay, writeSubmission } from "./record";

/** Detail is kept this long, then removed a whole day at a time once the day is final. */
export const DETAIL_RETENTION_DAYS = 120;
const SLOT_MS = 10 * 60_000;
const SLOTS_PER_DAY = (24 * 60 * 60_000) / SLOT_MS;
/** A request this young may still be recorded by the live write. */
const REPAIR_MIN_AGE_MS = 60 * 60_000;
const REPAIR_BATCH = 500;

function release(): string | null {
  try {
    return codeVersion().commit ?? null;
  } catch {
    return null;
  }
}

/** Write this process's start, durably, with its release. Never throws. */
export async function noteServerStart(): Promise<void> {
  try {
    await db.insert(serverStartsTable).values({ instanceId: WORKER_INSTANCE_ID, release: release(), recordsCosts: true });
  } catch (err) {
    logger.warn({ err }, "[costLedger] could not record this server's start; days around it will read as unknown");
  }
}

/** Note that this recording server is up in the current ten-minute slot. Never throws. */
export async function observeRecording(now = new Date()): Promise<void> {
  const slot = new Date(Math.floor(now.getTime() / SLOT_MS) * SLOT_MS);
  try {
    await db.insert(costRecordingObservationsTable).values({ slot, instanceId: WORKER_INSTANCE_ID, release: release() }).onConflictDoNothing();
  } catch (err) {
    logger.warn({ err }, "[costLedger] could not note this recording server's presence");
  }
}

/** Whether `day` (YYYY-MM-DD) is covered, on the durable evidence. */
export async function dayCoverage(day: string): Promise<"covered" | "unknown"> {
  const start = new Date(`${day}T00:00:00.000Z`);
  const end = new Date(start.getTime() + DAY_MS);
  const [{ starts }] = (await db.execute(sql`
    SELECT count(*)::int AS starts FROM server_starts WHERE started_at >= ${start} AND started_at < ${end}
  `)).rows as Array<{ starts: number }>;
  if (starts > 0) return "unknown";
  const [{ slots }] = (await db.execute(sql`
    SELECT count(DISTINCT slot)::int AS slots FROM cost_recording_observations WHERE slot >= ${start} AND slot < ${end}
  `)).rows as Array<{ slots: number }>;
  return slots >= SLOTS_PER_DAY ? "covered" : "unknown";
}

/**
 * Recompute the totals of every open day that has detail and is still within
 * the detail's retention (an older day is recomputed once more as it is made
 * final). Three statements whatever the number of days. Returns the days.
 */
export async function recomputeOpenDays(now = new Date()): Promise<number> {
  const cutoff = utcDay(new Date(now.getTime() - DETAIL_RETENTION_DAYS * DAY_MS));
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.costLedgerUpkeep})`);
    const open = ((await tx.execute(sql`
      SELECT DISTINCT r.day::text AS day FROM ai_cost_records r
      LEFT JOIN ai_cost_days d ON d.day = r.day
      WHERE d.finalized_at IS NULL AND r.day >= ${cutoff}::date
    `)).rows as Array<{ day: string }>).map((r) => r.day);
    await recomputeDays(tx, open);
    return open.length;
  });
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Rebuild the totals of `days` from their detail. Under the upkeep lock, and a
 * final day is never touched: its detail may already be gone, so rebuilding
 * it would replace its totals with nothing (PR #1436 round 1, 4764930893).
 */
async function recomputeDays(tx: Tx, requested: string[]): Promise<void> {
  if (requested.length === 0) return;
  const asked = sql`ARRAY[${sql.join(requested.map((d) => sql`${d}`), sql`, `)}]::date[]`;
  const final = new Set(((await tx.execute(sql`
    SELECT day::text AS day FROM ai_cost_days WHERE day = ANY(${asked}) AND finalized_at IS NOT NULL
  `)).rows as Array<{ day: string }>).map((r) => r.day));
  const days = requested.filter((d) => !final.has(d));
  if (days.length === 0) return;
  const list = sql`ARRAY[${sql.join(days.map((d) => sql`${d}`), sql`, `)}]::date[]`;
  await tx.execute(sql`DELETE FROM ai_cost_daily_totals WHERE day = ANY(${list})`);
  await tx.execute(sql`
    INSERT INTO ai_cost_daily_totals (day, provider, endpoint, kind, initiator, funding, submissions, recorded_usd, billed_usd, unmatched_recorded_usd)
    SELECT day, provider, endpoint, kind, initiator, funding, count(*)::int,
           sum(recorded_cost_usd),
           coalesce(sum(billed_usd) FILTER (WHERE bill_state = 'billed'), 0),
           coalesce(sum(recorded_cost_usd) FILTER (WHERE bill_state <> 'billed'), 0)
    FROM ai_cost_records WHERE day = ANY(${list})
    GROUP BY day, provider, endpoint, kind, initiator, funding
  `);
  await tx.insert(aiCostDaysTable).values(days.map((day) => ({ day }))).onConflictDoNothing();
  // Member pictures delivered each day, for the cost per picture (increment 2).
  // Never lowered: a delivered picture's attempt row can go with its account,
  // and the count is the service's, not the person's.
  await tx.execute(sql`
    UPDATE ai_cost_days d SET pictures_delivered = GREATEST(coalesce(d.pictures_delivered, 0), coalesce(c.n, 0))
    FROM (SELECT day, (SELECT count(*)::int FROM image_prompt_attempts a
                       WHERE a.member_delivered_at >= day::timestamp AT TIME ZONE 'UTC'
                         AND a.member_delivered_at < (day + 1)::timestamp AT TIME ZONE 'UTC') AS n
          FROM unnest(${list}) AS day) c
    WHERE d.day = c.day
  `);
}

/**
 * Make one day final: recompute it, freeze its coverage, remove its detail, in
 * one transaction under the upkeep lock. False, changing nothing, when the
 * day is already final: a day is selected before the lock is taken, and
 * another run may have finished it since (PR #1436 round 1, 4764930893).
 */
export async function finalizeDay(day: string, now = new Date()): Promise<boolean> {
  const coverage = await dayCoverage(day);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.costLedgerUpkeep})`);
    const [already] = await tx.select({ f: aiCostDaysTable.finalizedAt }).from(aiCostDaysTable).where(eq(aiCostDaysTable.day, day)).limit(1);
    if (already?.f) return false;
    await recomputeDays(tx, [day]);
    await tx.update(aiCostDaysTable).set({ finalizedAt: now, coverage }).where(eq(aiCostDaysTable.day, day));
    await tx.execute(sql`DELETE FROM ai_cost_records WHERE day = ${day}::date`);
    return true;
  });
}

/**
 * Make final every day older than the detail's retention: recompute it once
 * more, freeze its coverage, then remove its detail, all in one transaction.
 * Returns the days finalized.
 */
export async function finalizeExpiredDays(now = new Date()): Promise<number> {
  const cutoff = utcDay(new Date(now.getTime() - DETAIL_RETENTION_DAYS * DAY_MS));
  const days = (await db.execute(sql`
    SELECT DISTINCT r.day::text AS day FROM ai_cost_records r
    LEFT JOIN ai_cost_days d ON d.day = r.day
    WHERE r.day < ${cutoff}::date AND d.finalized_at IS NULL
    ORDER BY 1
  `)).rows as Array<{ day: string }>;
  let done = 0;
  for (const { day } of days) if (await finalizeDay(day, now)) done++;
  // The evidence of finalized days is no longer needed.
  await db.delete(costRecordingObservationsTable).where(lt(costRecordingObservationsTable.slot, new Date(`${cutoff}T00:00:00.000Z`)));
  return done;
}

const PRODUCER_KIND: Record<string, CostKind> = {
  product_render: "member_picture",
  review_render: "review_render",
  eval_render: "engine_comparison",
  comparison_cell: "engine_comparison",
  picture_enlargement: "picture_enlargement",
};

const ACTOR_INITIATOR: Record<string, AiCostInitiator> = {
  member: "member",
  admin: "admin",
  anonymous: "visitor",
  system: "system",
};

/**
 * A "Max it" request names a factor, not a size: the repair prices it at the size the run was making (M8,
 * D3): its planned output, or for a run from before the plan was stored, the original's size the run
 * recorded before it submitted times its factor. Undefined for any other request.
 */
async function enlargementOutputSize(runId: number | null): Promise<{ width: number; height: number } | undefined> {
  if (runId == null) return undefined;
  const t = pictureEnlargementsTable;
  const [run] = await db.select({ w: t.sourceWidth, h: t.sourceHeight, iw: t.intendedWidth, ih: t.intendedHeight, factor: t.factor }).from(t).where(eq(t.id, runId)).limit(1);
  if (run?.iw && run.ih) return { width: run.iw, height: run.ih };
  if (!run?.w || !run.h) return undefined;
  return intendedSize({ width: run.w, height: run.h }, Number(run.factor));
}

/**
 * What a repaired request's cost is recorded under. A member picture's funding
 * is read back from the lot it drew, by the rule its admission used, so a
 * repair never counts a paying member's delivered picture as uncovered (Issue
 * #2071); its return, if it failed, is read later like any other. Anything
 * whose funding cannot be told stays unpaid: a fault errs towards the tripwire.
 */
async function repairedAttribution(row: { producer: string; actorUserId: string | null; attemptId: number | null; enlargementId: number | null }): Promise<Pick<CostContext, "funding" | "accountId" | "attemptId">> {
  const accountId = row.actorUserId && (row.producer === "product_render" || row.producer === "picture_enlargement") ? { accountId: row.actorUserId } : {};
  if (row.producer !== "product_render" || row.attemptId == null) return { funding: "unpaid", ...accountId };
  const [spend] = await db.select({ lotId: creditLedgerTable.lotId }).from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.kind, "picture_spend"), eq(creditLedgerTable.ref, pictureRef(row.attemptId)))).limit(1);
  return { funding: spend?.lotId != null ? await pictureFunding(spend.lotId, db) : "unpaid", attemptId: row.attemptId, ...accountId };
}

/**
 * Give every image request that reached fal, or may have, a cost row when the
 * live write never landed.
 */
export async function repairRenderReceipts(now = new Date()): Promise<{ confirmed: number; possible: number; failed: number }> {
  const counts = { confirmed: 0, possible: 0, failed: 0 };
  const [firstStart] = await db.select({ at: serverStartsTable.startedAt }).from(serverStartsTable)
    .where(eq(serverStartsTable.recordsCosts, true)).orderBy(serverStartsTable.startedAt).limit(1);
  if (!firstStart) return counts; // no recording server has ever started: nothing is owed
  const rows = await db.select().from(imageGenerationRequestsTable).where(and(
    isNull(imageGenerationRequestsTable.costRecordedAt),
    gte(imageGenerationRequestsTable.createdAt, firstStart.at),
    lt(imageGenerationRequestsTable.createdAt, new Date(now.getTime() - REPAIR_MIN_AGE_MS)),
    // A day past the detail's retention is final or about to be: never repaired.
    gte(imageGenerationRequestsTable.createdAt, new Date(now.getTime() - DETAIL_RETENTION_DAYS * DAY_MS)),
    // Only a request the loop below would repair, chosen before the batch's
    // limit: rows it skips (refused by the AI pause, increment 4) would
    // otherwise fill every batch and starve the ones owed. A null status is
    // the uncertain case the repair exists for, so it is kept explicitly.
    or(
      isNotNull(imageGenerationRequestsTable.vendorRequestId),
      isNull(imageGenerationRequestsTable.vendorStatus),
      inArray(imageGenerationRequestsTable.vendorStatus, ["FAILED", "LOST"]),
    ),
  )).orderBy(imageGenerationRequestsTable.id).limit(REPAIR_BATCH);
  const finalDays = new Set((await db.select({ day: aiCostDaysTable.day }).from(aiCostDaysTable).where(isNotNull(aiCostDaysTable.finalizedAt))).map((d) => d.day));
  for (const row of rows) {
    if (finalDays.has(utcDay(row.createdAt))) continue;
    // Confirmed: fal gave its id. Failed: fal answered with an error, so it
    // did not take the request. Possible: no id, and no answer we can trust.
    // Refused before it was sent (the AI pause, increment 4): none.
    const status = row.vendorStatus;
    const outcome = row.vendorRequestId ? "answered" : status === "FAILED" ? "failed" : status === "LOST" || status == null ? "uncertain" : null;
    if (!outcome) continue;
    const cost = await withCostContext({ outputSize: await enlargementOutputSize(row.enlargementId) }, () => falSubmissionCost(row.endpointId, row.request));
    try {
      const wrote = await writeSubmission(
        { provider: "fal", endpoint: row.endpointId, outcome, usd: cost.usd, basis: cost.basis, providerRequestId: row.vendorRequestId, at: row.createdAt },
        {
          kind: PRODUCER_KIND[row.producer] ?? "unlabelled",
          initiator: ACTOR_INITIATOR[row.actorKind] ?? "system",
          ...(await repairedAttribution(row)),
          generationRequestId: row.id,
        },
      );
      noteWriteResult("repair", "fal", true);
      if (wrote) counts[outcome === "answered" ? "confirmed" : outcome === "failed" ? "failed" : "possible"]++;
    } catch (err) {
      logger.warn({ err, generationRequestId: row.id }, "[costLedger] the receipt repair could not record a request");
      noteWriteResult("repair", "fal", false);
    }
  }
  return counts;
}
