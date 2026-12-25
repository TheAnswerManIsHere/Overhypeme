/**
 * @purpose The one writer of `user_ai_images.used_in_overhype_at` (docs/plans/PLAN_ONE_BUILDER.md, PI-10): an AI Image is marked in the transaction that saves an Overhype from it, and once marked stays so, since a purged Overhype leaves nothing to work it out from. `aiImageListable` (lib/creators.ts) reads it.
 * @subsystem studio
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { userAiImagesTable } from "@workspace/db/schema";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./settlement";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Marks this member's picture as made into an Overhype, the first time only. */
export async function markUsedInOverhype(tx: Tx, aiImageId: number, userId: string): Promise<void> {
  const i = userAiImagesTable;
  await tx.update(i).set({ usedInOverhypeAt: sql`now()` }).where(and(eq(i.id, aiImageId), eq(i.userId, userId), isNull(i.usedInOverhypeAt)));
}

/**
 * Marks every picture a stored Overhype names and no save marked: one saved by
 * the previous release while a publish overlaps. Migration 0250's own rule,
 * and as safe to repeat. The content purger runs it before it erases anything.
 */
export async function reconcileUsedInOverhype(): Promise<number> {
  const set = await db.execute(sql`
    UPDATE user_ai_images i SET used_in_overhype_at = m.first_at
      FROM (SELECT image_source->>'aiImageId' AS image_id, min(created_at) AS first_at
              FROM overhypes WHERE image_source->>'type' = 'ai_picture' GROUP BY 1) m
     WHERE m.image_id = i.id::text AND i.image_type = ${MEMBER_PICTURE_IMAGE_TYPE} AND i.used_in_overhype_at IS NULL`);
  return set.rowCount ?? 0;
}
