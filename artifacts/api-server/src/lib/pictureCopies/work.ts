/**
 * @purpose When copies get made (plan PLAN_SCREEN_SIZE_COPIES.md, *Making copies* and *Backfill*; Issue #2017): the trigger after an upload commits (a short inline attempt, then an idempotent per-source job), read-triggered repair, the hourly sweep over sources missing applicable copies and over attempts a stopped worker left, and the backfill's dry run and write pass. Automatic work reaches the pictures stored before this release only once the backfill's write pass has started that kind's conversion.
 * @subsystem media
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { type CopySize } from "@workspace/db/schema";
import { enqueueJob, registerJobHandler, terminalFailure, JOB_PRIORITY, RESUMES_FROM_CHECKPOINTS, type JobHandler } from "../asyncJobs";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import { makeCopiesOf, uploadEligibleSql, type CopyOutcome } from "./maker";
import { APPLICABLE_SIZES, SIZE_RULES } from "./sizes";

export const PICTURE_COPY_QUEUE = "picture_copies";

/** How long a save waits for its first inline attempt before handing the rest to the job (Q5). */
export const INLINE_BUDGET_MS = 3_000;
/** A pending attempt untouched this long belongs to a worker that stopped: it is abandoned. */
export const ATTEMPT_LEASE = "30 minutes";
/** How long after abandonment a late upload could still land; only then is storage checked and the obligation discharged. */
export const LATE_UPLOAD_WINDOW = "1 hour";

/**
 * Scope of automatic work over member uploads: eligible ones (the maker's own rule), and until the conversion
 * has started only those stored since the release.
 */
function uploadsInScope(alias: string): ReturnType<typeof sql> {
  const u = sql.raw(alias);
  return sql`(${uploadEligibleSql(alias)}
    AND EXISTS (SELECT 1 FROM picture_copy_conversion c WHERE c.kind = 'member_upload'
                AND (c.started_at IS NOT NULL OR ${u}.created_at >= c.covers_since)))`;
}

/** Whether automatic work may make this source's copies now (the conversion gate). */
export async function inAutomaticScope(sourcePath: string): Promise<boolean> {
  const r = await db.execute(sql`SELECT 1 FROM upload_image_metadata u WHERE u.object_path = ${sourcePath} AND ${uploadsInScope("u")} LIMIT 1`);
  return r.rows.length > 0;
}

/** Hand a source's outstanding copies to the job. Idempotent per source while one is waiting. Never throws. */
export async function enqueueCopies(sourcePath: string): Promise<void> {
  try {
    await enqueueJob({ queue: PICTURE_COPY_QUEUE, payload: { sourcePath }, dedupeKey: `copies:${sourcePath}`, priority: JOB_PRIORITY.background });
  } catch (err) {
    // A lost enqueue is caught by the hourly sweep.
    logger.warn({ err, sourcePath }, "[picture-copies] the copy job could not be queued; the hourly sweep will");
  }
}

/**
 * The trigger at a commit point: outside its transaction, so a resize failure can never fail a save. Tries
 * the copies inline within `INLINE_BUDGET_MS`, then queues whatever is still missing. Never throws.
 */
export async function requestCopies(sourcePath: string, opts: { inlineBudgetMs?: number } = {}): Promise<void> {
  try {
    if (!(await inAutomaticScope(sourcePath))) return;
    const budget = opts.inlineBudgetMs ?? INLINE_BUDGET_MS;
    const inline = makeCopiesOf(sourcePath);
    const outcomes = await Promise.race([inline, new Promise<null>((r) => setTimeout(() => r(null), budget).unref())]);
    if (!outcomes || Object.values(outcomes).includes("failed")) await enqueueCopies(sourcePath);
  } catch (err) {
    logger.warn({ err, sourcePath }, "[picture-copies] the copy trigger failed; the hourly sweep will make them");
  }
}

/**
 * Read-triggered repair: a sized request served its source because an applicable copy was not ready (a
 * fallback), or a ready copy's file was confirmed missing. Queues the source's copies; never throws.
 */
const recentRepairs = new Map<string, number>();
/** A page of fallbacks asks for the same repair once every few minutes per instance, not once per request. */
const REPAIR_DEDUPE_MS = 5 * 60_000;

export async function repairOnRead(sourcePath: string, missingCopy?: { size: CopySize; objectPath: string }): Promise<void> {
  const now = Date.now();
  if (!missingCopy && (recentRepairs.get(sourcePath) ?? 0) > now) return;
  recentRepairs.set(sourcePath, now + REPAIR_DEDUPE_MS);
  if (recentRepairs.size > 10_000) for (const [k, until] of recentRepairs) if (until <= now) recentRepairs.delete(k);
  try {
    if (!(await inAutomaticScope(sourcePath))) return;
    if (missingCopy) {
      // The row names a file storage confirmed absent: retire it (and only it) so the size is outstanding again.
      await db.execute(sql`DELETE FROM picture_copies WHERE source_object_path = ${sourcePath} AND size = ${missingCopy.size} AND object_path = ${missingCopy.objectPath}`);
    }
    await enqueueCopies(sourcePath);
  } catch (err) {
    logger.warn({ err, sourcePath }, "[picture-copies] read-triggered repair could not be queued");
  }
}

const handler: JobHandler = {
  async run(payload) {
    const sourcePath = (payload as { sourcePath?: unknown })?.sourcePath;
    if (typeof sourcePath !== "string") return terminalFailure("bad_payload", "no source path");
    const outcomes = await makeCopiesOf(sourcePath);
    const failed = Object.entries(outcomes).filter(([, o]) => o === "failed").map(([s]) => s);
    if (Object.values(outcomes).includes("missing")) return terminalFailure("source_missing", "the source file is missing from storage");
    if (failed.length) return { ok: false, error: `copies not made: ${failed.join(", ")}` };
    return { ok: true, result: outcomes };
  },
};

export function registerPictureCopyHandler(): void {
  // Resumes after a stop: a successor re-runs only the sizes with no copy row, and an attempt its predecessor
  // left is reconciled by the sweep, so nothing is published twice or left behind.
  registerJobHandler(PICTURE_COPY_QUEUE, handler, { lane: "bulk", ...RESUMES_FROM_CHECKPOINTS });
}

// ─── Recovery ─────────────────────────────────────────────────────────────────

export interface RecoveryResult {
  /** Pending attempts a stopped worker left, abandoned and queued for deletion. */
  abandoned: number;
  /** Abandoned attempts whose path storage was checked and found empty after the late-upload window. */
  discharged: number;
  /** Abandoned attempts whose file had landed late, queued for deletion again. */
  requeued: number;
}

let existsOverride: ((path: string) => Promise<boolean>) | null = null;
/** Test seam: answer whether an object exists without storage. */
export function __setObjectExistsForTest(fn: typeof existsOverride): void {
  existsOverride = fn;
}
async function objectExists(path: string): Promise<boolean> {
  if (existsOverride) return existsOverride(path);
  try {
    await new ObjectStorageService().getObjectEntityFile(path);
    return true;
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return false;
    throw err;
  }
}

/**
 * Reconcile attempts that did not publish. A pending attempt past its lease is abandoned and its path queued
 * (a lost lease shows the worker lost ownership, not that its write finished, so the attempt keeps its
 * identity). After the late-upload window, an abandoned attempt whose queued deletion is done is checked in
 * storage: a file that landed late is queued again; an empty path discharges the obligation.
 */
export async function recoverCopyAttempts(): Promise<RecoveryResult> {
  const result: RecoveryResult = { abandoned: 0, discharged: 0, requeued: 0 };
  const queued = await db.transaction(async (tx) => {
    const r = await tx.execute(sql`
      UPDATE picture_copy_attempts SET state = 'abandoned', abandoned_at = now(), updated_at = now(),
        failure = coalesce(failure, 'its worker stopped before publishing')
      WHERE state = 'pending' AND updated_at < now() - ${ATTEMPT_LEASE}::interval
      RETURNING object_path`);
    const paths = (r.rows as { object_path: string }[]).map((x) => x.object_path);
    result.abandoned = paths.length;
    return paths.length ? queueStoredFileDeletions(tx, paths, "copy_unpublished") : [];
  });
  await cleanUpQueuedFiles(queued);

  const due = await db.execute(sql`
    SELECT a.id, a.object_path FROM picture_copy_attempts a
    WHERE a.state = 'abandoned' AND a.discharged_at IS NULL AND a.abandoned_at < now() - ${LATE_UPLOAD_WINDOW}::interval
      AND NOT EXISTS (SELECT 1 FROM stored_file_deletions d WHERE d.path = a.object_path AND d.done_at IS NULL)
    ORDER BY a.abandoned_at LIMIT 200`);
  for (const row of due.rows as { id: string; object_path: string }[]) {
    try {
      if (await objectExists(row.object_path)) {
        const again = await db.transaction((tx) => queueStoredFileDeletions(tx, [row.object_path], "copy_unpublished"));
        await cleanUpQueuedFiles(again);
        result.requeued++;
      } else {
        await db.execute(sql`UPDATE picture_copy_attempts SET discharged_at = now(), updated_at = now() WHERE id = ${row.id} AND discharged_at IS NULL`);
        result.discharged++;
      }
    } catch (err) {
      logger.warn({ err, path: row.object_path }, "[picture-copies] an abandoned attempt could not be reconciled; the next sweep retries it");
    }
  }
  return result;
}

// ─── The hourly sweep and the backfill ────────────────────────────────────────

/** Sources in scope that are missing at least one applicable copy row (`member_upload` only in Phase 1). */
async function sourcesMissingCopies(limit: number, afterPath: string | null): Promise<string[]> {
  const sizes = sql.join(APPLICABLE_SIZES.member_upload.map((s) => sql`${s}`), sql`, `);
  const r = await db.execute(sql`
    SELECT u.object_path FROM upload_image_metadata u
    WHERE ${uploadsInScope("u")}
      ${afterPath ? sql`AND u.object_path > ${afterPath}` : sql``}
      AND (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = u.object_path AND pc.size IN (${sizes})) < ${APPLICABLE_SIZES.member_upload.length}
    ORDER BY u.object_path LIMIT ${limit}`);
  return (r.rows as { object_path: string }[]).map((x) => x.object_path);
}

/** Every in-scope source missing a copy row, in path order, at most `cap` of them. */
async function* missingSources(cap: number): AsyncGenerator<string> {
  let after: string | null = null;
  let seen = 0;
  for (;;) {
    const batch = await sourcesMissingCopies(Math.min(500, cap - seen), after);
    for (const p of batch) yield p;
    seen += batch.length;
    if (!batch.length || seen >= cap) return;
    after = batch[batch.length - 1]!;
  }
}

/** The hourly sweep: recover attempts, then queue every in-scope source still missing copies (a lost enqueue, a failed job's retry). */
export async function runCopySweep(): Promise<{ recovery: RecoveryResult; queued: number }> {
  const recovery = await recoverCopyAttempts();
  let queued = 0;
  // The rest next hour; jobs dedupe per source.
  for await (const p of missingSources(5000)) {
    await enqueueCopies(p);
    queued++;
  }
  if (queued || recovery.abandoned || recovery.requeued) logger.info({ queued, ...recovery }, "[picture-copies] sweep");
  return { recovery, queued };
}

/** The backfill's dry-run counts for member uploads (plan, *Backfill*). Reads only. */
export interface DryRunReport {
  kind: "member_upload";
  sources: number;
  /** Every applicable size already has a row. */
  complete: number;
  /** Within every applicable bound (recorded or measurable from its record): no file needed. */
  withinEveryBound: number;
  /** Eligible to make at least one copy now. */
  eligible: number;
  /** Skipped: restricted, held, purge-due, or the owner is leaving. */
  ineligible: number;
  /** No provenance record (from before tracing): copies get a record naming the source's path and hash. */
  noProvenanceRecord: number;
  /** Sources whose file is missing from storage (sampled check off by default; counted when `checkStorage`). */
  missingFile: number | null;
  /** Estimated bytes the copies would add, from each source's recorded size and the sizes' areas. */
  estimatedAddedBytes: number;
}

/**
 * Count, without writing, what the member-upload backfill would do. The added bytes are estimated from each
 * source's recorded byte size scaled by the area each copy keeps (a JPEG's size roughly tracks its area);
 * the write pass reports the true figure.
 */
export async function dryRunMemberUploads(opts: { checkStorage?: boolean } = {}): Promise<DryRunReport> {
  const sizes = APPLICABLE_SIZES.member_upload;
  const sizeList = sql.join(sizes.map((s) => sql`${s}`), sql`, `);
  const r = await db.execute(sql`
    SELECT u.object_path, u.file_size_bytes,
      coalesce(p.width, nullif(u.width, 0)) AS w, coalesce(p.height, nullif(u.height, 0)) AS h, p.id IS NOT NULL AS has_record,
      (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = u.object_path AND pc.size IN (${sizeList}))::int AS rows,
      ${uploadEligibleSql("u")} AS eligible
    FROM upload_image_metadata u
    LEFT JOIN LATERAL (SELECT ip.id, ip.width, ip.height FROM image_provenance ip WHERE ip.object_path = u.object_path ORDER BY ip.created_at DESC LIMIT 1) p ON true
    WHERE u.purpose IS DISTINCT FROM 'friend'`);
  const report: DryRunReport = { kind: "member_upload", sources: 0, complete: 0, withinEveryBound: 0, eligible: 0, ineligible: 0, noProvenanceRecord: 0, missingFile: opts.checkStorage ? 0 : null, estimatedAddedBytes: 0 };
  type Row = { object_path: string; file_size_bytes: number; w: number | null; h: number | null; has_record: boolean; rows: number; eligible: boolean };
  for (const row of r.rows as Row[]) {
    report.sources++;
    if (!row.has_record) report.noProvenanceRecord++;
    if (row.rows >= sizes.length) { report.complete++; continue; }
    if (!row.eligible) { report.ineligible++; continue; }
    if (opts.checkStorage && report.missingFile != null && !(await objectExists(row.object_path).catch(() => true))) { report.missingFile++; continue; }
    report.eligible++;
    if (row.w && row.h) {
      let within = true;
      for (const s of sizes) {
        const rule = SIZE_RULES[s];
        const keep = rule.crop === "square" ? Math.min(1, (Math.min(rule.side, row.w, row.h) ** 2) / (row.w * row.h)) : Math.min(1, rule.w / row.w, rule.h / row.h) ** 2;
        if (keep < 1 || (rule.crop === "square" && row.w !== row.h)) { within = false; report.estimatedAddedBytes += Math.round(row.file_size_bytes * keep); }
      }
      if (within) report.withinEveryBound++;
    }
  }
  return report;
}

/** The backfill's write pass outcome counts (row states: new, no-op, skipped, failed, partial). */
export interface BackfillResult {
  sources: number;
  outcomes: Record<CopyOutcome, number>;
  addedBytes: number;
}

/**
 * Start the member-upload conversion and make every missing copy, in order, through the write order. Run only
 * after the dry run's report has been given to David. Idempotent: a second pass makes nothing.
 */
export async function backfillMemberUploads(opts: { startedBy: string; limit?: number }): Promise<BackfillResult> {
  await db.execute(sql`UPDATE picture_copy_conversion SET started_at = coalesce(started_at, now()), started_by = coalesce(started_by, ${opts.startedBy}) WHERE kind = 'member_upload'`);
  const outcomes = { published: 0, within: 0, exists: 0, not_applicable: 0, ineligible: 0, missing: 0, failed: 0 } satisfies Record<CopyOutcome, number>;
  const before = await addedBytes();
  let sources = 0;
  for await (const p of missingSources(opts.limit ?? Number.MAX_SAFE_INTEGER)) {
    sources++;
    for (const o of Object.values(await makeCopiesOf(p))) outcomes[o]++;
  }
  return { sources, outcomes, addedBytes: (await addedBytes()) - before };
}

async function addedBytes(): Promise<number> {
  const r = await db.execute(sql`SELECT coalesce(sum(byte_size), 0)::bigint AS n FROM picture_copies`);
  return Number((r.rows[0] as { n: string }).n);
}

/** Queue Health's line: copy work outstanding, failing, and attempts waiting to be reconciled. */
export interface CopyWorkHealth {
  jobsWaiting: number;
  jobsFailed: number;
  attemptsPending: number;
  attemptsAwaitingDischarge: number;
  /** Sources whose copies still failed after every retry, newest first (at most 10): listed, never silently left to fall back. */
  failedSources: string[];
}

export async function copyWorkHealth(): Promise<CopyWorkHealth> {
  const r = await db.execute(sql`
    SELECT
      (SELECT count(*) FROM async_jobs WHERE queue = ${PICTURE_COPY_QUEUE} AND status IN ('pending', 'processing', 'recovering'))::int AS waiting,
      (SELECT count(*) FROM async_jobs WHERE queue = ${PICTURE_COPY_QUEUE} AND status = 'failed')::int AS failed,
      (SELECT count(*) FROM picture_copy_attempts WHERE state = 'pending')::int AS pending,
      (SELECT count(*) FROM picture_copy_attempts WHERE state = 'abandoned' AND discharged_at IS NULL)::int AS awaiting`);
  const row = r.rows[0] as { waiting: number; failed: number; pending: number; awaiting: number };
  // A failed job whose source still lacks a copy row: fixed sources drop off as soon as their copies exist.
  const sizes = APPLICABLE_SIZES.member_upload.length;
  const failed = await db.execute(sql`
    SELECT f.p FROM (
      SELECT payload->>'sourcePath' AS p, max(updated_at) AS at FROM async_jobs
      WHERE queue = ${PICTURE_COPY_QUEUE} AND status = 'failed' AND updated_at > now() - interval '7 days'
      GROUP BY payload->>'sourcePath') f
    WHERE f.p IS NOT NULL AND (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = f.p) < ${sizes}
    ORDER BY f.at DESC LIMIT 10`);
  return {
    jobsWaiting: row.waiting, jobsFailed: row.failed, attemptsPending: row.pending, attemptsAwaitingDischarge: row.awaiting,
    failedSources: (failed.rows as { p: string }[]).map((x) => x.p),
  };
}
