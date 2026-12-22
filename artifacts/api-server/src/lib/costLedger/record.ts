/**
 * @purpose Write one provider submission into the AI cost record, detached from the work, and ring only when recording keeps failing
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 1 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *When the row is written*, *One accounting decision, shared by every
 * writer*; Issue #1435).
 *
 * - **Never blocks, slows or fails the work** (Must Not Change): the caller
 *   gets no promise to wait on and no error.
 * - **One accounting decision.** A render submission carries its image
 *   request row; the cost row is inserted only if that row's
 *   `cost_recorded_at` was still unset, in the same transaction, so the
 *   receipt repair and this writer never both count it.
 * - **Deletion is respected.** The same transaction holds the requester's
 *   user row FOR SHARE; a purge locks it FOR UPDATE before blanking request
 *   ids, so a write racing a deletion either lands before the blank (and is
 *   blanked) or finds no user (and stores no request id).
 * - **Persistent failure only** (David, 2026-12-02): failures are counted per
 *   writer and provider. Two arms ring, each once: a run of three failures
 *   with no success in it (however far apart, so a quiet site still rings),
 *   which any success ends, so the next run rings again; and five failures in
 *   30 minutes outnumbering that stream's successes, which re-arms only once
 *   successes hold the window again. A single failure never rings. The state
 *   lives in the process and the alert goes by the database-independent
 *   route.
 */
import { eq, isNull, and, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  aiAccountCostsTable,
  aiCostRecordsTable,
  imageGenerationRequestsTable,
  usersTable,
  type AiCostBasis,
  type AiCostOutcome,
  type AiCostProvider,
} from "@workspace/db/schema";
import { purgedSpendOf } from "../credits/pictures";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { addDeletedReturn } from "./uncovered";
import { currentCostContext, type CostContext } from "./context";

export interface Submission {
  provider: AiCostProvider;
  endpoint: string;
  outcome: AiCostOutcome;
  usd: number;
  basis: AiCostBasis;
  providerRequestId?: string | null;
  /** When it was sent; defaults to now. */
  at?: Date;
}

/**
 * Who wrote: the live seam, the receipt repair, the engine comparison's
 * settlement, or the Operations page's spend-recording drill (launch Phase 18,
 * increment 3), whose stream is its own and records nothing.
 */
export type CostWriter = "seam" | "repair" | "comparison" | "drill";
/** A stream's provider: a real one, or the drill's own. */
export type CostStreamProvider = AiCostProvider | "drill";

// ── Episodes ─────────────────────────────────────────────────────────

const WINDOW_MS = 30 * 60_000;
const CONSECUTIVE_TO_RING = 3;
const WINDOW_FAILURES_TO_RING = 5;

interface Stream {
  consecutive: number;
  events: Array<{ at: number; ok: boolean }>;
  /** This run of failures has rung; the next success ends the run. */
  runRang: boolean;
  /** The window arm has rung; it re-arms once successes hold the window. */
  windowRang: boolean;
}

const streams = new Map<string, Stream>();

function stream(key: string): Stream {
  let s = streams.get(key);
  if (!s) streams.set(key, (s = { consecutive: 0, events: [], runRang: false, windowRang: false }));
  return s;
}

/** Note one write's result for a stream; returns true when this result rang. Exported for tests. */
export function noteWriteResult(writer: CostWriter, provider: CostStreamProvider, ok: boolean, now = Date.now()): boolean {
  const s = stream(`${writer}:${provider}`);
  s.events.push({ at: now, ok });
  while (s.events.length && s.events[0]!.at < now - WINDOW_MS) s.events.shift();
  const failures = s.events.filter((e) => !e.ok).length;
  const successes = s.events.length - failures;
  if (ok) {
    // Recovery is a success, never a quiet interval.
    s.consecutive = 0;
    s.runRang = false;
    if (failures <= successes) s.windowRang = false;
    return false;
  }
  s.consecutive += 1;
  const runArm = s.consecutive >= CONSECUTIVE_TO_RING && !s.runRang;
  const windowArm = failures >= WINDOW_FAILURES_TO_RING && failures > successes && !s.windowRang;
  if (runArm || windowArm) {
    // One ring covers both arms for this outage: the run arm re-arms at the
    // next success, the window arm once successes hold the window again.
    s.runRang = true;
    s.windowRang = true;
    reportOperationalAlert("unrecorded_spend", { what: "ai_cost_record", writer, provider, consecutive: s.consecutive, failuresIn30m: failures });
    return true;
  }
  return false;
}

/** Starts one stream afresh (the drill's own, so every drill begins from the same state). */
export function resetCostStream(writer: CostWriter, provider: CostStreamProvider): void {
  streams.delete(`${writer}:${provider}`);
}

/** Whether a stream's run arm would ring on its next run of failures: no run is in progress that has rung. */
export function costStreamRunArmed(writer: CostWriter, provider: CostStreamProvider): boolean {
  return !(streams.get(`${writer}:${provider}`)?.runRang ?? false);
}

/** Test-only reset. */
export function __resetCostEpisodesForTests(): void {
  streams.clear();
}

// ── The write ────────────────────────────────────────────────────────

/** The UTC day a moment falls on, as the record keys it (YYYY-MM-DD). */
export function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export const DAY_MS = 24 * 60 * 60_000;

/** When the UTC day after `d`'s starts: an account's daily stop lifts then. */
export function nextUtcDay(d: Date = new Date()): Date {
  return new Date(Date.parse(`${utcDay(d)}T00:00:00.000Z`) + DAY_MS);
}

/** A YYYY-MM-DD day, as the ledger writes one. */
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Inclusive count of days from `from` to `to`. */
export function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;
}

/** Every UTC day from `from` to `to` (YYYY-MM-DD), both included, oldest first. */
export function utcDaysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00.000Z`); t <= Date.parse(`${to}T00:00:00.000Z`); t += DAY_MS) out.push(utcDay(new Date(t)));
  return out;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Say whose submission a ledger row was, in the ledger row's own transaction,
 * so the two never disagree on an amount and neither writer counts one twice.
 * The account is held FOR SHARE, as above: an account already gone gets no
 * row, and a purge waits for this one and then removes it. A bought picture
 * its deletion noted as returned still joins the day's figure, anonymously.
 */
async function attribute(tx: Tx, sub: Submission, ctx: CostContext, day: string, at: Date): Promise<void> {
  const [owner] = ctx.accountId ? await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, ctx.accountId)).for("share") : [];
  if (!owner) {
    if (ctx.funding === "paid" && ctx.attemptId != null && (await purgedSpendOf(ctx.attemptId, tx)) === "returned") await addDeletedReturn(tx, day, sub.usd.toFixed(6));
    return;
  }
  await tx.insert(aiAccountCostsTable).values({
    userId: owner.id, day, attemptId: ctx.attemptId ?? null, costUsd: sub.usd.toFixed(6), funding: ctx.funding, occurredAt: at,
  });
}

/**
 * Write one submission with `ctx`. Resolves to whether a row was inserted;
 * throws on a database failure (the detached wrapper counts it). Exported for
 * the receipt repair and tests; the seam calls `recordSubmission`.
 */
export async function writeSubmission(sub: Submission, ctx: CostContext): Promise<boolean> {
  const at = sub.at ?? new Date();
  const values = {
    occurredAt: at,
    day: utcDay(at),
    provider: sub.provider,
    endpoint: sub.endpoint,
    kind: ctx.kind ?? "unlabelled",
    initiator: ctx.initiator,
    funding: ctx.funding,
    outcome: sub.outcome,
    recordedCostUsd: sub.usd.toFixed(6),
    costBasis: sub.basis,
    providerRequestId: sub.providerRequestId ?? null,
  };
  if (ctx.generationRequestId == null) {
    if (!ctx.accountId) await db.insert(aiCostRecordsTable).values(values);
    else {
      await db.transaction(async (tx) => {
        await tx.insert(aiCostRecordsTable).values(values);
        await attribute(tx, sub, ctx, values.day, at);
      });
    }
    return true;
  }
  const requestId = ctx.generationRequestId;
  return db.transaction(async (tx) => {
    // The receipt (fal's id on the request row) is published in this same
    // transaction, before the cost row that carries it: the purge finds cost
    // rows through that receipt, so a cost row whose receipt it could not yet
    // see would escape the purge (PR #1436 round 1, finding 4764930897).
    const [marked] = await tx
      .update(imageGenerationRequestsTable)
      .set({
        costRecordedAt: new Date(),
        ...(values.providerRequestId ? { vendorRequestId: sql`coalesce(${imageGenerationRequestsTable.vendorRequestId}, ${values.providerRequestId})` } : {}),
      })
      .where(and(eq(imageGenerationRequestsTable.id, requestId), isNull(imageGenerationRequestsTable.costRecordedAt)))
      .returning({ actorUserId: imageGenerationRequestsTable.actorUserId });
    if (!marked) return false; // already counted (by the repair, or an earlier write)
    let providerRequestId = values.providerRequestId;
    if (providerRequestId && marked.actorUserId) {
      // Held FOR SHARE until commit; the purge takes it FOR UPDATE before it
      // blanks, so it either sees this row committed or this write sees no account.
      const [owner] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, marked.actorUserId)).for("share");
      if (!owner) providerRequestId = null; // the account is gone: never re-link it
    }
    await tx.insert(aiCostRecordsTable).values({ ...values, providerRequestId });
    await attribute(tx, sub, ctx, values.day, at);
    return true;
  });
}

/**
 * Mark an image request refused before it was sent (the AI pause, launch
 * Phase 11 increment 4): the receipt repair records nothing for it, and
 * lost-receipt recovery never searches fal's history for a call never made.
 * Only a row with no receipt: one fal accepted keeps its own status.
 */
export async function markRequestRefused(generationRequestId: number): Promise<void> {
  await db.update(imageGenerationRequestsTable)
    .set({ vendorStatus: "REFUSED", vendorStatusAt: new Date() })
    .where(and(eq(imageGenerationRequestsTable.id, generationRequestId), isNull(imageGenerationRequestsTable.vendorRequestId)));
}

/**
 * Record one submission, detached: returns at once, never throws. The context
 * is captured now, before the caller's async context moves on.
 */
export function recordSubmission(sub: Submission, ctx: CostContext = currentCostContext(), writer: CostWriter = "seam"): void {
  const captured = { ...ctx };
  track(writeSubmission(sub, captured).then(
    () => noteWriteResult(writer, sub.provider, true),
    (err) => {
      logger.warn({ err, provider: sub.provider, endpoint: sub.endpoint }, "[costLedger] a cost could not be recorded");
      noteWriteResult(writer, sub.provider, false);
    },
  ));
}

const pending = new Set<Promise<unknown>>();

/** Keep a detached write visible to `flushCostWrites` until it settles. */
export function track(p: Promise<unknown>): void {
  const settled = p.catch(() => undefined).finally(() => pending.delete(settled));
  pending.add(settled);
}

/**
 * Wait for every detached cost write started so far. Tests only: a graceful
 * shutdown does not drain these yet, so a write still pending at exit is lost
 * (recorded gap, PR #1436 round 2, finding 4765156097; covered by Q6: 1).
 */
export async function flushCostWrites(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}

/**
 * For the account purge, inside its transaction: lock the user row, then blank
 * the fal request ids image provenance links to the account. The lock is what
 * makes it race-safe (`writeSubmission` holds the row FOR SHARE), so it is
 * taken here, not left to the caller.
 */
export async function blankRequestIdsForAccount(tx: { execute: (query: SQL) => Promise<unknown> }, userId: string): Promise<void> {
  await tx.execute(sql`SELECT 1 FROM users WHERE id = ${userId} FOR UPDATE`);
  await tx.execute(sql`
    UPDATE ai_cost_records SET provider_request_id = NULL
    WHERE provider_request_id IN (
      SELECT vendor_request_id FROM image_generation_requests
      WHERE actor_user_id = ${userId} AND vendor_request_id IS NOT NULL
    )
  `);
}
