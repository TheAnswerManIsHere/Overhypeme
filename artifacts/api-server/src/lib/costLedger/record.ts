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
 * - **Persistent failure only** (David, 2026-12-02): failures form an episode
 *   per writer and provider; it rings once at three consecutive failures, or
 *   five in 30 minutes outnumbering that stream's successes; only a success
 *   ends it. The episode lives in the process and the alert goes by the
 *   database-independent route.
 */
import { eq, isNull, and, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  aiCostRecordsTable,
  imageGenerationRequestsTable,
  usersTable,
  type AiCostBasis,
  type AiCostOutcome,
  type AiCostProvider,
} from "@workspace/db/schema";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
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

/** Who wrote: the live seam, or the receipt repair. */
export type CostWriter = "seam" | "repair";

// ── Episodes ─────────────────────────────────────────────────────────

const WINDOW_MS = 30 * 60_000;
const CONSECUTIVE_TO_RING = 3;
const WINDOW_FAILURES_TO_RING = 5;

interface Stream {
  consecutive: number;
  events: Array<{ at: number; ok: boolean }>;
  rang: boolean;
}

const streams = new Map<string, Stream>();

function stream(key: string): Stream {
  let s = streams.get(key);
  if (!s) streams.set(key, (s = { consecutive: 0, events: [], rang: false }));
  return s;
}

/** Note one write's result for a stream; returns true when this result rang. Exported for tests. */
export function noteWriteResult(writer: CostWriter, provider: AiCostProvider, ok: boolean, now = Date.now()): boolean {
  const key = `${writer}:${provider}`;
  const s = stream(key);
  s.events.push({ at: now, ok });
  while (s.events.length && s.events[0]!.at < now - WINDOW_MS) s.events.shift();
  if (ok) {
    s.consecutive = 0;
    const failures = s.events.filter((e) => !e.ok).length;
    // Recovery is a success, not a quiet interval: once successes hold the
    // window again, a new episode may ring.
    if (failures <= s.events.length - failures) s.rang = false;
    return false;
  }
  s.consecutive += 1;
  if (s.rang) return false;
  const failures = s.events.filter((e) => !e.ok).length;
  const successes = s.events.length - failures;
  if (s.consecutive >= CONSECUTIVE_TO_RING || (failures >= WINDOW_FAILURES_TO_RING && failures > successes)) {
    s.rang = true;
    reportOperationalAlert("unrecorded_spend", { what: "ai_cost_record", writer, provider, consecutive: s.consecutive, failuresIn30m: failures });
    return true;
  }
  return false;
}

/** Failures counted since start, by stream, for the Costs page (increment 2). */
export function recordingFailureCounts(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, s] of streams) out[k] = s.events.filter((e) => !e.ok).length;
  return out;
}

/** Test-only reset. */
export function __resetCostEpisodesForTests(): void {
  streams.clear();
}

// ── The write ────────────────────────────────────────────────────────

function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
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
    await db.insert(aiCostRecordsTable).values(values);
    return true;
  }
  const requestId = ctx.generationRequestId;
  return db.transaction(async (tx) => {
    const [marked] = await tx
      .update(imageGenerationRequestsTable)
      .set({ costRecordedAt: new Date() })
      .where(and(eq(imageGenerationRequestsTable.id, requestId), isNull(imageGenerationRequestsTable.costRecordedAt)))
      .returning({ actorUserId: imageGenerationRequestsTable.actorUserId });
    if (!marked) return false; // already counted (by the repair, or an earlier write)
    let providerRequestId = values.providerRequestId;
    if (providerRequestId && marked.actorUserId) {
      const [owner] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, marked.actorUserId)).for("share");
      if (!owner) providerRequestId = null; // the account is gone: never re-link it
    }
    await tx.insert(aiCostRecordsTable).values({ ...values, providerRequestId });
    return true;
  });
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

/** Wait for every detached cost write started so far (tests, and a graceful shutdown). */
export async function flushCostWrites(): Promise<void> {
  while (pending.size) await Promise.all([...pending]);
}

/** For the account purge: called inside its transaction after it has locked the user row FOR UPDATE. */
export async function blankRequestIdsForAccount(tx: { execute: (query: SQL) => Promise<unknown> }, userId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE ai_cost_records SET provider_request_id = NULL
    WHERE provider_request_id IN (
      SELECT vendor_request_id FROM image_generation_requests
      WHERE actor_user_id = ${userId} AND vendor_request_id IS NOT NULL
    )
  `);
}
