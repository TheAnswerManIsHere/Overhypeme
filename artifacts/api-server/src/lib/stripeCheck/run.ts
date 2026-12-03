/**
 * @purpose One run of the automatic check against Stripe: reads Stripe through the comparison, records what it found on the worklist, resolves what a complete read shows put right, moves coverage, and raises one alert per newly found item — as a job on the job lanes, started daily or by an admin.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4a (plan section E, *The check runs itself*;
 * Issue #1494). Increment 4b adds the repair and replay steps between the
 * comparison and the record; until then every finding is recorded and
 * escalated, and nothing is changed.
 *
 * The rules a run keeps:
 *
 *  - **Only a complete run resolves anything or moves coverage.** A truncated
 *    list, an unreadable object or Stripe being unavailable leaves every open
 *    item open and the discovery mark where it was, so the next complete run
 *    covers the same ground; an interruption of any length is covered, never
 *    lost behind a fixed lookback.
 *  - **An item stays open until fresh verification shows it resolved.** A
 *    complete run resolves an open item only when it read the item's object
 *    and found nothing of that kind; an object no list reaches any more (a
 *    checkout older than the window) is read again by its id.
 *  - **One push per newly found item, never one for re-observing.** Once-only
 *    comes from the item's own `announced_at`, set in the same statement that
 *    decides to announce; an item resolved and found again is a new episode
 *    and is announced again.
 *  - **A change still being delivered is not a finding yet.** An object with
 *    a Stripe event in the last `IN_FLIGHT_MS` is left out of this run's
 *    findings and its resolution alike: the webhook is on its way.
 *  - **A completed run is recorded for the health check**
 *    (`recordTaskCompleted("stripe_check")`), so a check that stops completing
 *    reads as overdue there and pages, like every other scheduled task.
 */
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  type StripeCheckRunSummary,
} from "@workspace/db/schema";
import { enqueueJob, registerJobHandler, terminalFailure, type ClaimedJobRow, type JobHandler } from "../asyncJobs";
import { getVerifiedStripeClient } from "../stripeClient";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { recordTaskCompleted } from "../recurringTasks";
import { reportOperationalAlert } from "../operationalAlerts";
import type { StripeApi } from "../stripeApi";
import { logger } from "../logger";
import type { AdminAction } from "@workspace/api-zod";
import { declaredAccountId, readCoverage } from "./state";
import { checkAgainstStripe, type CheckOutcome, type Finding } from "./compare";

export const STRIPE_CHECK_QUEUE = "stripe_check";
/** One run at a time across every server: the job's dedupe key. */
const DEDUPE_KEY = "stripe-check";
/** How far before the discovery mark each run starts again, so a checkout completed at the edge is never missed. */
export const COVERAGE_OVERLAP_MS = 24 * 60 * 60_000;
/**
 * Where discovery starts for an account and mode never checked: the day the
 * checkout route began tagging this app's objects (decisions.md, 2026-10-28).
 * An untagged checkout is never ours by the check's test, so nothing earlier
 * could be found.
 */
export const CHECK_ORIGIN = new Date("2026-10-28T00:00:00Z");
/** A change younger than this may still be on its way by webhook. */
export const IN_FLIGHT_MS = 15 * 60_000;
/** How often the check runs on its own. */
export const STRIPE_CHECK_CADENCE_MS = 24 * 60 * 60_000;

export type StripeCheckActor = { kind: "schedule" } | { kind: "admin"; adminId: string };

// ─── Test seams ─────────────────────────────────────────────────────────────

interface RunDeps {
  client: () => Promise<{ client: StripeApi; liveMode: boolean }>;
  now: () => Date;
  missedObjectIds: () => Promise<Set<string>>;
}
const realDeps: RunDeps = {
  client: () => getVerifiedStripeClient(),
  now: () => new Date(),
  missedObjectIds: async () => {
    // Imported at call time: the health check reads this module's state.
    const { compareStripeEvents } = await import("../operationalHealth");
    const c = await compareStripeEvents();
    return new Set(c.status === "ok" ? c.missing.flatMap((m) => m.objectIds) : []);
  },
};
let deps: RunDeps = realDeps;
export function __setStripeCheckDepsForTest(next: Partial<RunDeps> | null): void {
  deps = next ? { ...realDeps, ...next } : realDeps;
}

// ─── The run ────────────────────────────────────────────────────────────────

/** Ids named by events Stripe created in the last `IN_FLIGHT_MS`: changes still being delivered. */
async function inFlightObjectIds(stripe: StripeApi, now: Date): Promise<Set<string> | null> {
  const ids = new Set<string>();
  try {
    let startingAfter: string | undefined;
    for (let page = 0; page < 10; page++) {
      const list = await stripe.events.list({
        created: { gte: Math.floor((now.getTime() - IN_FLIGHT_MS) / 1000) },
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      for (const e of list.data) {
        const o = (e.data?.object ?? {}) as unknown as Record<string, unknown>;
        for (const key of ["id", "payment_intent", "invoice", "subscription", "charge"]) {
          const v = o[key];
          if (typeof v === "string") ids.add(v);
          else if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") ids.add((v as { id: string }).id);
        }
      }
      if (!list.has_more || list.data.length === 0) return ids;
      startingAfter = list.data[list.data.length - 1]!.id;
    }
    return null;
  } catch (err) {
    logger.warn({ err }, "[stripeCheck] recent events could not be read");
    return null;
  }
}

async function writeCoverage(accountId: string, live: boolean, set: Partial<typeof stripeCheckCoverageTable.$inferInsert>): Promise<void> {
  await db.insert(stripeCheckCoverageTable).values({ accountId, livemode: live, ...set })
    .onConflictDoUpdate({ target: [stripeCheckCoverageTable.accountId, stripeCheckCoverageTable.livemode], set });
}

const identity = (objectId: string, kind: string) => `${objectId}\u0000${kind}`;

/**
 * Record a run's findings on the worklist: a new item is inserted, an open
 * one re-verified, a resolved one reopened as a new episode. Returns how many
 * items were new (inserted or reopened).
 */
async function recordFindings(accountId: string, live: boolean, findings: Finding[], explained: Set<string>, now: Date): Promise<number> {
  let fresh = 0;
  for (const f of findings) {
    const isExplained = f.relatedIds.some((id) => explained.has(id));
    const [row] = await db.insert(stripeCheckItemsTable).values({
      accountId, livemode: live, objectId: f.objectId, kind: f.kind, action: f.action,
      userId: f.userId, sentence: f.sentence, explained: isExplained,
      firstSeenAt: now, lastVerifiedAt: now,
    }).onConflictDoUpdate({
      target: [stripeCheckItemsTable.accountId, stripeCheckItemsTable.livemode, stripeCheckItemsTable.objectId, stripeCheckItemsTable.kind],
      set: {
        action: f.action, userId: f.userId, sentence: f.sentence, explained: isExplained, lastVerifiedAt: now,
        // A resolved item found again is a new episode: open, unannounced, first seen now.
        status: "open",
        episode: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN ${stripeCheckItemsTable.episode} + 1 ELSE ${stripeCheckItemsTable.episode} END`,
        firstSeenAt: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN ${now.toISOString()}::timestamptz ELSE ${stripeCheckItemsTable.firstSeenAt} END`,
        announcedAt: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN NULL ELSE ${stripeCheckItemsTable.announcedAt} END`,
        resolvedAt: null,
      },
    }).returning({ announcedAt: stripeCheckItemsTable.announcedAt });
    if (row && row.announcedAt === null) fresh += 1;
  }
  return fresh;
}

/** Resolve the open items a complete read verified gone. Returns how many. */
async function resolveVerified(accountId: string, live: boolean, outcome: CheckOutcome, deferred: Set<string>, now: Date): Promise<number> {
  const open = await db.select({ id: stripeCheckItemsTable.id, objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind })
    .from(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.accountId, accountId), eq(stripeCheckItemsTable.livemode, live), eq(stripeCheckItemsTable.status, "open")));
  const found = new Set(outcome.findings.map((f) => identity(f.objectId, f.kind)));
  const gone = open.filter((i) => outcome.examined.has(i.objectId) && !deferred.has(i.objectId) && !found.has(identity(i.objectId, i.kind)));
  if (gone.length === 0) return 0;
  await db.update(stripeCheckItemsTable)
    .set({ status: "resolved", resolvedAt: now, lastVerifiedAt: now })
    .where(and(inArray(stripeCheckItemsTable.id, gone.map((g) => g.id)), eq(stripeCheckItemsTable.status, "open")));
  return gone.length;
}

/**
 * Announce every open, unannounced item: marks them announced and returns how
 * many were marked. The mark and the decision are one statement, so two runs
 * can never both announce the same item.
 */
async function announceNew(accountId: string, live: boolean, now: Date): Promise<number> {
  const marked = await db.update(stripeCheckItemsTable)
    .set({ announcedAt: now })
    .where(and(
      eq(stripeCheckItemsTable.accountId, accountId), eq(stripeCheckItemsTable.livemode, live),
      eq(stripeCheckItemsTable.status, "open"), sql`${stripeCheckItemsTable.announcedAt} IS NULL`,
    ))
    .returning({ id: stripeCheckItemsTable.id });
  return marked.length;
}

async function countOpen(accountId: string, live: boolean): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.accountId, accountId), eq(stripeCheckItemsTable.livemode, live), eq(stripeCheckItemsTable.status, "open")));
  return row?.n ?? 0;
}

export interface StripeCheckRunResult { summary: StripeCheckRunSummary; accountId: string; livemode: boolean }

/**
 * One run, start to end. Never throws for anything Stripe does: a Stripe that
 * cannot be reached is an incomplete run, recorded and alerted.
 */
export async function runStripeCheck(actor: StripeCheckActor, jobId: number | null = null): Promise<StripeCheckRunResult> {
  const startedAt = deps.now();
  const actorLabel = actor.kind === "schedule" ? "schedule" : actor.adminId;
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  const base = { jobId, startedAt: startedAt.toISOString(), actor: actorLabel };
  if (!accountId) {
    // Nothing to key coverage on, and nothing could be compared honestly.
    logger.error({ live }, "[stripeCheck] no Stripe account is declared for the active mode — the check cannot run");
    reportOperationalAlert("stripe_check", { newItems: 0, open: 0, incomplete: "no Stripe account is declared for the active mode" });
    const summary: StripeCheckRunSummary = { ...base, finishedAt: deps.now().toISOString(), complete: false, incomplete: ["no Stripe account is declared for the active mode"], windowFrom: startedAt.toISOString(), windowTo: startedAt.toISOString(), examined: 0, findings: 0, newItems: 0, resolved: 0, open: 0, passedOverDeleted: 0 };
    return { summary, accountId: "undeclared", livemode: live };
  }

  const coverage = await readCoverage(accountId, live);
  const previousComplete = coverage?.lastRunComplete ?? true;
  const windowFrom = coverage?.discoveredThrough ? new Date(coverage.discoveredThrough.getTime() - COVERAGE_OVERLAP_MS) : CHECK_ORIGIN;
  const windowTo = new Date(startedAt.getTime() - IN_FLIGHT_MS);
  await writeCoverage(accountId, live, { runProgress: { jobId, startedAt: startedAt.toISOString(), step: "reading", examined: 0 } });

  const progress = (examined: number) => {
    void writeCoverage(accountId, live, { runProgress: { jobId, startedAt: startedAt.toISOString(), step: "reading", examined } })
      .catch((err: unknown) => logger.warn({ err }, "[stripeCheck] progress could not be saved"));
  };

  let outcome: CheckOutcome;
  let deferred = new Set<string>();
  let explained = new Set<string>();
  try {
    const { client, liveMode } = await deps.client();
    if (liveMode !== live) throw new Error("the Stripe mode changed as the check started");
    const openRows = await db.select({ objectId: stripeCheckItemsTable.objectId }).from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, accountId), eq(stripeCheckItemsTable.livemode, live), eq(stripeCheckItemsTable.status, "open")));
    outcome = await checkAgainstStripe({ stripe: client, live, windowFrom, windowTo, progress }, [...new Set(openRows.map((r) => r.objectId))]);
    const recent = await inFlightObjectIds(client, deps.now());
    if (recent === null) outcome = { ...outcome, complete: false, incomplete: [...outcome.incomplete, "Stripe's recent events could not be read, so changes still being delivered could not be told apart"] };
    else deferred = recent;
    explained = await deps.missedObjectIds().catch(() => new Set<string>());
  } catch (err) {
    logger.warn({ err }, "[stripeCheck] Stripe could not be reached");
    outcome = { complete: false, incomplete: ["Stripe could not be reached"], findings: [], examined: new Set(), passedOverDeleted: 0 };
  }

  await writeCoverage(accountId, live, { runProgress: { jobId, startedAt: startedAt.toISOString(), step: "recording", examined: outcome.examined.size } });
  const now = deps.now();
  const findings = outcome.findings.filter((f) => !f.relatedIds.some((id) => deferred.has(id)));
  await recordFindings(accountId, live, findings, explained, now);
  const resolved = outcome.complete ? await resolveVerified(accountId, live, { ...outcome, findings }, deferred, now) : 0;
  const newItems = await announceNew(accountId, live, now);
  const open = await countOpen(accountId, live);

  const summary: StripeCheckRunSummary = {
    ...base,
    finishedAt: now.toISOString(),
    complete: outcome.complete,
    incomplete: outcome.incomplete,
    windowFrom: windowFrom.toISOString(),
    windowTo: windowTo.toISOString(),
    examined: outcome.examined.size,
    findings: findings.length,
    newItems,
    resolved,
    open,
    passedOverDeleted: outcome.passedOverDeleted,
  };
  await writeCoverage(accountId, live, {
    lastRunAt: now,
    lastRunComplete: outcome.complete,
    lastRunSummary: summary,
    runProgress: null,
    ...(outcome.complete ? { discoveredThrough: windowTo, lastCompleteRunAt: now } : {}),
  });

  if (newItems > 0) {
    reportOperationalAlert("stripe_check", { newItems, open, mode: live ? "live" : "test" });
  } else if (!outcome.complete && previousComplete) {
    // Once on the change to incomplete; the health check stays unhealthy meanwhile (overdue).
    reportOperationalAlert("stripe_check", { newItems: 0, open, mode: live ? "live" : "test", incomplete: outcome.incomplete.slice(0, 3).join("; ") });
  }
  if (outcome.complete) await recordTaskCompleted("stripe_check");
  // Every finished check is in admin History, under the automatic actor
  // (no actor id) or the admin who pressed Check now.
  await db.insert(adminActionsTable).values({
    actorId: actor.kind === "admin" ? actor.adminId : null,
    action: "stripe_check_run" satisfies AdminAction,
    detail: { mode: live ? "live" : "test", ...summary },
  }).catch((err: unknown) => logger.warn({ err }, "[stripeCheck] the run could not be recorded in admin History"));

  logger.info({ summary }, "[stripeCheck] run finished");
  return { summary, accountId, livemode: live };
}

// ─── The job ────────────────────────────────────────────────────────────────

const handler: JobHandler = {
  async run(payload: unknown, row: ClaimedJobRow) {
    const p = (payload ?? {}) as { actor?: string };
    const actor: StripeCheckActor = p.actor && p.actor !== "schedule" ? { kind: "admin", adminId: p.actor } : { kind: "schedule" };
    try {
      const { summary } = await runStripeCheck(actor, row.id);
      return { ok: true, result: summary };
    } catch (err) {
      logger.error({ err }, "[stripeCheck] run failed");
      return terminalFailure("stripe_check_failed", err instanceof Error ? err.message : String(err));
    }
  },
};

export function registerStripeCheckHandler(): void {
  registerJobHandler(STRIPE_CHECK_QUEUE, handler, { lane: "bulk", executionLimitMs: 20 * 60_000 });
}

/** Start a run; one already queued or running is returned instead of a second. */
export async function enqueueStripeCheck(actor: StripeCheckActor): Promise<{ jobId: number; alreadyRunning: boolean }> {
  const r = await enqueueJob({
    queue: STRIPE_CHECK_QUEUE,
    payload: { actor: actor.kind === "schedule" ? "schedule" : actor.adminId },
    dedupeKey: DEDUPE_KEY,
    maxAttempts: 1,
  });
  return { jobId: r.jobId, alreadyRunning: !r.inserted };
}

/**
 * The scheduled step: queue a run unless one ran inside the cadence. Every
 * server arms the timer, so this is what keeps several from each queuing a
 * run a day; the dedupe key keeps two from running at once.
 */
export async function scheduledStripeCheck(now = new Date()): Promise<void> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (accountId) {
    const coverage = await readCoverage(accountId, live);
    if (coverage?.lastRunAt && now.getTime() - coverage.lastRunAt.getTime() < STRIPE_CHECK_CADENCE_MS - 60 * 60_000) return;
  }
  await enqueueStripeCheck({ kind: "schedule" });
}

export { readStripeCheckState, type StripeCheckState } from "./state";

/** Resolved items are kept for 90 days after resolution, then purged (the webhook audit's window). */
export const RESOLVED_ITEM_RETENTION_DAYS = 90;
export async function purgeResolvedStripeCheckItems(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RESOLVED_ITEM_RETENTION_DAYS * 24 * 60 * 60_000);
  const gone = await db.delete(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.status, "resolved"), lt(stripeCheckItemsTable.resolvedAt, cutoff)))
    .returning({ id: stripeCheckItemsTable.id });
  return gone.length;
}

