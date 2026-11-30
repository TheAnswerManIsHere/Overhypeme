/**
 * @purpose The one answer to "may this account build an image from this upload" (and, for a new use, whether the member confirmed it, launch Phase 14, increment 5) (and, for an AI picture, "from this picture of theirs"): the upload's metadata row must exist, be live, and belong to the account. Used wherever the server reads a user-named upload into an image it makes, the render routes and saving a meme, so no route can pull bytes the caller does not own.
 * @subsystem meme-studio
 */
import { db } from "@workspace/db";
import { legalAcceptancesTable, uploadImageMetadataTable, userAiImagesTable } from "@workspace/db/schema";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { liveContent } from "./contentVisibility";

/**
 * True when `uploadKey` (the `/objects/<subPath>` form) has a metadata row
 * owned by `userId` and live. Rows with no `user_id` (system-generated) never
 * match: they are not a user's to reference. A photo its owner deleted is not
 * theirs to build with until they restore it (plan S2). A friend's photo
 * (purpose 'friend') is never one of these: it is used only by the Someone Else
 * check and command (`friendPhoto.ts`), never as a member's own photo, a raw
 * meme background or anything else (plan PLAN_OVERHYPE_WHO.md, C5).
 */
export async function userOwnsUpload(uploadKey: string, userId: string | null): Promise<boolean> {
  if (!userId) return false;
  const [row] = await db
    .select({ userId: uploadImageMetadataTable.userId })
    .from(uploadImageMetadataTable)
    .where(and(eq(uploadImageMetadataTable.objectPath, uploadKey), liveContent(uploadImageMetadataTable), isNull(uploadImageMetadataTable.purpose)))
    .limit(1);
  return !!row && row.userId === userId;
}

/**
 * May `userId` put `uploadKey` to a new use — a preview or download render, a
 * saved meme, an Overhype, a subject check (launch Phase 14, increment 5)? It
 * must be one of their own live photos, as `userOwnsUpload` says, and carry
 * their photo confirmation. One query, so no new-use caller can check the one
 * without the other. `unconfirmed` is a photo stored before confirmations
 * existed: the caller answers 428 and the page asks.
 */
export async function ownUploadForUse(uploadKey: string, userId: string | null): Promise<"ok" | "not_owned" | "unconfirmed"> {
  if (!userId) return "not_owned";
  const t = uploadImageMetadataTable;
  const la = legalAcceptancesTable;
  const [row] = await db
    .select({
      confirmed: sql<boolean>`EXISTS (SELECT 1 FROM ${la} WHERE ${la.userId} = ${userId} AND ${la.uploadPath} = ${t.objectPath} AND ${la.document} = 'photo_self')`,
    })
    .from(t)
    .where(and(eq(t.objectPath, uploadKey), eq(t.userId, userId), liveContent(t), isNull(t.purpose)))
    .limit(1);
  if (!row) return "not_owned";
  return row.confirmed ? "ok" : "unconfirmed";
}

/**
 * The object path of `aiImageId` when it is one of `userId`'s own live AI
 * pictures of this fact (launch Phase 7, increment 2): a `user_ai_images` row a
 * member's picture delivered (`attempt_id` set), owned by the caller, not
 * deleted, drawn for `factId`. Null otherwise: an example, another member's
 * picture, or a picture a fact's shared gallery serves never satisfies it.
 */
export async function ownedAiPicturePath(aiImageId: number, userId: string | null, factId: number): Promise<string | null> {
  if (!userId) return null;
  const [row] = await db
    .select({ storagePath: userAiImagesTable.storagePath })
    .from(userAiImagesTable)
    .where(and(
      eq(userAiImagesTable.id, aiImageId),
      eq(userAiImagesTable.userId, userId),
      eq(userAiImagesTable.factId, factId),
      isNotNull(userAiImagesTable.attemptId),
      liveContent(userAiImagesTable),
    ))
    .limit(1);
  return row?.storagePath ?? null;
}

/** A saved meme's AI picture path, read for its stored recipe: the ownership check ran when the meme was saved. */
export async function aiPictureObjectPath(aiImageId: number): Promise<string | null> {
  const [row] = await db.select({ storagePath: userAiImagesTable.storagePath })
    .from(userAiImagesTable).where(eq(userAiImagesTable.id, aiImageId)).limit(1);
  return row?.storagePath ?? null;
}
