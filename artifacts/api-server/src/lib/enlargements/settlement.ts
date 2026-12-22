/**
 * @purpose How a "Max it" run ends when it does not publish (Phase 17 plan 3, M2, M3, M5): one transaction marks it failed, which gives its place in the allowance back, and queues any larger file it named for durable deletion, so a file stored but never published always has an owner. The sweep settles a run whose job is gone (a crash, a lost row) or that ran past its deadline, so nothing stays at "Maxing…" forever, whether or not a job hook ran. No Hy moves either way.
 * @subsystem studio
 */
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { asyncJobsTable, pictureEnlargementsTable } from "@workspace/db/schema";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import { ENLARGEMENT_ACCOUNT_STOPPED_CODE, ENLARGEMENT_PAUSED_CODE } from "../costLedger/pause";
import type { Executor } from "../visualConceptOwner";
import { ENLARGEMENT_QUEUE } from "./recipe";

/** A run with no live job this long after its last change is stranded. */
export const ENLARGEMENT_STRANDED_AFTER_MS = 5 * 60_000;
/** A run not done this long after it started is stopped, live job or not. */
export const ENLARGEMENT_DEADLINE_MS = 2 * 60 * 60_000;

/** The codes a failed run is recorded with; the page words them (`enlargementFailureWords`). */
export const ENLARGEMENT_FAILURES = {
  stranded: "enlargement_stranded",
  deadline: "enlargement_deadline",
  exhausted: "enlargement_exhausted",
  refused: "enlargement_refused",
  rejected: "enlargement_vendor_rejected",
  wrongSize: "enlargement_wrong_size",
  outputRefused: "enlargement_output_refused",
  paused: ENLARGEMENT_PAUSED_CODE,
  accountStopped: ENLARGEMENT_ACCOUNT_STOPPED_CODE,
  /** The per-Hypium backstop retired by Issue #2071: kept for runs that ended with it. */
  spendRefused: "enlargement_spend_backstop",
  pictureGone: "enlargement_picture_gone",
  noOriginal: "enlargement_no_original",
} as const;
export type EnlargementFailureCode = (typeof ENLARGEMENT_FAILURES)[keyof typeof ENLARGEMENT_FAILURES];

/** The job's dedupe key: one live job per run. */
export const enlargementJobKey = (runId: number): string => `enlargement:${runId}`;

/**
 * End a queued or running run as failed, in `tx`, and queue the larger files it named for deletion.
 * Returns the queued paths (for `cleanUpQueuedFiles` after commit), or null when the run had already
 * ended (done or failed): a done run is final and is never failed afterwards.
 */
export async function failRunIn(tx: Executor, runId: number, code: EnlargementFailureCode, message: string): Promise<string[] | null> {
  const t = pictureEnlargementsTable;
  const [ended] = await tx.update(t)
    .set({ state: "failed", failureCode: code, failureMessage: message.slice(0, 2000), finishedAt: sql`now()` as never, updatedAt: sql`now()` as never })
    .where(and(eq(t.id, runId), inArray(t.state, ["queued", "running"])))
    .returning({ enlargedPath: t.enlargedPath, enlargedMarkedPath: t.enlargedMarkedPath });
  if (!ended) return null;
  const paths = [ended.enlargedPath, ended.enlargedMarkedPath].filter((p): p is string => Boolean(p));
  return paths.length ? queueStoredFileDeletions(tx, paths, "enlargement_unpublished") : [];
}

/** `failRunIn` in its own transaction, then the queued files removed at once where possible. */
export async function failRun(runId: number, code: EnlargementFailureCode, message: string, executor: Pick<typeof db, "transaction"> = db): Promise<boolean> {
  const queued = await executor.transaction((tx) => failRunIn(tx, runId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return queued !== null;
}

export interface EnlargementSettlementResult { stranded: number; deadline: number }

/**
 * Settle every run that will never finish: no live job (a crash between a job ending and its hook, a
 * job row lost) for ENLARGEMENT_STRANDED_AFTER_MS, or past ENLARGEMENT_DEADLINE_MS. Run every minute
 * beside the member picture settlement.
 */
export async function runEnlargementSettlementPass(now = Date.now(), limit = 200): Promise<EnlargementSettlementResult> {
  const result: EnlargementSettlementResult = { stranded: 0, deadline: 0 };
  const t = pictureEnlargementsTable;
  const open = await db.select({ id: t.id, createdAt: t.createdAt }).from(t)
    .where(and(inArray(t.state, ["queued", "running"]), lt(t.updatedAt, new Date(now - ENLARGEMENT_STRANDED_AFTER_MS))))
    .limit(limit);
  if (open.length === 0) return result;
  const live = new Set((await db.select({ key: asyncJobsTable.dedupeKey }).from(asyncJobsTable)
    .where(and(
      eq(asyncJobsTable.queue, ENLARGEMENT_QUEUE),
      inArray(asyncJobsTable.dedupeKey, open.map((r) => enlargementJobKey(r.id))),
      inArray(asyncJobsTable.status, ["pending", "processing", "recovering"]),
    ))).map((j) => j.key));
  for (const row of open) {
    const pastDeadline = row.createdAt.getTime() < now - ENLARGEMENT_DEADLINE_MS;
    if (!pastDeadline && live.has(enlargementJobKey(row.id))) continue;
    const ended = pastDeadline
      ? await failRun(row.id, ENLARGEMENT_FAILURES.deadline, "Maxing this picture took too long, so it was stopped.")
      : await failRun(row.id, ENLARGEMENT_FAILURES.stranded, "Maxing this picture stopped before it finished.");
    if (ended) {
      if (pastDeadline) result.deadline++;
      else result.stranded++;
    }
  }
  if (result.stranded + result.deadline > 0) logger.info(result, "[enlargements] settlement pass ended runs that will not finish");
  return result;
}
