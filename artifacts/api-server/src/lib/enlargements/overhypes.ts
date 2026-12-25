/**
 * @purpose The larger Overhype (PLAN_PHASE17_MEME_MAXIT.md D5, D6, D7): every eligible Overhype of a maxed source gets one larger file, drawn from the source's enlarged original with the Overhype's frozen caption runs, framing, ratio and recorded watermark choice, its own provenance record and invisible watermark chained to the enlarged source's record, beside the Overhype's existing file, which is never rewritten. Which Overhypes are owed one is one rule (`eligibleRedrawsSql`); source completion and Overhype save schedule the work in their own transactions, and a bounded pass settles stranded rows and schedules whatever either missed. The redraw names its file before storing it, rechecks the Overhype and source before publishing while it owns its job, and on failure queues its file for deletion and leaves a free retry; it never touches the source run, a place in the allowance, or Hy.
 * @subsystem studio
 */
import sharp from "sharp";
import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  asyncJobsTable, imageProvenanceTable, overhypeEnlargementsTable, overhypesTable, pictureEnlargementsTable, uploadImageMetadataTable, userAiImagesTable,
  ENLARGEMENT_MAX_PIXELS, type AsyncJobRow, type OverhypeEnlargement,
} from "@workspace/db/schema";
import type { OverhypeAspectRatio, OverhypeCaption } from "@workspace/api-zod";
import { enqueueJob, registerJobHandler, terminalFailure, type HandlerResult, type JobHandler } from "../asyncJobs";
import { JobOwnershipLostError, fencedTransaction } from "../jobFence";
import { holdBoundaryShared } from "../reports/preservation";
import { liveContent } from "../contentVisibility";
import { rowRestricted } from "../reports/restrictions";
import { readStoredOrMissing } from "../reports/handlingCopies";
import { captionPlainText, generateOverhypeBuffer, overhypeRenderSize, type FramingTransform, type TextOptions } from "../overhypeGenerator";
import { plannedEnlargement } from "./recipe";
import { isAiDrawnSource } from "../overhypeComposite";
import { finishOverhype } from "../provenance/overhype";
import { SYSTEM_ACTOR } from "../provenance/records";
import { overhypeEnlargedKey, overhypeObjectPaths } from "../storageKeys";
import { ObjectStorageService } from "../objectStorage";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import type { Executor } from "../visualConceptOwner";

const storage = new ObjectStorageService();

export const OVERHYPE_ENLARGEMENT_QUEUE = "overhype_enlargement";
/** The job's dedupe key: one live job per row. */
export const overhypeEnlargementJobKey = (rowId: number): string => `overhype-enlargement:${rowId}`;

/** A row with no live job this long after its last change is stranded; one not done this long after it began is stopped. */
const OVERHYPE_ENLARGEMENT_STRANDED_AFTER_MS = 5 * 60_000;
const OVERHYPE_ENLARGEMENT_DEADLINE_MS = 60 * 60_000;
/** A failed redraw is scheduled again, free, after this long, until it has failed this many times (D5). */
export const OVERHYPE_REDRAW_RETRY_AFTER_MS = 10 * 60_000;
export const OVERHYPE_REDRAW_MAX_FAILURES = 3;

/** The codes a failed redraw is recorded with. `gone` is the Overhype or its source leaving, which no retry counts. */
export const OVERHYPE_ENLARGEMENT_FAILURES = {
  gone: "overhype_enlargement_gone",
  noRecord: "overhype_enlargement_no_record",
  notLarger: "overhype_enlargement_not_larger",
  stranded: "overhype_enlargement_stranded",
  deadline: "overhype_enlargement_deadline",
  exhausted: "overhype_enlargement_exhausted",
} as const;
export type OverhypeEnlargementFailureCode = (typeof OVERHYPE_ENLARGEMENT_FAILURES)[keyof typeof OVERHYPE_ENLARGEMENT_FAILURES];

// ── Files ────────────────────────────────────────────────────────────────

/**
 * Every larger file named for the `overhypes` row in the enclosing query, by a row that has not failed (a
 * running row's file is the Overhype's until its publication or failure settles it). Select it beside the
 * slug and `file_path` wherever an Overhype's files are gathered; `overhypeFilePaths` requires it. Spelled with the table's name.
 */
export const overhypeEnlargedPathsSql = sql<string[]>`(SELECT coalesce(array_agg(x.path ORDER BY x.path), ARRAY[]::text[]) FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.state <> 'failed' AND x.path IS NOT NULL)`;

/** Every stored file of an Overhype: its own, where its row says and in every key form one with no recorded place can use, and its larger files (D5). */
export function overhypeFilePaths(row: { slug: string; filePath: string | null; enlargedPaths: readonly string[] | null }): string[] {
  return [...new Set([...(row.filePath ? [row.filePath] : []), ...overhypeObjectPaths(row.slug), ...(row.enlargedPaths ?? [])])];
}

/** The larger file the `overhypes` row in the enclosing query has published, or null. */
export const publishedLargerOverhypeSql = sql<string | null>`(SELECT x.path FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.state = 'done' ORDER BY x.finished_at DESC LIMIT 1)`;
/** The row of that file, for its cache identity. */
export const publishedLargerOverhypeIdSql = sql<number | null>`(SELECT x.id FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.state = 'done' ORDER BY x.finished_at DESC LIMIT 1)`.mapWith((v) => (v == null ? null : Number(v)));

// ── Which Overhypes are owed a larger file ───────────────────────────────────

/**
 * The (Overhype, done run) pairs owed a redraw, the one rule (D5, D6): a live Overhype, not restricted, not
 * quarantined, baked, with its watermark choice recorded (Q2: 1: never guessed), made by the run's member
 * from the run's still-live, unrestricted source; `scope` narrows it. `owed` also requires that no row is
 * queued, running or done for the pair, and that a failed one may be retried; without it the rule is the
 * one a redraw rechecks before it publishes. A row that failed because the Overhype or source left is neither
 * counted nor waited on: a restored Overhype or source is owed its file at once.
 */
function eligibleRedrawsSql(scope: SQL, owed: boolean | "manual"): SQL {
  const noLiveRow = sql`
      AND NOT EXISTS (SELECT 1 FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.enlargement_id = e.id AND x.state <> 'failed')`;
  // The free retries: a counted failure waits its delay, and stops after OVERHYPE_REDRAW_MAX_FAILURES. A member's
  // own "Try again" after they ran out (D8, `manual`) waits for no delay and counts no failures.
  const retryRule = sql`
      AND NOT EXISTS (SELECT 1 FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.enlargement_id = e.id AND x.state = 'failed'
                      AND x.failure_code <> ${OVERHYPE_ENLARGEMENT_FAILURES.gone}
                      AND x.updated_at > now() - ${`${OVERHYPE_REDRAW_RETRY_AFTER_MS / 1000} seconds`}::interval)
      AND (SELECT count(*) FROM overhype_enlargements x WHERE x.overhype_id = overhypes.id AND x.enlargement_id = e.id AND x.state = 'failed'
           AND x.failure_code <> ${OVERHYPE_ENLARGEMENT_FAILURES.gone}) < ${OVERHYPE_REDRAW_MAX_FAILURES}`;
  const notOwed = owed === "manual" ? noLiveRow : owed ? sql`${noLiveRow} ${retryRule}` : sql``;
  const overhypeOk = sql`overhypes.watermark IS NOT NULL AND overhypes.baked_at IS NOT NULL AND overhypes.status = 'live'
    AND ${liveContent(overhypesTable)} AND NOT ${rowRestricted("overhype")} ${notOwed} AND ${scope}`;
  // One branch per source kind, each an index lookup from the run to its Overhypes.
  return sql`(
    SELECT overhypes.id AS overhype_id, e.id AS enlargement_id
    FROM picture_enlargements e
    JOIN user_ai_images ON user_ai_images.id = e.image_id
    JOIN overhypes ON overhypes.image_source->>'aiImageId' = e.image_id::text AND overhypes.image_source->>'type' = 'ai_picture'
    WHERE e.state = 'done' AND e.source_kind = 'ai_image' AND overhypes.created_by_id = e.user_id
      AND ${liveContent(userAiImagesTable)} AND NOT ${rowRestricted("ai_image")} AND ${overhypeOk}
    UNION ALL
    SELECT overhypes.id, e.id
    FROM picture_enlargements e
    JOIN upload_image_metadata ON upload_image_metadata.object_path = e.photo_path
    JOIN overhypes ON overhypes.image_source->>'uploadKey' = e.photo_path AND overhypes.image_source->>'type' = 'upload'
    WHERE e.state = 'done' AND e.source_kind = 'photo' AND overhypes.created_by_id = e.user_id
      AND ${liveContent(uploadImageMetadataTable)} AND NOT ${rowRestricted("photo")} AND ${overhypeOk}
  )`;
}

export type RedrawScope = { overhypeId: number } | { runId: number } | { all: true };

const scopeSql = (scope: RedrawScope): SQL =>
  "overhypeId" in scope ? sql`overhypes.id = ${scope.overhypeId}` : "runId" in scope ? sql`e.id = ${scope.runId}` : sql`true`;

/**
 * Schedule a redraw, in `tx`, for every pair `scope` covers that is owed one: a queued row and its job
 * (D5). Called by a source run's publication, an Overhype's save, and the reconciliation pass; `manual` is the
 * owner's "Try again" once the free retries have run out (D8), which schedules one more, free. Returns the rows.
 */
export async function scheduleOverhypeRedraws(tx: Executor, scope: RedrawScope, limit = 200, manual = false): Promise<number[]> {
  const inserted = await tx.execute<{ id: number }>(sql`
    INSERT INTO overhype_enlargements (overhype_id, enlargement_id)
    SELECT o.overhype_id, o.enlargement_id FROM ${eligibleRedrawsSql(scopeSql(scope), manual ? "manual" : true)} AS o
    ORDER BY o.overhype_id LIMIT ${limit}
    ON CONFLICT DO NOTHING
    RETURNING id`);
  const ids = inserted.rows.map((r) => Number(r.id));
  for (const id of ids) {
    await enqueueJob({ queue: OVERHYPE_ENLARGEMENT_QUEUE, payload: { overhypeEnlargementId: id }, dedupeKey: overhypeEnlargementJobKey(id) }, tx);
  }
  return ids;
}

/** Whether the pair is still eligible, read in `executor` (D5: a redraw rechecks before it publishes). */
async function stillEligible(executor: Executor, overhypeId: number, runId: number): Promise<boolean> {
  const r = await executor.execute<{ ok: number }>(sql`SELECT 1 AS ok FROM ${eligibleRedrawsSql(sql`overhypes.id = ${overhypeId} AND e.id = ${runId}`, false)} AS o LIMIT 1`);
  return r.rows.length > 0;
}

/**
 * Where an Overhype's larger file from the done run `runId` stands, for its owner's page (D8): whether the pair
 * is eligible now, the latest row's state, and how many counted failures it has had (a "gone" failure is
 * not counted). Read by `overhypeMaxItView` only.
 */
export async function overhypeRedrawState(overhypeId: number, runId: number): Promise<{ eligible: boolean; latest: OverhypeEnlargement["state"] | null; failures: number }> {
  const x = overhypeEnlargementsTable;
  const [eligible, rows] = await Promise.all([
    stillEligible(db, overhypeId, runId),
    db.select({ state: x.state, failureCode: x.failureCode }).from(x)
      .where(and(eq(x.overhypeId, overhypeId), eq(x.enlargementId, runId))).orderBy(desc(x.id)),
  ]);
  return {
    eligible,
    latest: rows[0]?.state ?? null,
    failures: rows.filter((r) => r.state === "failed" && r.failureCode !== OVERHYPE_ENLARGEMENT_FAILURES.gone).length,
  };
}

// ── Ending a row ─────────────────────────────────────────────────────────

/** End a queued or running row as failed, in `tx`, and queue the file it named. Null when it had already ended. */
export async function failOverhypeEnlargementIn(tx: Executor, rowId: number, code: OverhypeEnlargementFailureCode, message: string): Promise<string[] | null> {
  const x = overhypeEnlargementsTable;
  const [ended] = await tx.update(x)
    .set({ state: "failed", failureCode: code, failureMessage: message.slice(0, 2000), finishedAt: sql`now()` as never, updatedAt: sql`now()` as never })
    .where(and(eq(x.id, rowId), inArray(x.state, ["queued", "running"])))
    .returning({ path: x.path });
  if (!ended) return null;
  return ended.path ? queueStoredFileDeletions(tx, [ended.path], "enlargement_unpublished") : [];
}

async function failOverhypeEnlargement(rowId: number, code: OverhypeEnlargementFailureCode, message: string): Promise<boolean> {
  const queued = await db.transaction((tx) => failOverhypeEnlargementIn(tx, rowId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return queued !== null;
}

async function endFailed(rowId: number, code: OverhypeEnlargementFailureCode, message: string): Promise<HandlerResult> {
  const queued = await fencedTransaction(db, (tx) => failOverhypeEnlargementIn(tx, rowId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return terminalFailure(code, message);
}

// ── The redraw ───────────────────────────────────────────────────────────

/** What the Overhype's bake drew (`overhypeSnapshot`): the words exactly as drawn, and how they were laid out. */
interface BakeRecord {
  id: number;
  /** The Overhype's own file's width, as its record measured it: a larger file must exceed it. */
  width: number | null;
  captionRuns: OverhypeCaption;
  textOptions: TextOptions | null;
  aspectRatio: OverhypeAspectRatio;
  framingTransform: FramingTransform | null;
  imageSource: { type: string };
}

/** The Overhype's bake record: the one stored at its own file's recorded path. Null for an Overhype baked before tracing. */
async function bakeRecordOf(filePath: string | null): Promise<BakeRecord | null> {
  if (!filePath) return null;
  const p = imageProvenanceTable;
  const [row] = await db.select({ id: p.id, width: p.width, snapshot: p.snapshot }).from(p)
    .where(and(eq(p.kind, "overhype_bake"), eq(p.objectPath, filePath)))
    .orderBy(desc(p.createdAt)).limit(1);
  const s = row?.snapshot as Record<string, unknown> | undefined;
  if (!row || !s?.["captionRuns"]) return null;
  return {
    id: row.id,
    width: row.width,
    captionRuns: s["captionRuns"] as OverhypeCaption,
    textOptions: (s["textOptions"] ?? null) as TextOptions | null,
    aspectRatio: ((s["aspectRatio"] as string | undefined) ?? "landscape") as OverhypeAspectRatio,
    framingTransform: (s["framingTransform"] ?? null) as FramingTransform | null,
    imageSource: (s["imageSource"] ?? { type: "upload" }) as { type: string },
  };
}

/**
 * Whether maxing a source of `source`'s size (as the renderer draws it) would give the Overhype stored at `filePath` a larger
 * file (Q1: 1, David 2026-12-18): the Overhype redrawn from the planned enlargement, by the renderer's own size
 * rule, against the Overhype's own width. A source far wider than the Overhype's frame can stay under the canvas after
 * the 36 MP ceiling limits its enlargement, and its Overhype would come out the same size; it is not offered.
 * Null when the Overhype's bake record is missing (the redraw then decides).
 */
export async function largerOverhypeWouldGrow(filePath: string | null, source: { width: number; height: number }): Promise<boolean | null> {
  const bake = await bakeRecordOf(filePath);
  if (!bake) return null;
  const before = bake.width ?? overhypeRenderSize(source, bake.aspectRatio, bake.framingTransform).width;
  const after = overhypeRenderSize(plannedEnlargement(source).output, bake.aspectRatio, bake.framingTransform, { maxPixels: ENLARGEMENT_MAX_PIXELS });
  return after.width > before;
}

const retry = (message: string): HandlerResult => ({ ok: false, error: message });

export const overhypeEnlargementHandler: JobHandler = {
  async run(payload: unknown): Promise<HandlerResult> {
    const rowId = (payload as { overhypeEnlargementId?: unknown })?.overhypeEnlargementId;
    if (typeof rowId !== "number") return { ok: false, error: "overhype_enlargement: payload missing overhypeEnlargementId", retryable: false, code: "bad_payload" };
    const x = overhypeEnlargementsTable;
    const [row] = await db.select().from(x).where(eq(x.id, rowId)).limit(1);
    if (!row) return { ok: true, result: { rowId, gone: true } };
    if (row.state === "done" || row.state === "failed") return { ok: true, result: { rowId, state: row.state } };
    await fencedTransaction(db, (tx) => tx.update(x).set({ state: "running", attempts: sql`${x.attempts} + 1` as never, updatedAt: sql`now()` as never })
      .where(and(eq(x.id, rowId), inArray(x.state, ["queued", "running"]))));
    return redraw(row);
  },
  // Retries ran out: the row ends failed and the pass schedules a free retry later (D5).
  async onAbandon(row: AsyncJobRow): Promise<void> {
    const rowId = (row.payload as { overhypeEnlargementId?: unknown } | null)?.overhypeEnlargementId;
    if (typeof rowId !== "number") return;
    await failOverhypeEnlargement(rowId, OVERHYPE_ENLARGEMENT_FAILURES.exhausted, "Preparing the larger Overhype kept failing, so it was stopped.");
  },
};

async function redraw(row: OverhypeEnlargement): Promise<HandlerResult> {
  const x = overhypeEnlargementsTable;
  const [overhype] = await db.select({ id: overhypesTable.id, slug: overhypesTable.permalinkSlug, filePath: overhypesTable.filePath, factId: overhypesTable.factId, watermark: overhypesTable.watermark, createdById: overhypesTable.createdById })
    .from(overhypesTable).where(eq(overhypesTable.id, row.overhypeId)).limit(1);
  const [run] = await db.select({
    id: pictureEnlargementsTable.id, enlargedPath: pictureEnlargementsTable.enlargedPath,
    intendedWidth: pictureEnlargementsTable.intendedWidth, intendedHeight: pictureEnlargementsTable.intendedHeight,
  })
    .from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.id, row.enlargementId)).limit(1);
  if (!overhype || !run?.enlargedPath || overhype.watermark == null || !(await stillEligible(db, row.overhypeId, row.enlargementId))) {
    return endFailed(row.id, OVERHYPE_ENLARGEMENT_FAILURES.gone, "The Overhype or the picture it was made from is no longer available.");
  }
  const bake = await bakeRecordOf(overhype.filePath);
  if (!bake) return endFailed(row.id, OVERHYPE_ENLARGEMENT_FAILURES.noRecord, "The Overhype's own record could not be found, so it cannot be redrawn.");

  // The source's enlarged original (D5): an AI Image run's larger unmarked original, or a photo run's one file.
  const source = await readStoredOrMissing(storage, run.enlargedPath);
  if (source === "missing") return endFailed(row.id, OVERHYPE_ENLARGEMENT_FAILURES.gone, "The larger picture this Overhype is made from is gone.");
  if (!source) return retry("the larger picture could not be read now");
  // The Overhype's own width, from its bake record; read from its file only for a record that did not measure it.
  let beforeWidth = bake.width;
  if (beforeWidth == null) {
    const existing = await readStoredOrMissing(storage, overhype.filePath!);
    if (existing === "missing") return endFailed(row.id, OVERHYPE_ENLARGEMENT_FAILURES.gone, "The Overhype's own file is gone.");
    if (!existing) return retry("the Overhype's own file could not be read now");
    beforeWidth = (await sharp(existing.bytes).metadata()).width ?? null;
  }

  // The file is named on the row before it is stored (D5): a worker stopped after storing it leaves a file
  // the row's failure or the pass queues for deletion. Every attempt names a file of its own (the time it
  // began, as a "Max it" run's files are named), so a retry never reuses a name an earlier attempt stored or
  // queued for deletion, and the earlier attempt's name is queued now.
  const subPath = overhypeEnlargedKey(overhype.slug, row.id, Date.now());
  const path = `/objects/${subPath}`;
  const named = await fencedTransaction(db, async (tx) => {
    const [prior] = await tx.select({ path: x.path }).from(x).where(eq(x.id, row.id)).for("update");
    const [r] = await tx.update(x).set({ path, updatedAt: sql`now()` as never }).where(and(eq(x.id, row.id), eq(x.state, "running"))).returning({ id: x.id });
    if (!r) return null;
    return prior?.path && prior.path !== path ? queueStoredFileDeletions(tx, [prior.path], "enlargement_unpublished") : [];
  });
  if (named === null) return terminalFailure(OVERHYPE_ENLARGEMENT_FAILURES.gone, "This redraw ended before its file was saved.");
  if (named.length) await cleanUpQueuedFiles(named);

  // Drawn with what the Overhype's bake drew (D5, D6): the frozen caption runs, layout and framing, and the
  // recorded watermark choice; never today's fact text or name. Finished like every Overhype (D7): its own record
  // and sha256, a new invisible watermark id and the stamp, chained to the enlarged source's record.
  let bytes: Buffer;
  try {
    const finished = await finishOverhype(
      {
        kind: "overhype_bake",
        actor: SYSTEM_ACTOR,
        factId: overhype.factId,
        overhypeSlug: overhype.slug,
        objectPath: path,
        backgroundObjectPath: run.enlargedPath,
        snapshot: {
          caption: captionPlainText(bake.captionRuns),
          captionRuns: bake.captionRuns,
          textOptions: bake.textOptions,
          imageSource: bake.imageSource,
          aspectRatio: bake.aspectRatio,
          framingTransform: bake.framingTransform,
          watermark: overhype.watermark,
          overhypeCreatorId: overhype.createdById,
          enlargement: { rowId: row.id, runId: run.id, bakeRecordId: bake.id },
        },
      },
      (watermarkId) => generateOverhypeBuffer(
        { type: "image", imageData: source.bytes },
        captionPlainText(bake.captionRuns),
        bake.textOptions ?? undefined,
        bake.aspectRatio,
        bake.framingTransform ?? undefined,
        bake.captionRuns,
        watermarkId,
        { watermark: overhype.watermark !== false, madeWithAi: isAiDrawnSource(bake.imageSource) },
        // Placed at the planned size, the source's own ratio: SeedVR2 stretches the picture to sides it
        // rounds up (`returnedSize`), and drawn at that ratio the Overhype's framing would move (Issue #2073).
        { maxPixels: ENLARGEMENT_MAX_PIXELS, ...(run.intendedWidth && run.intendedHeight ? { pictureSize: { width: run.intendedWidth, height: run.intendedHeight } } : {}) },
      ),
    );
    bytes = finished.bytes;
  } catch (err) {
    return retry(`the larger Overhype could not be drawn (${err instanceof Error ? err.message : String(err)})`);
  }
  const { width, height } = await sharp(bytes).metadata();
  if (!width || !height || !beforeWidth || width <= beforeWidth) {
    return endFailed(row.id, OVERHYPE_ENLARGEMENT_FAILURES.notLarger, `The redraw came out ${width} px wide, no wider than the Overhype's ${beforeWidth} px.`);
  }

  const discard = async () => {
    const queued = await db.transaction((tx) => queueStoredFileDeletions(tx, [path], "enlargement_unpublished"));
    await cleanUpQueuedFiles(queued);
  };
  try {
    await storage.uploadObjectBuffer({ subPath, buffer: bytes, contentType: "image/jpeg" });
  } catch (err) {
    await discard();
    return retry(`the larger Overhype could not be saved (${err instanceof Error ? err.message : String(err)})`);
  }

  // Publication (D5): only while this worker owns its job, and the Overhype and its source are still eligible.
  // The Overhype's row is locked, so a delete, a purge or a restriction waits for this or finds it done.
  // It holds the preservation boundary first, as every path that changes what a report would claim does (D7):
  // a report's intake reads the Overhype either before this publishes or after, never between.
  let published: { done: true } | { queued: string[] | null };
  try {
    published = await fencedTransaction(db, async (tx) => {
    await holdBoundaryShared(tx);
    await tx.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.id, row.overhypeId)).for("update");
    if (!(await stillEligible(tx, row.overhypeId, row.enlargementId))) {
      return { queued: await failOverhypeEnlargementIn(tx, row.id, OVERHYPE_ENLARGEMENT_FAILURES.gone, "The Overhype or its picture was removed while its larger version was being prepared.") };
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
  return terminalFailure(OVERHYPE_ENLARGEMENT_FAILURES.gone, "The Overhype or its picture was removed while its larger version was being prepared.");
}

export function registerOverhypeEnlargementHandler(): void {
  // Reading a large picture, drawing up to 36 MP and storing it: ten minutes covers it with room to spare. A
  // redraw calls no vendor and names its file before storing it, so a stopped holder's row is simply run again,
  // at once: the rerun queues the file it named for deletion and names a new one (`overhypeEnlargedKey`).
  registerJobHandler(OVERHYPE_ENLARGEMENT_QUEUE, overhypeEnlargementHandler, { lane: "render", executionLimitMs: 10 * 60_000, recoveryProtocol: 1, fastReclaim: true });
}

// ── The pass ─────────────────────────────────────────────────────────────

export interface OverhypeEnlargementPassResult { stranded: number; deadline: number; scheduled: number }

/**
 * Settle every row that will never finish (no live job for OVERHYPE_ENLARGEMENT_STRANDED_AFTER_MS, or past
 * OVERHYPE_ENLARGEMENT_DEADLINE_MS), then schedule what source completion and Overhype save missed: two commits
 * racing, an Overhype restored from Recently deleted, a lifted restriction, a failed redraw due its free retry.
 * Bounded by `limit` a pass; run every minute beside the "Max it" settlement.
 */
export async function runOverhypeEnlargementPass(now = Date.now(), limit = 50): Promise<OverhypeEnlargementPassResult> {
  const result: OverhypeEnlargementPassResult = { stranded: 0, deadline: 0, scheduled: 0 };
  const x = overhypeEnlargementsTable;
  const open = await db.select({ id: x.id, createdAt: x.createdAt }).from(x)
    .where(and(inArray(x.state, ["queued", "running"]), lt(x.updatedAt, new Date(now - OVERHYPE_ENLARGEMENT_STRANDED_AFTER_MS))))
    .limit(200);
  if (open.length) {
    const live = new Set((await db.select({ key: asyncJobsTable.dedupeKey }).from(asyncJobsTable)
      .where(and(
        eq(asyncJobsTable.queue, OVERHYPE_ENLARGEMENT_QUEUE),
        inArray(asyncJobsTable.dedupeKey, open.map((r) => overhypeEnlargementJobKey(r.id))),
        inArray(asyncJobsTable.status, ["pending", "processing", "recovering"]),
      ))).map((j) => j.key));
    for (const r of open) {
      const pastDeadline = r.createdAt.getTime() < now - OVERHYPE_ENLARGEMENT_DEADLINE_MS;
      if (!pastDeadline && live.has(overhypeEnlargementJobKey(r.id))) continue;
      const ended = pastDeadline
        ? await failOverhypeEnlargement(r.id, OVERHYPE_ENLARGEMENT_FAILURES.deadline, "Preparing the larger Overhype took too long, so it was stopped.")
        : await failOverhypeEnlargement(r.id, OVERHYPE_ENLARGEMENT_FAILURES.stranded, "Preparing the larger Overhype stopped before it finished.");
      if (ended) result[pastDeadline ? "deadline" : "stranded"]++;
    }
  }
  result.scheduled = (await db.transaction((tx) => scheduleOverhypeRedraws(tx, { all: true }, limit))).length;
  if (result.stranded + result.deadline + result.scheduled > 0) logger.info(result, "[overhype-enlargements] pass");
  return result;
}
