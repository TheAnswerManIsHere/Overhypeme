/**
 * @purpose A maxed Overhype's two representations (Phase 17 plan 3, M7): the screen-size marked copy every inline display serves, and the larger marked copy its done run published, which only the full-screen view and a download serve. Both derive from the one done run, as does the "Maxed" indication, so they never disagree. The larger file's validator names the run, so a picture cached before it was maxed is served maxed after. A maxed photo's one larger private copy (PLAN_PHASE17_MEME_MAXIT.md D4) is gathered and owned here too, so every place that handles a photo's files finds it.
 * @subsystem studio
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { pictureEnlargementsTable } from "@workspace/db/schema";
import type { Executor } from "../visualConceptOwner";

/**
 * The larger marked copy the `user_ai_images` row in the enclosing query was maxed to, or null: the one
 * done run's file. Spelled with the table's own name, like `enlargedPathsSql`.
 */
export const publishedEnlargementSql = sql<string | null>`(SELECT e.enlarged_marked_path FROM picture_enlargements e WHERE e.image_id = user_ai_images.id AND e.state = 'done' LIMIT 1)`;

/** Whether the row in the enclosing query is maxed: what every list's "Maxed" indication reads. */
export const maxedSql = sql<boolean>`EXISTS (SELECT 1 FROM picture_enlargements e WHERE e.image_id = user_ai_images.id AND e.state = 'done')`.mapWith(Boolean);

export interface PublishedEnlargement {
  runId: number;
  /** The larger marked copy: what the full-screen view and a download serve. */
  markedPath: string;
  width: number | null;
  height: number | null;
  finishedAt: Date | null;
}

/** The picture's published enlargement, if it was maxed. */
export async function publishedEnlargementOf(imageId: number, executor: Executor = db): Promise<PublishedEnlargement | null> {
  const t = pictureEnlargementsTable;
  const [r] = await executor.select({ runId: t.id, markedPath: t.enlargedMarkedPath, width: t.outputWidth, height: t.outputHeight, finishedAt: t.finishedAt })
    .from(t).where(and(eq(t.imageId, imageId), eq(t.state, "done"))).limit(1);
  return r?.markedPath ? { runId: r.runId, markedPath: r.markedPath, width: r.width, height: r.height, finishedAt: r.finishedAt } : null;
}

/**
 * The pictures (`user_ai_images.id`) whose larger files include any of `paths` (a SQL list of path
 * values): the one statement of "this file is a maxed picture's" for every path-to-owner lookup (M6).
 * A failed run's files are not a picture's: they were queued for deletion when it failed. Only a run that names
 * its picture answers: a photo run (PLAN_PHASE17_MEME_MAXIT.md D4) or a run whose picture was purged owns no
 * Overhype, and a NULL here would count as another owner of the file (child-safety disposal).
 */
export const enlargedFileOwnersSql = (paths: SQL): SQL =>
  sql`(SELECT e.image_id FROM picture_enlargements e WHERE e.state <> 'failed' AND e.image_id IS NOT NULL AND (e.enlarged_path IN (${paths}) OR e.enlarged_marked_path IN (${paths})))`;

/** The full representation's address: the full-screen view and a download fetch it. */
export const overhypeFullImageUrl = (slug: string) => `/api/overhypes/${slug}/full`;

/**
 * The larger photo "Max it" made from the `upload_image_metadata` row in the enclosing query
 * (PLAN_PHASE17_MEME_MAXIT.md D4): every path a photo run that has not failed names, published or not,
 * as `enlargedPathsSql` does for an Overhype. Select it beside the photo's path wherever a photo's files
 * are gathered; `uploadObjectPaths` requires it. Spelled with the table's own name.
 */
export const photoEnlargedPathsSql = sql<string[]>`(SELECT coalesce(array_agg(e.enlarged_path ORDER BY e.enlarged_path), ARRAY[]::text[]) FROM picture_enlargements e WHERE e.photo_path = upload_image_metadata.object_path AND e.state <> 'failed' AND e.enlarged_path IS NOT NULL)`;

/** Every stored file of an uploaded photo: the photo itself and the larger copy "Max it" made of it (D4). */
export function uploadObjectPaths(row: { objectPath: string; enlargedPaths: readonly string[] | null }): string[] {
  return [row.objectPath, ...(row.enlargedPaths ?? [])];
}

/**
 * The photos (`upload_image_metadata.object_path`) whose larger copy is any of `paths` (a SQL list of path
 * values): the photo counterpart of `enlargedFileOwnersSql`, for every path-to-owner lookup (D4, D7).
 */
export const enlargedPhotoOwnersSql = (paths: SQL): SQL =>
  sql`(SELECT e.photo_path FROM picture_enlargements e WHERE e.enlarged_path IN (${paths}) AND e.state <> 'failed' AND e.photo_path IS NOT NULL)`;
