/**
 * @purpose The read-authorization gates for storage objects: contentRowOfObject names the content row whose bytes a path is, for byteAccess (plan S17), userCanReadObject layers the legacy upload-owner fallback and ACL heal over the object ACL, and userOwnsAiReferenceImage gates AI reference images by their live user_ai_images row.
 * @subsystem security
 */
import type { Request } from "express";
import type { File } from "@google-cloud/storage";
import { db } from "@workspace/db";
import { overhypesTable, uploadImageMetadataTable, userAiImagesTable } from "@workspace/db/schema";
import { sql, and, eq } from "drizzle-orm";
import type { ObjectStorageService } from "./objectStorage";
import { ObjectPermission } from "./objectAcl";
import { aiImageIsOwnersOwn, liveContent, purgeDue } from "./contentVisibility";
import { rowNotRestricted, rowRestricted } from "./reports/restrictions";
import { overhypeItem, type ItemState } from "./overhypeVisibility";
import { overhypeSlugOfObjectPath } from "./storageKeys";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { enlargedFileOwnersSql, enlargedPhotoOwnersSql, publishedEnlargementSql } from "./enlargements/files";

/**
 * The content row whose bytes `objectPath` is, as the live rule sees it:
 * an Overhype as the privacy rule reads it, or another content row's `{ isLive,
 * ownerId }`, or null when no Overhype, upload or generated image names it. One statement on the object-serving path. A file several generated-image
 * rows name (a mirror per request) is live while any of them is, and a fact
 * gallery's background always is.
 */
export type ContentRowOfObject =
  | { kind: "overhype"; item: ItemState }
  | { kind: "other"; isLive: boolean; ownerId: string | null; restricted: boolean };

export async function contentRowOfObject(objectPath: string): Promise<ContentRowOfObject | null> {
  // An Overhype's own file, or the larger one "Max it" drew of it (D5, `overhypeSlugOfObjectPath`): the Overhype's.
  const overhypeSlug = overhypeSlugOfObjectPath(objectPath);
  if (overhypeSlug) {
    const [m] = await db
      .select({ isLive: liveContent(overhypesTable), createdById: overhypesTable.createdById, isPublic: overhypesTable.isPublic, status: overhypesTable.status, restricted: rowRestricted("overhype") })
      .from(overhypesTable)
      .where(eq(overhypesTable.permalinkSlug, overhypeSlug))
      .limit(1);
    return m ? { kind: "overhype", item: overhypeItem(m) } : null;
  }
  // Restricted (launch Phase 9, increment 2): a reported photo, or an
  // AI Image whose picture or marked copy this is. Refused to everyone.
  const result = await db.execute<{ is_live: boolean; owner_id: string | null; restricted: boolean }>(sql`
        SELECT ${liveContent(uploadImageMetadataTable)} AS is_live, ${uploadImageMetadataTable.userId} AS owner_id,
               ${rowRestricted("photo")} AS restricted
        FROM ${uploadImageMetadataTable} WHERE ${uploadImageMetadataTable.objectPath} = ${objectPath}
        UNION ALL
        -- The larger copy "Max it" made of a photo (D4): the photo's own, live and restricted with it. Its own
        -- branch, so each is an index lookup (the photo's key; the run's enlarged path).
        SELECT ${liveContent(uploadImageMetadataTable)}, ${uploadImageMetadataTable.userId}, ${rowRestricted("photo")}
        FROM ${uploadImageMetadataTable} WHERE ${uploadImageMetadataTable.objectPath} IN ${enlargedPhotoOwnersSql(sql`${objectPath}`)}
        UNION ALL
        -- A fact gallery's background is everyone's: live whatever happens to
        -- the account it was filed under (PR #815's build report).
        SELECT bool_or(${liveContent(userAiImagesTable)} OR NOT ${aiImageIsOwnersOwn(userAiImagesTable)}), min(${userAiImagesTable.userId}),
               bool_or(${rowRestricted("ai_image")})
        FROM ${userAiImagesTable} WHERE ${userAiImagesTable.storagePath} = ${objectPath} OR ${userAiImagesTable.markedPath} = ${objectPath}
           -- A larger file "Max it" made (Phase 17 plan 3, M6): the picture's own, live and restricted with it.
           OR ${userAiImagesTable.id} IN ${enlargedFileOwnersSql(sql`${objectPath}`)}
        HAVING count(*) > 0
        LIMIT 1
      `).then((r) => r.rows.map((x) => ({ kind: "other" as const, isLive: Boolean(x.is_live), ownerId: x.owner_id, restricted: Boolean(x.restricted) })));
  return result[0] ?? null;
}

/**
 * Canonical READ-authorization for a private storage object — the single
 * source of truth for "may this request read this object?".
 *
 * Shared by the object-serving route (`GET /storage/objects`) and any other
 * path that streams or re-hosts private object bytes. In particular the video
 * generator re-uploads a caller-supplied object to fal's public CDN; without
 * this gate a caller could pass another user's `storagePath` and have the
 * server fetch + expose their private image (IDOR).
 *
 * Decision:
 *   1. The object's own ACL (`canAccessObjectEntity`) — public or owner/allowed.
 *   2. Legacy fallback for uploads recorded before ACLs were written: if the
 *      authenticated user owns the `upload_image_metadata` row for this
 *      `/objects/uploads/...` path, grant access and retroactively heal the ACL
 *      so future reads hit the fast path.
 *
 * @param objectPath the canonical `/objects/{subPath}` path (already normalized
 *                    via `normalizeObjectEntityPath`).
 */
export async function userCanReadObject(
  svc: ObjectStorageService,
  objectFile: File,
  objectPath: string,
  req: Request,
): Promise<boolean> {
  const canAccess = await svc.canAccessObjectEntity({
    userId: req.user?.id,
    objectFile,
    requestedPermission: ObjectPermission.READ,
  });
  if (canAccess) return true;

  const userId = req.user?.id;
  if (userId && objectPath.startsWith("/objects/uploads/")) {
    const ownerCheck = await db.execute<{ count: string }>(sql`
      SELECT COUNT(*)::text AS count
      FROM upload_image_metadata
      WHERE object_path = ${objectPath}
        AND user_id = ${userId}
    `);
    const owned = parseInt(ownerCheck.rows[0]?.count ?? "0", 10) > 0;
    if (owned) {
      // Heal the missing ACL so subsequent reads skip this fallback.
      svc
        .trySetObjectEntityAclPolicy(objectPath, { owner: userId, visibility: "private" })
        .catch(() => { /* non-critical */ });
      return true;
    }
  }

  return false;
}

/**
 * Ownership check for a user's own AI picture, keyed on the `user_ai_images`
 * table: the authorization the `GET /overhypes/ai-user/image` serving route
 * enforces.
 *
 * This is a SEPARATE decision from `userCanReadObject`: these images may carry
 * a public object ACL, so `canAccessObjectEntity` could grant everyone read.
 * The real gate is a `user_ai_images` row of the caller's own (deleted ones
 * included, so Recently deleted can show what they would restore): a member's
 * AI Image (launch Phase 7, increment 2), never an older AI picture kept for an Overhype, and never
 * a picture a fact's shared gallery serves (`aiImageIsOwnersOwn`), which is no
 * one member's to be served as theirs.
 */
/**
 * The file anyone is served for an AI picture (plan PLAN_OVERHYPE_WHO_2.md):
 * an AI Image's marked copy, so the untouched original never reaches a
 * browser; the stored path itself for a picture with no marked copy (older
 * ones). Every serving route reads it through here.
 */
/**
 * The larger files "Max it" made for the `user_ai_images` row in the enclosing query (Phase 17 plan 3, M6):
 * every path a run that has not failed names, published or not (a running run's files are the picture's
 * until its publication or its failure settles them). Select it beside `storagePath` and `markedPath`
 * wherever a picture's files are gathered; `aiImageObjectPaths` requires it. Spelled with the table's own
 * name, so it binds to `user_ai_images` in a single-table select too.
 */
export const enlargedPathsSql = sql<string[]>`(SELECT coalesce(array_agg(p.path ORDER BY p.path), ARRAY[]::text[]) FROM picture_enlargements e CROSS JOIN LATERAL unnest(ARRAY[e.enlarged_path, e.enlarged_marked_path]) AS p(path) WHERE e.image_id = user_ai_images.id AND e.state <> 'failed' AND p.path IS NOT NULL)`;

/**
 * Every file a user_ai_images row owns: its picture, for an AI Image its marked copy, and the larger
 * files "Max it" made for it (`enlargedPathsSql`). Deleting the row deletes all of them. The larger
 * files are required, so no place that gathers a picture's files can leave them out unnoticed.
 */
export function aiImageObjectPaths(row: { storagePath: string; markedPath: string | null; enlargedPaths: readonly string[] | null }): string[] {
  return [row.storagePath, ...(row.markedPath ? [row.markedPath] : []), ...(row.enlargedPaths ?? [])];
}

export function servedPathOf(row: { storagePath: string; markedPath: string | null }): string {
  return row.markedPath ?? row.storagePath;
}

export async function userOwnsAiReferenceImage(userId: string, storagePath: string): Promise<boolean> {
  return (await ownedAiImageServedPath(userId, storagePath)) !== null;
}

/**
 * The file to serve the owner for one of their own AI pictures (`servedPathOf`), or null when it is not theirs: one
 * query for both. `full` asks for the larger marked copy "Max it" published, where there is one (Phase 17 plan 3, M7).
 */
export async function ownedAiImageServedPath(userId: string, storagePath: string, { full = false }: { full?: boolean } = {}): Promise<string | null> {
  const rows = await db
    .select({ storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath, enlarged: publishedEnlargementSql })
    .from(userAiImagesTable)
    .where(
      and(
        eq(userAiImagesTable.userId, userId),
        eq(userAiImagesTable.storagePath, storagePath),
        eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
        aiImageIsOwnersOwn(userAiImagesTable),
        // Restricted by a report: refused to its owner too (Q8: 1).
        rowNotRestricted("ai_image"),
        // Past its restore window (an admin's takedown ends it at once): its owner's access ends then, not at
        // the hourly purge (Phase 17 plan 1, Amendment 1, A). A restorable delete keeps its preview.
        sql`NOT (${purgeDue(userAiImagesTable)})`,
      ),
    )
    .limit(1);
  if (!rows[0]) return null;
  return (full ? rows[0].enlarged : null) ?? servedPathOf(rows[0]);
}
