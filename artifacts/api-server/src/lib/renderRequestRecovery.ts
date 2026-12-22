/**
 * Draw a render's picture, or collect the one an earlier run already paid for
 * (plan docs/plans/PLAN_JOB_RESUME.md §C, Issue #1000 increment 2).
 *
 * Every image request is recorded before it is submitted
 * (`image_generation_requests`), and fal's request id is written the moment
 * fal accepts it. A run of the image job reads the attempt's latest request on
 * its engine before it submits anything:
 *
 *   - **request id on record:** ask fal. Completed: collect it. Still queued
 *     or running: wait for it. Failed (a refusal included): the row is marked
 *     FAILED and the failure goes to the existing retry rules, so a known
 *     failure is never collected again; the next run submits anew.
 *   - **recorded, no request id** (the server stopped between fal accepting
 *     the request and the id being written): once the render could have
 *     finished, fal's request history is read from just before the row was
 *     written. The request is collected only when the match is unambiguous:
 *     exactly one history entry with this row's recorded input, not already
 *     held by another of our rows, and no other row of ours without a request
 *     id with the same endpoint and input. The association is written under a
 *     lock on that vendor id, so two recoveries cannot take the same picture.
 *     Anything else is ambiguous: the row is marked LOST and the picture is
 *     drawn again, logged (David, Q13: 1).
 *   - **nothing on record, or the last request FAILED or LOST:** submit.
 *
 * fal's history shows a request only once it has finished (probe, Issue #1000,
 * 2026-11-17: 0 of 2 polls while running, 14 of 14 after), so the lookup waits
 * until the row is `LOST_RECEIPT_HORIZON_MS` old: a search that ran earlier
 * could miss a request still being drawn and pay for it twice.
 */

import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db, imageGenerationRequestsTable, type ImageGenerationRequest, type VendorRequestStatus } from "@workspace/db";
import { fencedTransaction, jobAbortSignal, rethrowIfOwnershipLost } from "./jobFence";
import { FAL_PENDING_STATUSES, renderFal } from "./renderFalTransport";
import { stableStringify } from "./factRenderScenarios";
import { logger } from "./logger";
import { withCostContext } from "./costLedger/context";

/** How old a receipt-less request row must be before fal's history is searched for it. */
export const LOST_RECEIPT_HORIZON_MS = 6 * 60_000;
/** The history is read from this long before the row was written (clock skew between us and fal). */
const HISTORY_LEAD_MS = 60_000;
/** Between status reads while a request is queued or drawing. */
export const STATUS_POLL_MS = 2_000;
/** A collect that has not finished in this long hands back for a retry, which collects again. */
export const COLLECT_TIMEOUT_MS = 8 * 60_000;

export type DrawOutcome =
  | { ok: true; data: unknown; generationRequestId: number; vendorRequestId: string }
  | {
      ok: false;
      err: unknown;
      generationRequestId: number | null;
      vendorRequestId: string | null;
      /**
       * True when the error is fal's own HTTP answer to this request: its
       * submission was rejected, or its finished result replays the model's
       * error. False when nothing was learned about the request itself (a
       * status read refused or timed out, a dropped connection, a wait that ran
       * out), which a retry can resolve. Only an answered error can be
       * permanent (Issue #1020).
       */
      answered: boolean;
    };

export interface DrawRequest {
  attemptId: number;
  /**
   * A "Max it" run (Phase 17 plan 3, M3): its submission is found by the run, never through the
   * finished picture's attempt, so a retry (a new run) submits anew and a restart collects its own.
   */
  enlargementId?: number;
  endpointId: string;
  /** The input this run would submit. A collected request keeps the input it was recorded with. */
  input: Record<string, unknown>;
  /** Records the request before it is submitted (fenced); returns the row id. */
  record: () => Promise<number>;
  /**
   * Whether a finished answer holds what the caller needs (for a render, an
   * image URL). An answer that does not is a finished failure: the row goes
   * FAILED, so the retry draws anew rather than collecting it again (plan §C;
   * PR #1017 round 3).
   */
  usable: (data: unknown) => boolean;
  /** The error a finished-but-unusable answer is reported as. */
  unusableError: () => Error;
}

const realSleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const t = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  const onAbort = () => {
    clearTimeout(t);
    reject(signal!.reason);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
});

/** Test seams: the clock and the sleep the waits use. */
let now = () => Date.now();
let sleep = realSleep;
export function __setRecoveryClockForTest(clock: { now?: () => number; sleep?: typeof realSleep } | null): void {
  now = clock?.now ?? (() => Date.now());
  sleep = clock?.sleep ?? realSleep;
}

/** Write what we learned about a request. Fenced: a run that lost its job writes nothing. */
async function setStatus(rowId: number, status: VendorRequestStatus, vendorRequestId?: string): Promise<void> {
  await fencedTransaction(db, (tx) => tx.update(imageGenerationRequestsTable)
    .set({ vendorStatus: status, vendorStatusAt: new Date(), ...(vendorRequestId ? { vendorRequestId } : {}) })
    .where(eq(imageGenerationRequestsTable.id, rowId)));
}

/** The attempt's (or the run's) latest request on this endpoint, if any. */
async function latestRequest(attemptId: number, endpointId: string, enlargementId?: number): Promise<ImageGenerationRequest | null> {
  const owner = enlargementId != null
    ? eq(imageGenerationRequestsTable.enlargementId, enlargementId)
    : and(eq(imageGenerationRequestsTable.attemptId, attemptId), isNull(imageGenerationRequestsTable.enlargementId));
  const [row] = await db.select().from(imageGenerationRequestsTable)
    .where(and(owner, eq(imageGenerationRequestsTable.endpointId, endpointId)))
    .orderBy(desc(imageGenerationRequestsTable.id))
    .limit(1);
  return row ?? null;
}

/** An error carrying an HTTP status: fal answered, rather than the read itself failing. */
function httpStatusOf(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * A status read that failed with a definite answer about the request (a 4xx
 * other than a timeout or a rate limit: the request is unknown or gone).
 * Anything else about a status read leaves the request open.
 */
function isDefiniteStatusAnswer(err: unknown): boolean {
  const status = httpStatusOf(err);
  return status != null && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * Wait for a submitted request and return its output. Each status change is
 * written to the row, which is what the tile reads.
 *
 * Once fal says COMPLETED, the request is finished: fal reports a failed
 * request as COMPLETED too, and its result read replays the model's own error
 * (a content refusal's 422, a model 500 or 504). Any HTTP answer to that read
 * is therefore the request's outcome, and a failure marks the row FAILED so
 * the retry submits anew, as before this resume existed (plan §C: "a known
 * failure is never collected repeatedly"; PR #1017 round 2). The row stays
 * open only when nothing was learned about the request: a read with no HTTP
 * answer, a status read that was refused or timed out, a wait that ran out.
 */
async function collect(
  row: { id: number; endpointId: string },
  vendorRequestId: string,
  written: VendorRequestStatus | null,
  check: Pick<DrawRequest, "usable" | "unusableError">,
): Promise<DrawOutcome> {
  const transport = renderFal();
  const signal = jobAbortSignal();
  const deadline = now() + COLLECT_TIMEOUT_MS;
  const fail = (err: unknown, answered = false): DrawOutcome => ({ ok: false, err, generationRequestId: row.id, vendorRequestId, answered });
  for (;;) {
    let status: string;
    try {
      status = await transport.status(row.endpointId, vendorRequestId);
    } catch (err) {
      rethrowIfOwnershipLost(err); // a run that lost its job stops here; the next run collects
      if (isDefiniteStatusAnswer(err)) await setStatus(row.id, "FAILED");
      return fail(err);
    }
    if (FAL_PENDING_STATUSES.has(status)) {
      if (status !== written) {
        await setStatus(row.id, status as VendorRequestStatus);
        written = status as VendorRequestStatus;
      }
      if (now() >= deadline) {
        return fail(new Error(`fal request ${vendorRequestId} had not finished after ${COLLECT_TIMEOUT_MS / 60_000} minutes; it will be collected on retry`));
      }
      await sleep(STATUS_POLL_MS, signal);
      continue;
    }
    if (status !== "COMPLETED") {
      // A word fal does not document: nothing is learned, so nothing is closed.
      return fail(new Error(`fal request ${vendorRequestId} reported status ${status}; it will be read again on retry`));
    }
    let data: unknown;
    try {
      data = await transport.result(row.endpointId, vendorRequestId);
    } catch (err) {
      rethrowIfOwnershipLost(err);
      // Finished: an HTTP answer here is the model's own outcome. No answer at
      // all (a dropped connection) says nothing, and the retry reads it again.
      const answered = httpStatusOf(err) != null;
      if (answered) await setStatus(row.id, "FAILED");
      return fail(err, answered);
    }
    // A finished answer with nothing usable in it is the request's outcome
    // too: never COMPLETED, so it is never collected again.
    if (!check.usable(data)) {
      await setStatus(row.id, "FAILED");
      return fail(check.unusableError());
    }
    await setStatus(row.id, "COMPLETED");
    return { ok: true, data, generationRequestId: row.id, vendorRequestId };
  }
}

/** Submit a new request: record it, POST once, store the receipt at once, then wait. */
async function submitAndCollect(req: DrawRequest): Promise<DrawOutcome> {
  const rowId = await req.record();
  let vendorRequestId: string;
  try {
    // The cost record and this row's "already counted" mark commit together (launch Phase 11).
    vendorRequestId = await withCostContext({ generationRequestId: rowId, ...(req.enlargementId == null ? { attemptId: req.attemptId } : {}) }, () => renderFal().submit(req.endpointId, req.input, jobAbortSignal()));
  } catch (err) {
    rethrowIfOwnershipLost(err);
    // fal answered with an error, so it did not accept the request: nothing to
    // collect later. A transport failure leaves the row open: whether fal took
    // the request is unknown, and the history decides on the next run.
    const answered = httpStatusOf(err) != null;
    if (answered) await setStatus(rowId, "FAILED");
    return { ok: false, err, generationRequestId: rowId, vendorRequestId: null, answered };
  }
  await setStatus(rowId, "IN_QUEUE", vendorRequestId);
  return collect({ id: rowId, endpointId: req.endpointId }, vendorRequestId, "IN_QUEUE", req);
}

/**
 * Find the request a receipt-less row submitted, or decide it cannot be found
 * unambiguously. Returns the vendor id it associated, or null (row now LOST).
 */
export async function recoverLostReceipt(row: ImageGenerationRequest): Promise<string | null> {
  // The AI cost record publishes fal's id on this row with the cost of the
  // submission (launch Phase 11), so a receipt the submitting run never saved
  // may be here now: read it before searching.
  const [current] = await db.select({ vendorRequestId: imageGenerationRequestsTable.vendorRequestId })
    .from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, row.id)).limit(1);
  if (current?.vendorRequestId) {
    logger.info({ generationRequestId: row.id, vendorRequestId: current.vendorRequestId }, "[renderRecovery] the receipt was saved with the request's cost; collecting it");
    return current.vendorRequestId;
  }

  const ageMs = now() - row.createdAt.getTime();
  if (ageMs < LOST_RECEIPT_HORIZON_MS) {
    logger.info({ generationRequestId: row.id, waitMs: LOST_RECEIPT_HORIZON_MS - ageMs }, "[renderRecovery] receipt lost; waiting until the request could have finished before searching fal's history");
    await sleep(LOST_RECEIPT_HORIZON_MS - ageMs, jobAbortSignal());
  }
  const ambiguous = async (why: string): Promise<null> => {
    await setStatus(row.id, "LOST");
    logger.warn({ generationRequestId: row.id, attemptId: row.attemptId, why }, "[renderRecovery] lost receipt could not be matched unambiguously; drawing again (Q13: 1)");
    return null;
  };

  // Another row of ours with no request id and the same endpoint and input,
  // whenever it was recorded, could own the same history entry.
  const ownInput = stableStringify(row.request);
  const competitors = await db.select({ id: imageGenerationRequestsTable.id })
    .from(imageGenerationRequestsTable)
    .where(and(
      ne(imageGenerationRequestsTable.id, row.id),
      eq(imageGenerationRequestsTable.endpointId, row.endpointId),
      isNull(imageGenerationRequestsTable.vendorRequestId),
      or(isNull(imageGenerationRequestsTable.vendorStatus), eq(imageGenerationRequestsTable.vendorStatus, "LOST")),
      sql`${imageGenerationRequestsTable.request} = ${JSON.stringify(row.request)}::jsonb`,
    ));
  if (competitors.length > 0) return ambiguous("another unresolved request of ours has the same input");

  let entries;
  try {
    entries = await renderFal().history(row.endpointId, new Date(row.createdAt.getTime() - HISTORY_LEAD_MS));
  } catch (err) {
    return ambiguous(`fal's request history could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  // An entry without its input may be one of ours that the engine cleanup
  // deleted on purpose (lib/vendorCleanup.ts). The cleanup only ever deletes a
  // request whose receipt one of our rows holds, and a held receipt is never
  // this row's lost one, so such an entry is skipped. Any other entry without
  // its input is an unexplained gap: ambiguous, as before (plan
  // PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8, Recovery).
  const inputless = entries.filter((e) => e.input === undefined).map((e) => e.requestId);
  const held = new Set(inputless.length === 0 ? [] : (await db.select({ id: imageGenerationRequestsTable.vendorRequestId })
    .from(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.vendorRequestId, inputless))).map((x) => x.id));
  const readable = entries.filter((e) => !held.has(e.requestId));
  const gap = readable.find((e) => e.input === undefined);
  if (gap) return ambiguous(`fal's request history returned ${gap.requestId} without its input`);
  const matches = [...new Set(readable.filter((e) => stableStringify(e.input) === ownInput).map((e) => e.requestId))];
  if (matches.length === 0) return ambiguous("no request with this input in fal's history");
  if (matches.length > 1) return ambiguous(`${matches.length} requests with this input in fal's history`);
  const candidate = matches[0]!;

  // Associate under a lock on the vendor id, so a concurrent recovery that
  // found the same entry cannot also take it.
  const taken = await fencedTransaction(db, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`fal-request:${candidate}`}))`);
    const [held] = await tx.select({ id: imageGenerationRequestsTable.id }).from(imageGenerationRequestsTable)
      .where(eq(imageGenerationRequestsTable.vendorRequestId, candidate)).limit(1);
    // Held by this very row: published with its cost meanwhile. Found.
    if (held) return held.id === row.id;
    const updated = await tx.update(imageGenerationRequestsTable)
      .set({ vendorRequestId: candidate, vendorStatusAt: new Date() })
      .where(and(eq(imageGenerationRequestsTable.id, row.id), isNull(imageGenerationRequestsTable.vendorRequestId)))
      .returning({ id: imageGenerationRequestsTable.id });
    return updated.length === 1;
  });
  if (!taken) return ambiguous("the matching request is already held by another of our rows");
  logger.info({ generationRequestId: row.id, attemptId: row.attemptId, vendorRequestId: candidate }, "[renderRecovery] lost receipt found in fal's history; collecting it");
  return candidate;
}

/**
 * Draw the picture, or collect the one already submitted for this attempt.
 * Never throws for a vendor failure: the outcome carries it, with the request
 * row and fal id it belongs to. A run that loses its job throws
 * `JobOwnershipLostError` from its fenced writes, as everywhere else.
 */
export async function drawOrCollect(req: DrawRequest): Promise<DrawOutcome> {
  const prior = await latestRequest(req.attemptId, req.endpointId, req.enlargementId);
  // FAILED, LOST and REFUSED (never sent: the AI pause) leave nothing to collect.
  if (prior && prior.vendorStatus !== "FAILED" && prior.vendorStatus !== "LOST" && prior.vendorStatus !== "REFUSED") {
    let vendorRequestId = prior.vendorRequestId;
    if (!vendorRequestId) vendorRequestId = await recoverLostReceipt(prior);
    if (vendorRequestId) {
      logger.info({ attemptId: req.attemptId, generationRequestId: prior.id, vendorRequestId }, "[renderRecovery] resuming a request already submitted; nothing new is paid for");
      return collect(prior, vendorRequestId, prior.vendorStatus ?? null, req);
    }
  }
  return submitAndCollect(req);
}

/** The request rows' latest vendor status per attempt, for the tile (plan §D). */
export async function latestVendorStatusByAttempt(attemptIds: number[]): Promise<Map<number, VendorRequestStatus | null>> {
  const out = new Map<number, VendorRequestStatus | null>();
  if (attemptIds.length === 0) return out;
  const rows = await db.selectDistinctOn([imageGenerationRequestsTable.attemptId], {
    attemptId: imageGenerationRequestsTable.attemptId,
    vendorStatus: imageGenerationRequestsTable.vendorStatus,
  }).from(imageGenerationRequestsTable)
    .where(inArray(imageGenerationRequestsTable.attemptId, attemptIds))
    .orderBy(imageGenerationRequestsTable.attemptId, desc(imageGenerationRequestsTable.id));
  for (const r of rows) if (r.attemptId != null) out.set(r.attemptId, r.vendorStatus ?? null);
  return out;
}
