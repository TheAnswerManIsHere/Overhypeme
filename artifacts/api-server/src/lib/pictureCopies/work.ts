/**
 * @purpose When copies get made (plan PLAN_SCREEN_SIZE_COPIES.md, *Making copies* and *Backfill*; Issue #2017): the trigger after an upload commits (a short inline attempt, then an idempotent per-source job), read-triggered repair, the hourly sweep over sources missing applicable copies and over attempts a stopped worker left, and the backfill's dry run and write pass. Automatic work reaches the pictures stored before this release only once the backfill's write pass has started that kind's conversion.
 * @subsystem media
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { type CopySize } from "@workspace/db/schema";
import { enqueueJob, registerJobHandler, terminalFailure, JOB_PRIORITY, RESUMES_FROM_CHECKPOINTS, type JobHandler } from "../asyncJobs";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { makeCopiesOf, overhypeEligibleSql, outstandingSizes, aiImageEligibleSql, sourceOf, uploadEligibleSql, type CopyOutcome } from "./maker";
import { OVERHYPE_PREFIXES } from "../storageKeys";
import { objectExists, storedOverhypePath } from "./overhypeFile";
import { APPLICABLE_SIZES, GENERATED_KINDS, ruleFor, type SourceKind } from "./sizes";

export const PICTURE_COPY_QUEUE = "picture_copies";

/** How long a save waits for its first inline attempt before handing the rest to the job (Q5). */
export const INLINE_BUDGET_MS = 3_000;
/** A pending attempt untouched this long belongs to a worker that stopped: it is abandoned. */
export const ATTEMPT_LEASE = "30 minutes";
/** How long after abandonment a late upload could still land; only then is storage checked and the obligation discharged. */
export const LATE_UPLOAD_WINDOW = "1 hour";

/**
 * Every path the file of a legacy Overhype aliased `alias` can sit under, in SQL: what `overhypeObjectPaths(slug)`
 * lists. A baked one's path is its row's `file_path`.
 */
export function legacyOverhypePathsSql(alias: string): ReturnType<typeof sql> {
  const m = sql.raw(alias);
  const hashed = (prefix: string, ext: "jpg" | "png") => {
    const dotExt = sql.raw(`'.${ext}'`);
    return sql`${prefix} || left(encode(sha256(convert_to(${m}.permalink_slug || ${dotExt}, 'UTF8')), 'hex'), 2) || '/' || ${m}.permalink_slug || ${dotExt}`;
  };
  const [now, before] = OVERHYPE_PREFIXES as [string, string];
  return sql`(${hashed(now, "jpg")}), (${hashed(before, "jpg")}), (${hashed(before, "png")}),
          (${before} || ${m}.permalink_slug || '.jpg'), (${before} || ${m}.permalink_slug || '.png')`;
}

/**
 * Every source of a kind, as rows (`path`, `created_at`, `eligible`), optionally narrowed to one row by its
 * key (an upload's path; an Overhype's or an AI Image's id). An Overhype's source here is its baked file; an Overhype stored
 * before recipes has no one path SQL can name, so `legacyOverhypes` lists those and storage says where each file is.
 */
function sourcesSql(kind: SourceKind, key?: string): ReturnType<typeof sql> {
  switch (kind) {
    case "member_upload":
      return sql`SELECT u.object_path AS path, u.created_at, ${uploadEligibleSql("u")} AS eligible
        FROM upload_image_metadata u WHERE u.purpose IS DISTINCT FROM 'friend' ${key !== undefined ? sql`AND u.object_path = ${key}` : sql``}`;
    case "overhype_bake":
      return sql`SELECT m.file_path AS path, m.created_at, ${overhypeEligibleSql("m")} AS eligible
        FROM overhypes m WHERE m.baked_at IS NOT NULL ${key !== undefined ? sql`AND m.id = ${Number(key)}` : sql``}`;
    case "ai_image":
      return sql`SELECT coalesce(o.marked_path, o.storage_path) AS path, o.created_at, ${aiImageEligibleSql("o")} AS eligible
        FROM user_ai_images o WHERE o.image_type = ${MEMBER_PICTURE_IMAGE_TYPE} ${key !== undefined ? sql`AND o.id = ${Number(key)}` : sql``}`;
  }
}

/**
 * The conversion gate over a source row aliased `s`: until a kind's conversion has started (its backfill's
 * write pass, run only after the dry run's report has been given to David), automatic work reaches only the
 * pictures stored since that kind's release.
 */
function gateSql(kind: SourceKind): ReturnType<typeof sql> {
  return sql`EXISTS (SELECT 1 FROM picture_copy_conversion c WHERE c.kind = ${kind}
    AND (c.started_at IS NOT NULL OR s.created_at >= c.covers_since))`;
}

/** Whether automatic work may make this source's copies now: it is a source, eligible, and inside its kind's gate. */
export async function inAutomaticScope(sourcePath: string): Promise<boolean> {
  const info = await sourceOf(db, sourcePath);
  if (!info || !GENERATED_KINDS.includes(info.kind)) return false;
  const key = info.kind === "member_upload" ? sourcePath : info.target.key;
  // An Overhype stored before recipes has no baked path: its row is matched by id, whatever older path holds its file.
  const r = info.kind === "overhype_bake"
    ? await db.execute(sql`SELECT 1 FROM overhypes s WHERE s.id = ${Number(key)} AND ${overhypeEligibleSql("s")} AND ${gateSql("overhype_bake")} LIMIT 1`)
    : await db.execute(sql`SELECT 1 FROM (${sourcesSql(info.kind, key)}) s WHERE s.path = ${sourcePath} AND s.eligible AND ${gateSql(info.kind)} LIMIT 1`);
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

/** Sources of a kind in scope that are missing at least one applicable copy row, in path order. */
async function sourcesMissingCopies(kind: SourceKind, limit: number, afterPath: string | null): Promise<string[]> {
  const sizes = sql.join(APPLICABLE_SIZES[kind].map((sz) => sql`${sz}`), sql`, `);
  const r = await db.execute(sql`
    SELECT s.path FROM (${sourcesSql(kind)}) s
    WHERE s.eligible AND ${gateSql(kind)}
      ${afterPath ? sql`AND s.path > ${afterPath}` : sql``}
      AND (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = s.path AND pc.size IN (${sizes})) < ${APPLICABLE_SIZES[kind].length}
    ORDER BY s.path LIMIT ${limit}`);
  return (r.rows as { path: string }[]).map((x) => x.path);
}

interface LegacyOverhype {
  id: number;
  slug: string;
  eligible: boolean;
  /** Its applicable copy rows, whichever of its older paths holds its file. */
  rows: number;
}

/**
 * Overhypes stored as a file before recipes existed (no recipe, never baked), in id order after `afterId`.
 * `inScope`: only the eligible ones inside the conversion gate still missing a copy row, for the sweep and the
 * write pass; without it every one, for the dry run.
 */
async function legacyOverhypes(opts: { inScope: boolean; limit: number; afterId: number }): Promise<LegacyOverhype[]> {
  const sizes = sql.join(APPLICABLE_SIZES.overhype_bake.map((sz) => sql`${sz}`), sql`, `);
  const r = await db.execute(sql`
    SELECT * FROM (
      SELECT s.id, s.permalink_slug AS slug, ${overhypeEligibleSql("s")} AS eligible, ${gateSql("overhype_bake")} AS gated,
        (SELECT count(*) FROM picture_copies pc WHERE pc.size IN (${sizes}) AND pc.source_object_path IN (
          ${legacyOverhypePathsSql("s")}))::int AS rows
      FROM overhypes s WHERE s.image_source IS NULL AND s.baked_at IS NULL AND s.id > ${opts.afterId}) l
    ${opts.inScope ? sql`WHERE l.eligible AND l.gated AND l.rows < ${APPLICABLE_SIZES.overhype_bake.length}` : sql``}
    ORDER BY l.id LIMIT ${opts.limit}`);
  return (r.rows as unknown as LegacyOverhype[]).map((m) => ({ ...m, id: Number(m.id) }));
}

async function* everyLegacyOverhype(inScope: boolean, cap: number): AsyncGenerator<LegacyOverhype> {
  let afterId = 0;
  let seen = 0;
  while (seen < cap) {
    const batch = await legacyOverhypes({ inScope, limit: Math.min(500, cap - seen), afterId });
    if (!batch.length) return;
    for (const m of batch) yield m;
    seen += batch.length;
    afterId = batch[batch.length - 1]!.id;
  }
}

/** Where an older Overhype's file is: its path, "missing" (no file in our storage), or "failed" (storage could not say; retryable). */
async function legacyOverhypeFile(m: LegacyOverhype): Promise<{ path: string } | "missing" | "failed"> {
  try {
    const path = await storedOverhypePath({ slug: m.slug, bakedAt: null, filePath: null, imageSource: null });
    return path ? { path } : "missing";
  } catch (err) {
    logger.warn({ err, overhypeId: m.id }, "[picture-copies] an older Overhype's file could not be looked for; the next sweep retries it");
    return "failed";
  }
}

/** Every in-scope source of a kind missing a copy row, in path order, at most `cap` of them. */
async function* missingSources(kind: SourceKind, cap: number): AsyncGenerator<string> {
  let after: string | null = null;
  let seen = 0;
  for (;;) {
    const batch = await sourcesMissingCopies(kind, Math.min(500, cap - seen), after);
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
  for (const kind of GENERATED_KINDS) {
    for await (const p of missingSources(kind, 5000)) {
      await enqueueCopies(p);
      queued++;
    }
  }
  for await (const m of everyLegacyOverhype(true, 5000)) {
    const file = await legacyOverhypeFile(m);
    if (typeof file === "string") continue;
    await enqueueCopies(file.path);
    queued++;
  }
  if (queued || recovery.abandoned || recovery.requeued) logger.info({ queued, ...recovery }, "[picture-copies] sweep");
  return { recovery, queued };
}

/** The backfill's dry-run counts for one kind (plan, *Backfill*). Reads only. */
export interface DryRunReport {
  kind: SourceKind;
  sources: number;
  /** Every applicable size already has a row. */
  complete: number;
  /** Within every applicable bound (recorded or measurable from its record): no file needed. */
  withinEveryBound: number;
  /** Eligible to make at least one copy now. */
  eligible: number;
  /** Skipped: restricted, held, purge-due, or the owner is leaving. */
  ineligible: number;
  /** No provenance record (from before tracing): copies get a record naming the source's path and hash, and are not marked. */
  noProvenanceRecord: number;
  /** Sources whose file is missing from storage (sampled check off by default; counted when `checkStorage`). */
  missingFile: number | null;
  /** Sources with no known byte size (no record and no non-zero recorded size), left out of the estimate. */
  unknownSize: number;
  /** Estimated bytes the copies would add, from each source's recorded size and the sizes' areas. */
  estimatedAddedBytes: number;
  /**
   * Overhypes only: the Overhypes stored as a file before recipes existed, included in every count above.
   * `noStoredFile` are eligible ones with no file in our storage, never counted as eligible above (storage is
   * always asked about these: it alone knows which older path holds the file).
   */
  legacyOverhypes?: { sources: number; noStoredFile: number };
}

/**
 * The size and dimensions a kind's rows are measured by, beside `sourcesSql`'s: the source's newest record,
 * then, for an upload, its own recorded size and dimensions when they are not zero (zero is "unknown" there).
 */
function hintsSql(kind: SourceKind): ReturnType<typeof sql> {
  return kind === "member_upload"
    ? sql`(SELECT nullif(u.file_size_bytes, 0) FROM upload_image_metadata u WHERE u.object_path = s.path) AS bytes_hint,
          (SELECT nullif(u.width, 0) FROM upload_image_metadata u WHERE u.object_path = s.path) AS w_hint,
          (SELECT nullif(u.height, 0) FROM upload_image_metadata u WHERE u.object_path = s.path) AS h_hint`
    : sql`NULL::bigint AS bytes_hint, NULL::int AS w_hint, NULL::int AS h_hint`;
}

/**
 * Count, without writing, what a kind's backfill would do. The added bytes are estimated from each source's
 * recorded byte size scaled by the area each copy keeps (a JPEG's size roughly tracks its area); a zero
 * recorded size is unknown, never a size. The write pass reports the true figure.
 */
export async function dryRun(kind: SourceKind, opts: { checkStorage?: boolean } = {}): Promise<DryRunReport> {
  const sizes = APPLICABLE_SIZES[kind];
  const sizeList = sql.join(sizes.map((sz) => sql`${sz}`), sql`, `);
  const r = await db.execute(sql`
    SELECT s.path, s.eligible, p.id IS NOT NULL AS has_record,
      coalesce(nullif(p.byte_size, 0), h.bytes_hint) AS bytes, coalesce(p.width, h.w_hint) AS w, coalesce(p.height, h.h_hint) AS h,
      (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = s.path AND pc.size IN (${sizeList}))::int AS rows
    FROM (${sourcesSql(kind)}) s
    CROSS JOIN LATERAL (SELECT ${hintsSql(kind)}) h
    LEFT JOIN LATERAL (SELECT ip.id, ip.width, ip.height, ip.byte_size FROM image_provenance ip WHERE ip.object_path = s.path ORDER BY ip.created_at DESC LIMIT 1) p ON true`);
  const report: DryRunReport = { kind, sources: 0, complete: 0, withinEveryBound: 0, eligible: 0, ineligible: 0, noProvenanceRecord: 0, missingFile: opts.checkStorage ? 0 : null, unknownSize: 0, estimatedAddedBytes: 0 };
  type Row = { path: string; bytes: number | string | null; w: number | null; h: number | null; has_record: boolean; rows: number; eligible: boolean };
  // Count a source whose file is there, or not known to be missing.
  const count = (row: Row) => {
    report.sources++;
    if (!row.has_record) report.noProvenanceRecord++;
    if (row.rows >= sizes.length) { report.complete++; return; }
    if (!row.eligible) { report.ineligible++; return; }
    report.eligible++;
    const bytes = row.bytes == null ? 0 : Number(row.bytes);
    if (!bytes) report.unknownSize++;
    if (row.w && row.h) {
      let within = true;
      for (const sz of sizes) {
        const rule = ruleFor(sz, kind);
        const keep = rule.crop === "square" ? Math.min(1, (Math.min(rule.side, row.w, row.h) ** 2) / (row.w * row.h)) : Math.min(1, rule.w / row.w, rule.h / row.h) ** 2;
        if (keep < 1 || (rule.crop === "square" && row.w !== row.h)) { within = false; report.estimatedAddedBytes += Math.round(bytes * keep); }
      }
      if (within) report.withinEveryBound++;
    }
  };
  for (const row of r.rows as Row[]) {
    if (report.missingFile != null && row.eligible && row.rows < sizes.length && !(await objectExists(row.path).catch(() => true))) {
      report.sources++;
      if (!row.has_record) report.noProvenanceRecord++;
      report.missingFile++;
      continue;
    }
    count(row);
  }
  if (kind === "overhype_bake") {
    const legacy = { sources: 0, noStoredFile: 0 };
    for await (const m of everyLegacyOverhype(false, Number.MAX_SAFE_INTEGER)) {
      legacy.sources++;
      const file = m.eligible && m.rows < sizes.length ? await legacyOverhypeFile(m) : null;
      if (file === "missing") { legacy.noStoredFile++; report.sources++; if (report.missingFile != null) report.missingFile++; continue; }
      const path = file && typeof file === "object" ? file.path : null;
      const rec = path ? (await db.execute(sql`SELECT width AS w, height AS h, byte_size AS bytes FROM image_provenance WHERE object_path = ${path} ORDER BY created_at DESC LIMIT 1`)).rows[0] as Pick<Row, "w" | "h" | "bytes"> | undefined : undefined;
      count({ path: path ?? "", bytes: rec?.bytes ?? null, w: rec?.w ?? null, h: rec?.h ?? null, has_record: rec !== undefined, rows: m.rows, eligible: m.eligible });
    }
    report.legacyOverhypes = legacy;
  }
  return report;
}

/** The backfill's write pass outcome counts (row states: new, no-op, skipped, failed, partial). */
export interface BackfillResult {
  kind: SourceKind;
  sources: number;
  outcomes: Record<CopyOutcome, number>;
  addedBytes: number;
}

/**
 * Start a kind's conversion and make every missing copy, in order, through the write order. Run only after
 * that kind's dry-run report has been given to David. Idempotent: a second pass makes nothing.
 */
export async function backfill(kind: SourceKind, opts: { startedBy: string; limit?: number }): Promise<BackfillResult> {
  await db.execute(sql`UPDATE picture_copy_conversion SET started_at = coalesce(started_at, now()), started_by = coalesce(started_by, ${opts.startedBy}) WHERE kind = ${kind}`);
  const outcomes = { published: 0, within: 0, exists: 0, not_applicable: 0, ineligible: 0, missing: 0, failed: 0 } satisfies Record<CopyOutcome, number>;
  const before = await addedBytes();
  let sources = 0;
  for await (const p of missingSources(kind, opts.limit ?? Number.MAX_SAFE_INTEGER)) {
    sources++;
    for (const o of Object.values(await makeCopiesOf(p))) outcomes[o]++;
  }
  if (kind === "overhype_bake") {
    for await (const m of everyLegacyOverhype(true, (opts.limit ?? Number.MAX_SAFE_INTEGER) - sources)) {
      sources++;
      const file = await legacyOverhypeFile(m);
      if (typeof file === "string") outcomes[file]++;
      else for (const o of Object.values(await makeCopiesOf(file.path))) outcomes[o]++;
    }
  }
  return { kind, sources, outcomes, addedBytes: (await addedBytes()) - before };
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
  /** There are more of them than `failedSources` lists. */
  moreFailedSources: boolean;
}

const FAILED_SOURCES_SHOWN = 10;
const FAILURE_PAGE = 50;

/**
 * Up to `cap` sources whose copy job failed for good and that still need a copy automatic work may make, newest
 * failure first. A failed job row outlives its repair, so what is outstanding is decided before anything is
 * limited: sources with every applicable copy row are left out in SQL (this is polled every few seconds, and
 * after a recovered outage they are most of the rows), and the rest are checked a page at a time until `cap` are
 * found or none are left. A lookup that fails throws: an unanswered question is never read as "nothing failing".
 */
async function outstandingFailures(cap: number): Promise<string[]> {
  // An Overhype's file is the only source under its prefixes; every other kind needs at least the smaller count of rows.
  const others = Math.min(...GENERATED_KINDS.filter((k) => k !== "overhype_bake").map((k) => APPLICABLE_SIZES[k].length));
  const found: string[] = [];
  for (let offset = 0; ; offset += FAILURE_PAGE) {
    const r = await db.execute(sql`
      SELECT f.path FROM (
        SELECT payload->>'sourcePath' AS path, max(updated_at) AS at FROM async_jobs
        WHERE queue = ${PICTURE_COPY_QUEUE} AND status = 'failed' AND payload->>'sourcePath' IS NOT NULL
        GROUP BY 1) f
      WHERE (SELECT count(*) FROM picture_copies pc WHERE pc.source_object_path = f.path)
        < CASE WHEN ${sql.join(OVERHYPE_PREFIXES.map((p) => sql`starts_with(f.path, ${p})`), sql` OR `)} THEN ${APPLICABLE_SIZES.overhype_bake.length}::int ELSE ${others}::int END
      ORDER BY f.at DESC, f.path LIMIT ${FAILURE_PAGE} OFFSET ${offset}`);
    const page = (r.rows as { path: string }[]).map((x) => x.path);
    for (const path of page) {
      if ((await outstandingSizes(path)).length && (await inAutomaticScope(path))) found.push(path);
      if (found.length >= cap) return found;
    }
    if (page.length < FAILURE_PAGE) return found;
  }
}

export async function copyWorkHealth(): Promise<CopyWorkHealth> {
  const r = await db.execute(sql`
    SELECT
      (SELECT count(*) FROM async_jobs WHERE queue = ${PICTURE_COPY_QUEUE} AND status IN ('pending', 'processing', 'recovering'))::int AS waiting,
      (SELECT count(*) FROM async_jobs WHERE queue = ${PICTURE_COPY_QUEUE} AND status = 'failed')::int AS failed,
      (SELECT count(*) FROM picture_copy_attempts WHERE state = 'pending')::int AS pending,
      (SELECT count(*) FROM picture_copy_attempts WHERE state = 'abandoned' AND discharged_at IS NULL)::int AS awaiting`);
  const row = r.rows[0] as { waiting: number; failed: number; pending: number; awaiting: number };
  // One past the cap, so the page can say there are more rather than show a sample as the whole.
  const failed = await outstandingFailures(FAILED_SOURCES_SHOWN + 1);
  return {
    jobsWaiting: row.waiting, jobsFailed: row.failed, attemptsPending: row.pending, attemptsAwaitingDischarge: row.awaiting,
    failedSources: failed.slice(0, FAILED_SOURCES_SHOWN), moreFailedSources: failed.length > FAILED_SOURCES_SHOWN,
  };
}
