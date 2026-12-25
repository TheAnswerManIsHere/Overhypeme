/**
 * @purpose The larger meme (PLAN_PHASE17_MEME_MAXIT.md D5, D6, D7): every eligible meme of a maxed source gets one larger file, drawn from the source's enlarged original with the meme's frozen caption runs, framing, ratio and recorded watermark choice, its own provenance record and invisible watermark chained to the enlarged source's record, beside the meme's existing file, which is never rewritten. Which memes are owed one is one rule (`eligibleRedrawsSql`); source completion and meme save schedule the work in their own transactions, and a bounded pass settles stranded rows and schedules whatever either missed. The redraw names its file before storing it, rechecks the meme and source before publishing while it owns its job, and on failure queues its file for deletion and leaves a free retry; it never touches the source run, a place in the allowance, or Hy.
 * @subsystem studio
 */
import sharp from "sharp";
import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  asyncJobsTable, imageProvenanceTable, memeEnlargementsTable, memesTable, pictureEnlargementsTable, uploadImageMetadataTable, userAiImagesTable,
  ENLARGEMENT_MAX_PIXELS, type AsyncJobRow, type MemeEnlargement,
} from "@workspace/db/schema";
import type { MemeAspectRatio, MemeCaption } from "@workspace/api-zod";
import { enqueueJob, registerJobHandler, terminalFailure, type HandlerResult, type JobHandler } from "../asyncJobs";
import { JobOwnershipLostError, fencedTransaction } from "../jobFence";
import { holdBoundaryShared } from "../reports/preservation";
import { liveContent } from "../contentVisibility";
import { rowRestricted } from "../reports/restrictions";
import { readStoredOrMissing } from "../reports/handlingCopies";
import { captionPlainText, generateMemeBuffer, memeRenderSize, type FramingTransform, type TextOptions } from "../memeGenerator";
import { plannedEnlargement } from "./recipe";
import { isAiDrawnSource } from "../memeComposite";
import { finishMeme } from "../provenance/meme";
import { SYSTEM_ACTOR } from "../provenance/records";
import { memeEnlargedKey, memeKey, memeObjectPaths } from "../storageKeys";
import { ObjectStorageService } from "../objectStorage";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import type { Executor } from "../visualConceptOwner";

const storage = new ObjectStorageService();

export const MEME_ENLARGEMENT_QUEUE = "meme_enlargement";
/** The job's dedupe key: one live job per row. */
export const memeEnlargementJobKey = (rowId: number): string => `meme-enlargement:${rowId}`;

/** A row with no live job this long after its last change is stranded; one not done this long after it began is stopped. */
const MEME_ENLARGEMENT_STRANDED_AFTER_MS = 5 * 60_000;
const MEME_ENLARGEMENT_DEADLINE_MS = 60 * 60_000;
/** A failed redraw is scheduled again, free, after this long, until it has failed this many times (D5). */
export const MEME_REDRAW_RETRY_AFTER_MS = 10 * 60_000;
export const MEME_REDRAW_MAX_FAILURES = 3;

/** The codes a failed redraw is recorded with. `gone` is the meme or its source leaving, which no retry counts. */
export const MEME_ENLARGEMENT_FAILURES = {
  gone: "meme_enlargement_gone",
  noRecord: "meme_enlargement_no_record",
  notLarger: "meme_enlargement_not_larger",
  stranded: "meme_enlargement_stranded",
  deadline: "meme_enlargement_deadline",
  exhausted: "meme_enlargement_exhausted",
} as const;
export type MemeEnlargementFailureCode = (typeof MEME_ENLARGEMENT_FAILURES)[keyof typeof MEME_ENLARGEMENT_FAILURES];

// ── Files ────────────────────────────────────────────────────────────────

/**
 * Every larger file named for the `memes` row in the enclosing query, by a row that has not failed (a
 * running row's file is the meme's until its publication or failure settles it). Select it beside the
 * slug wherever a meme's files are gathered; `memeFilePaths` requires it. Spelled with the table's name.
 */
export const memeEnlargedPathsSql = sql<string[]>`(SELECT coalesce(array_agg(x.path ORDER BY x.path), ARRAY[]::text[]) FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.state <> 'failed' AND x.path IS NOT NULL)`;

/** Every stored file of a meme: its own, in every key form it can use, and its larger files (D5). */
export function memeFilePaths(row: { slug: string; enlargedPaths: readonly string[] | null }): string[] {
  return [...memeObjectPaths(row.slug), ...(row.enlargedPaths ?? [])];
}

/** The larger file the `memes` row in the enclosing query has published, or null. */
export const publishedLargerMemeSql = sql<string | null>`(SELECT x.path FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.state = 'done' ORDER BY x.finished_at DESC LIMIT 1)`;
/** The row of that file, for its cache identity. */
export const publishedLargerMemeIdSql = sql<number | null>`(SELECT x.id FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.state = 'done' ORDER BY x.finished_at DESC LIMIT 1)`.mapWith((v) => (v == null ? null : Number(v)));

// ── Which memes are owed a larger file ───────────────────────────────────

/**
 * The (meme, done run) pairs owed a redraw, the one rule (D5, D6): a live meme, not restricted, not
 * quarantined, baked, with its watermark choice recorded (Q2: 1: never guessed), made by the run's member
 * from the run's still-live, unrestricted source; `scope` narrows it. `owed` also requires that no row is
 * queued, running or done for the pair, and that a failed one may be retried; without it the rule is the
 * one a redraw rechecks before it publishes. A row that failed because the meme or source left is neither
 * counted nor waited on: a restored meme or source is owed its file at once.
 */
function eligibleRedrawsSql(scope: SQL, owed: boolean | "manual"): SQL {
  const noLiveRow = sql`
      AND NOT EXISTS (SELECT 1 FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.enlargement_id = e.id AND x.state <> 'failed')`;
  // The free retries: a counted failure waits its delay, and stops after MEME_REDRAW_MAX_FAILURES. A member's
  // own "Try again" after they ran out (D8, `manual`) waits for no delay and counts no failures.
  const retryRule = sql`
      AND NOT EXISTS (SELECT 1 FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.enlargement_id = e.id AND x.state = 'failed'
                      AND x.failure_code <> ${MEME_ENLARGEMENT_FAILURES.gone}
                      AND x.updated_at > now() - ${`${MEME_REDRAW_RETRY_AFTER_MS / 1000} seconds`}::interval)
      AND (SELECT count(*) FROM meme_enlargements x WHERE x.meme_id = memes.id AND x.enlargement_id = e.id AND x.state = 'failed'
           AND x.failure_code <> ${MEME_ENLARGEMENT_FAILURES.gone}) < ${MEME_REDRAW_MAX_FAILURES}`;
  const notOwed = owed === "manual" ? noLiveRow : owed ? sql`${noLiveRow} ${retryRule}` : sql``;
  const memeOk = sql`memes.watermark IS NOT NULL AND memes.baked_at IS NOT NULL AND memes.status = 'live'
    AND ${liveContent(memesTable)} AND NOT ${rowRestricted("meme")} ${notOwed} AND ${scope}`;
  // One branch per source kind, each an index lookup from the run to its memes.
  return sql`(
    SELECT memes.id AS meme_id, e.id AS enlargement_id
    FROM picture_enlargements e
    JOIN user_ai_images ON user_ai_images.id = e.image_id
    JOIN memes ON memes.image_source->>'aiImageId' = e.image_id::text AND memes.image_source->>'type' = 'ai_picture'
    WHERE e.state = 'done' AND e.source_kind = 'ai_image' AND memes.created_by_id = e.user_id
      AND ${liveContent(userAiImagesTable)} AND NOT ${rowRestricted("ai_image")} AND ${memeOk}
    UNION ALL
    SELECT memes.id, e.id
    FROM picture_enlargements e
    JOIN upload_image_metadata ON upload_image_metadata.object_path = e.photo_path
    JOIN memes ON memes.image_source->>'uploadKey' = e.photo_path AND memes.image_source->>'type' = 'upload'
    WHERE e.state = 'done' AND e.source_kind = 'photo' AND memes.created_by_id = e.user_id
      AND ${liveContent(uploadImageMetadataTable)} AND NOT ${rowRestricted("photo")} AND ${memeOk}
  )`;
}

export type RedrawScope = { memeId: number } | { runId: number } | { all: true };

const scopeSql = (scope: RedrawScope): SQL =>
  "memeId" in scope ? sql`memes.id = ${scope.memeId}` : "runId" in scope ? sql`e.id = ${scope.runId}` : sql`true`;

/**
 * Schedule a redraw, in `tx`, for every pair `scope` covers that is owed one: a queued row and its job
 * (D5). Called by a source run's publication, a meme's save, and the reconciliation pass; `manual` is the
 * owner's "Try again" once the free retries have run out (D8), which schedules one more, free. Returns the rows.
 */
export async function scheduleMemeRedraws(tx: Executor, scope: RedrawScope, limit = 200, manual = false): Promise<number[]> {
  const inserted = await tx.execute<{ id: number }>(sql`
    INSERT INTO meme_enlargements (meme_id, enlargement_id)
    SELECT o.meme_id, o.enlargement_id FROM ${eligibleRedrawsSql(scopeSql(scope), manual ? "manual" : true)} AS o
    ORDER BY o.meme_id LIMIT ${limit}
    ON CONFLICT DO NOTHING
    RETURNING id`);
  const ids = inserted.rows.map((r) => Number(r.id));
  for (const id of ids) {
    await enqueueJob({ queue: MEME_ENLARGEMENT_QUEUE, payload: { memeEnlargementId: id }, dedupeKey: memeEnlargementJobKey(id) }, tx);
  }
  return ids;
}

/** Whether the pair is still eligible, read in `executor` (D5: a redraw rechecks before it publishes). */
async function stillEligible(executor: Executor, memeId: number, runId: number): Promise<boolean> {
  const r = await executor.execute<{ ok: number }>(sql`SELECT 1 AS ok FROM ${eligibleRedrawsSql(sql`memes.id = ${memeId} AND e.id = ${runId}`, false)} AS o LIMIT 1`);
  return r.rows.length > 0;
}

/**
 * Where a meme's larger file from the done run `runId` stands, for its owner's page (D8): whether the pair
 * is eligible now, the latest row's state, and how many counted failures it has had (a "gone" failure is
 * not counted). Read by `memeMaxItView` only.
 */
export async function memeRedrawState(memeId: number, runId: number): Promise<{ eligible: boolean; latest: MemeEnlargement["state"] | null; failures: number }> {
  const x = memeEnlargementsTable;
  const [eligible, rows] = await Promise.all([
    stillEligible(db, memeId, runId),
    db.select({ state: x.state, failureCode: x.failureCode }).from(x)
      .where(and(eq(x.memeId, memeId), eq(x.enlargementId, runId))).orderBy(desc(x.id)),
  ]);
  return {
    eligible,
    latest: rows[0]?.state ?? null,
    failures: rows.filter((r) => r.state === "failed" && r.failureCode !== MEME_ENLARGEMENT_FAILURES.gone).length,
  };
}

// ── Ending a row ─────────────────────────────────────────────────────────

/** End a queued or running row as failed, in `tx`, and queue the file it named. Null when it had already ended. */
export async function failMemeEnlargementIn(tx: Executor, rowId: number, code: MemeEnlargementFailureCode, message: string): Promise<string[] | null> {
  const x = memeEnlargementsTable;
  const [ended] = await tx.update(x)
    .set({ state: "failed", failureCode: code, failureMessage: message.slice(0, 2000), finishedAt: sql`now()` as never, updatedAt: sql`now()` as never })
    .where(and(eq(x.id, rowId), inArray(x.state, ["queued", "running"])))
    .returning({ path: x.path });
  if (!ended) return null;
  return ended.path ? queueStoredFileDeletions(tx, [ended.path], "enlargement_unpublished") : [];
}

async function failMemeEnlargement(rowId: number, code: MemeEnlargementFailureCode, message: string): Promise<boolean> {
  const queued = await db.transaction((tx) => failMemeEnlargementIn(tx, rowId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return queued !== null;
}

async function endFailed(rowId: number, code: MemeEnlargementFailureCode, message: string): Promise<HandlerResult> {
  const queued = await fencedTransaction(db, (tx) => failMemeEnlargementIn(tx, rowId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return terminalFailure(code, message);
}

// ── The redraw ───────────────────────────────────────────────────────────

/** What the meme's bake drew (`memeSnapshot`): the words exactly as drawn, and how they were laid out. */
interface BakeRecord {
  id: number;
  /** The meme's own file's width, as its record measured it: a larger file must exceed it. */
  width: number | null;
  captionRuns: MemeCaption;
  textOptions: TextOptions | null;
  aspectRatio: MemeAspectRatio;
  framingTransform: FramingTransform | null;
  imageSource: { type: string };
}

/** The meme's bake record: the one stored at its own file's key. Null for a meme baked before tracing. */
async function bakeRecordOf(slug: string): Promise<BakeRecord | null> {
  const p = imageProvenanceTable;
  const [row] = await db.select({ id: p.id, width: p.width, snapshot: p.snapshot }).from(p)
    .where(and(eq(p.memeSlug, slug), eq(p.kind, "meme_bake"), eq(p.objectPath, `/objects/${memeKey(slug, "jpg")}`)))
    .orderBy(desc(p.createdAt)).limit(1);
  const s = row?.snapshot as Record<string, unknown> | undefined;
  if (!row || !s?.["captionRuns"]) return null;
  return {
    id: row.id,
    width: row.width,
    captionRuns: s["captionRuns"] as MemeCaption,
    textOptions: (s["textOptions"] ?? null) as TextOptions | null,
    aspectRatio: ((s["aspectRatio"] as string | undefined) ?? "landscape") as MemeAspectRatio,
    framingTransform: (s["framingTransform"] ?? null) as FramingTransform | null,
    imageSource: (s["imageSource"] ?? { type: "upload" }) as { type: string },
  };
}

/**
 * Whether maxing a source of `source`'s size (as the renderer draws it) would give the meme at `slug` a larger
 * file (Q1: 1, David 2026-12-18): the meme redrawn from the planned enlargement, by the renderer's own size
 * rule, against the meme's own width. A source far wider than the meme's frame can stay under the canvas after
 * the 36 MP ceiling limits its enlargement, and its meme would come out the same size; it is not offered.
 * Null when the meme's bake record is missing (the redraw then decides).
 */
export async function largerMemeWouldGrow(slug: string, source: { width: number; height: number }): Promise<boolean | null> {
  const bake = await bakeRecordOf(slug);
  if (!bake) return null;
  const before = bake.width ?? memeRenderSize(source, bake.aspectRatio, bake.framingTransform).width;
  const after = memeRenderSize(plannedEnlargement(source).output, bake.aspectRatio, bake.framingTransform, { maxPixels: ENLARGEMENT_MAX_PIXELS });
  return after.width > before;
}

const retry = (message: string): HandlerResult => ({ ok: false, error: message });

export const memeEnlargementHandler: JobHandler = {
  async run(payload: unknown): Promise<HandlerResult> {
    const rowId = (payload as { memeEnlargementId?: unknown })?.memeEnlargementId;
    if (typeof rowId !== "number") return { ok: false, error: "meme_enlargement: payload missing memeEnlargementId", retryable: false, code: "bad_payload" };
    const x = memeEnlargementsTable;
    const [row] = await db.select().from(x).where(eq(x.id, rowId)).limit(1);
    if (!row) return { ok: true, result: { rowId, gone: true } };
    if (row.state === "done" || row.state === "failed") return { ok: true, result: { rowId, state: row.state } };
    await fencedTransaction(db, (tx) => tx.update(x).set({ state: "running", attempts: sql`${x.attempts} + 1` as never, updatedAt: sql`now()` as never })
      .where(and(eq(x.id, rowId), inArray(x.state, ["queued", "running"]))));
    return redraw(row);
  },
  // Retries ran out: the row ends failed and the pass schedules a free retry later (D5).
  async onAbandon(row: AsyncJobRow): Promise<void> {
    const rowId = (row.payload as { memeEnlargementId?: unknown } | null)?.memeEnlargementId;
    if (typeof rowId !== "number") return;
    await failMemeEnlargement(rowId, MEME_ENLARGEMENT_FAILURES.exhausted, "Preparing the larger meme kept failing, so it was stopped.");
  },
};

async function redraw(row: MemeEnlargement): Promise<HandlerResult> {
  const x = memeEnlargementsTable;
  const [meme] = await db.select({ id: memesTable.id, slug: memesTable.permalinkSlug, factId: memesTable.factId, watermark: memesTable.watermark, createdById: memesTable.createdById })
    .from(memesTable).where(eq(memesTable.id, row.memeId)).limit(1);
  const [run] = await db.select({
    id: pictureEnlargementsTable.id, enlargedPath: pictureEnlargementsTable.enlargedPath,
    intendedWidth: pictureEnlargementsTable.intendedWidth, intendedHeight: pictureEnlargementsTable.intendedHeight,
  })
    .from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.id, row.enlargementId)).limit(1);
  if (!meme || !run?.enlargedPath || meme.watermark == null || !(await stillEligible(db, row.memeId, row.enlargementId))) {
    return endFailed(row.id, MEME_ENLARGEMENT_FAILURES.gone, "The meme or the picture it was made from is no longer available.");
  }
  const bake = await bakeRecordOf(meme.slug);
  if (!bake) return endFailed(row.id, MEME_ENLARGEMENT_FAILURES.noRecord, "The meme's own record could not be found, so it cannot be redrawn.");

  // The source's enlarged original (D5): an AI Image run's larger unmarked original, or a photo run's one file.
  const source = await readStoredOrMissing(storage, run.enlargedPath);
  if (source === "missing") return endFailed(row.id, MEME_ENLARGEMENT_FAILURES.gone, "The larger picture this meme is made from is gone.");
  if (!source) return retry("the larger picture could not be read now");
  // The meme's own width, from its bake record; read from its file only for a record that did not measure it.
  let beforeWidth = bake.width;
  if (beforeWidth == null) {
    const existing = await readStoredOrMissing(storage, `/objects/${memeKey(meme.slug, "jpg")}`);
    if (existing === "missing") return endFailed(row.id, MEME_ENLARGEMENT_FAILURES.gone, "The meme's own file is gone.");
    if (!existing) return retry("the meme's own file could not be read now");
    beforeWidth = (await sharp(existing.bytes).metadata()).width ?? null;
  }

  // The file is named on the row before it is stored (D5): a worker stopped after storing it leaves a file
  // the row's failure or the pass queues for deletion. Every attempt names a file of its own (the time it
  // began, as a "Max it" run's files are named), so a retry never reuses a name an earlier attempt stored or
  // queued for deletion, and the earlier attempt's name is queued now.
  const subPath = memeEnlargedKey(meme.slug, row.id, Date.now());
  const path = `/objects/${subPath}`;
  const named = await fencedTransaction(db, async (tx) => {
    const [prior] = await tx.select({ path: x.path }).from(x).where(eq(x.id, row.id)).for("update");
    const [r] = await tx.update(x).set({ path, updatedAt: sql`now()` as never }).where(and(eq(x.id, row.id), eq(x.state, "running"))).returning({ id: x.id });
    if (!r) return null;
    return prior?.path && prior.path !== path ? queueStoredFileDeletions(tx, [prior.path], "enlargement_unpublished") : [];
  });
  if (named === null) return terminalFailure(MEME_ENLARGEMENT_FAILURES.gone, "This redraw ended before its file was saved.");
  if (named.length) await cleanUpQueuedFiles(named);

  // Drawn with what the meme's bake drew (D5, D6): the frozen caption runs, layout and framing, and the
  // recorded watermark choice; never today's fact text or name. Finished like every meme (D7): its own record
  // and sha256, a new invisible watermark id and the stamp, chained to the enlarged source's record.
  let bytes: Buffer;
  try {
    const finished = await finishMeme(
      {
        kind: "meme_bake",
        actor: SYSTEM_ACTOR,
        factId: meme.factId,
        memeSlug: meme.slug,
        objectPath: path,
        backgroundObjectPath: run.enlargedPath,
        snapshot: {
          caption: captionPlainText(bake.captionRuns),
          captionRuns: bake.captionRuns,
          textOptions: bake.textOptions,
          imageSource: bake.imageSource,
          aspectRatio: bake.aspectRatio,
          framingTransform: bake.framingTransform,
          watermark: meme.watermark,
          memeCreatorId: meme.createdById,
          enlargement: { rowId: row.id, runId: run.id, bakeRecordId: bake.id },
        },
      },
      (watermarkId) => generateMemeBuffer(
        { type: "image", imageData: source.bytes },
        captionPlainText(bake.captionRuns),
        bake.textOptions ?? undefined,
        bake.aspectRatio,
        bake.framingTransform ?? undefined,
        bake.captionRuns,
        watermarkId,
        { watermark: meme.watermark !== false, madeWithAi: isAiDrawnSource(bake.imageSource) },
        // Placed at the planned size, the source's own ratio: SeedVR2 stretches the picture to sides it
        // rounds up (`returnedSize`), and drawn at that ratio the meme's framing would move (Issue #2073).
        { maxPixels: ENLARGEMENT_MAX_PIXELS, ...(run.intendedWidth && run.intendedHeight ? { pictureSize: { width: run.intendedWidth, height: run.intendedHeight } } : {}) },
      ),
    );
    bytes = finished.bytes;
  } catch (err) {
    return retry(`the larger meme could not be drawn (${err instanceof Error ? err.message : String(err)})`);
  }
  const { width, height } = await sharp(bytes).metadata();
  if (!width || !height || !beforeWidth || width <= beforeWidth) {
    return endFailed(row.id, MEME_ENLARGEMENT_FAILURES.notLarger, `The redraw came out ${width} px wide, no wider than the meme's ${beforeWidth} px.`);
  }

  const discard = async () => {
    const queued = await db.transaction((tx) => queueStoredFileDeletions(tx, [path], "enlargement_unpublished"));
    await cleanUpQueuedFiles(queued);
  };
  try {
    await storage.uploadObjectBuffer({ subPath, buffer: bytes, contentType: "image/jpeg" });
  } catch (err) {
    await discard();
    return retry(`the larger meme could not be saved (${err instanceof Error ? err.message : String(err)})`);
  }

  // Publication (D5): only while this worker owns its job, and the meme and its source are still eligible.
  // The meme's row is locked, so a delete, a purge or a restriction waits for this or finds it done.
  // It holds the preservation boundary first, as every path that changes what a report would claim does (D7):
  // a report's intake reads the meme either before this publishes or after, never between.
  let published: { done: true } | { queued: string[] | null };
  try {
    published = await fencedTransaction(db, async (tx) => {
    await holdBoundaryShared(tx);
    await tx.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.id, row.memeId)).for("update");
    if (!(await stillEligible(tx, row.memeId, row.enlargementId))) {
      return { queued: await failMemeEnlargementIn(tx, row.id, MEME_ENLARGEMENT_FAILURES.gone, "The meme or its picture was removed while its larger version was being prepared.") };
    }
    const [done] = await tx.update(x).set({ state: "done", width, height, finishedAt: sql`now()` as never, updatedAt: sql`now()` as never })
      .where(and(eq(x.id, row.id), eq(x.state, "running"))).returning({ id: x.id });
    return done ? { done: true as const } : { queued: null };
    });
  } catch (err) {
    // A worker that lost its job stored a file nobody will publish: its name is its own, so it is queued for
    // deletion here, whatever its successor has done since.
    if (err instanceof JobOwnershipLostError) await discard();
    throw err;
  }
  if ("done" in published) return { ok: true, result: { rowId: row.id, width, height } };
  if (published.queued?.length) await cleanUpQueuedFiles(published.queued);
  else await discard();
  return terminalFailure(MEME_ENLARGEMENT_FAILURES.gone, "The meme or its picture was removed while its larger version was being prepared.");
}

export function registerMemeEnlargementHandler(): void {
  // Reading a large picture, drawing up to 36 MP and storing it: ten minutes covers it with room to spare. A
  // redraw calls no vendor and names its file before storing it, so a stopped holder's row is simply run again,
  // at once: the rerun queues the file it named for deletion and names a new one (`memeEnlargedKey`).
  registerJobHandler(MEME_ENLARGEMENT_QUEUE, memeEnlargementHandler, { lane: "render", executionLimitMs: 10 * 60_000, recoveryProtocol: 1, fastReclaim: true });
}

// ── The pass ─────────────────────────────────────────────────────────────

export interface MemeEnlargementPassResult { stranded: number; deadline: number; scheduled: number }

/**
 * Settle every row that will never finish (no live job for MEME_ENLARGEMENT_STRANDED_AFTER_MS, or past
 * MEME_ENLARGEMENT_DEADLINE_MS), then schedule what source completion and meme save missed: two commits
 * racing, a meme restored from Recently deleted, a lifted restriction, a failed redraw due its free retry.
 * Bounded by `limit` a pass; run every minute beside the "Max it" settlement.
 */
export async function runMemeEnlargementPass(now = Date.now(), limit = 50): Promise<MemeEnlargementPassResult> {
  const result: MemeEnlargementPassResult = { stranded: 0, deadline: 0, scheduled: 0 };
  const x = memeEnlargementsTable;
  const open = await db.select({ id: x.id, createdAt: x.createdAt }).from(x)
    .where(and(inArray(x.state, ["queued", "running"]), lt(x.updatedAt, new Date(now - MEME_ENLARGEMENT_STRANDED_AFTER_MS))))
    .limit(200);
  if (open.length) {
    const live = new Set((await db.select({ key: asyncJobsTable.dedupeKey }).from(asyncJobsTable)
      .where(and(
        eq(asyncJobsTable.queue, MEME_ENLARGEMENT_QUEUE),
        inArray(asyncJobsTable.dedupeKey, open.map((r) => memeEnlargementJobKey(r.id))),
        inArray(asyncJobsTable.status, ["pending", "processing", "recovering"]),
      ))).map((j) => j.key));
    for (const r of open) {
      const pastDeadline = r.createdAt.getTime() < now - MEME_ENLARGEMENT_DEADLINE_MS;
      if (!pastDeadline && live.has(memeEnlargementJobKey(r.id))) continue;
      const ended = pastDeadline
        ? await failMemeEnlargement(r.id, MEME_ENLARGEMENT_FAILURES.deadline, "Preparing the larger meme took too long, so it was stopped.")
        : await failMemeEnlargement(r.id, MEME_ENLARGEMENT_FAILURES.stranded, "Preparing the larger meme stopped before it finished.");
      if (ended) result[pastDeadline ? "deadline" : "stranded"]++;
    }
  }
  result.scheduled = (await db.transaction((tx) => scheduleMemeRedraws(tx, { all: true }, limit))).length;
  if (result.stranded + result.deadline + result.scheduled > 0) logger.info(result, "[meme-enlargements] pass");
  return result;
}
