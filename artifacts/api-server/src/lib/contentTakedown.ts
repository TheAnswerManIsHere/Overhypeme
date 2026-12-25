/**
 * @purpose An admin's takedown of a member's Overhype, AI Image or photo (image-surface audit R9, Issue #875; AI Images: plan PLAN_PHASE7_OVERHYPES.md §2): the content leaves every surface at once, its owner cannot restore it, and the content purger removes it from storage on its next hourly run. Quarantined content (a moderation-scan match, held as evidence) is never taken down here: it is already off every surface and must not be purged. Each takedown is recorded as an admin action. Taking down a member's profile photo also ends Google's automatic picture for them (plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md, Q16).
 * @subsystem studio
 */
import { returnRemovedPictureCredit } from "./credits/pictures";
import { withItemStatus } from "./itemStatus";
import { resolveTarget } from "./reports/targets";
import { releaseVendorCopiesForUploads } from "./vendorCleanup";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { db } from "@workspace/db";
import { adminActionsTable, overhypesTable, uploadImageMetadataTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { AdminAction } from "@workspace/api-zod";

import { liveContent, restorable } from "./contentVisibility";
import { lockPictureOwner } from "./profilePhoto";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type TakedownKind = "overhype" | "photo" | "ai_image";

export type TakedownResult =
  | { status: "ok"; ownerId: string | null; factId: number | null; wasProfile: boolean }
  | { status: "not_found" };

/**
 * Live, or deleted and still restorable: what an admin can take down. A row
 * already past its window is the purger's, a pre-window tombstone
 * (`purge_after` null) is not touched, and content of an account being
 * deleted is already on its way out with the account.
 */
function takeable(table: typeof overhypesTable | typeof uploadImageMetadataTable | typeof userAiImagesTable, now: Date) {
  return or(liveContent(table), restorable(table, now));
}

export async function takeDownContent(
  item: { kind: TakedownKind; key: string },
  adminId: string,
  reason: string,
  now = new Date(),
): Promise<TakedownResult> {
  const ended = { deletedAt: sql`coalesce(deleted_at, ${now.toISOString()}::timestamptz)`, purgeAfter: now };

  return db.transaction(async (tx): Promise<TakedownResult> => {
    // An Overhype's or an AI Image's status record says it was removed (Phase 17, increment 2), when it was public.
    const target = item.kind === "photo" ? null : await resolveTarget(item.kind, item.key, tx);
    const statusKey = target?.exists ? target.key : null;
    const result = statusKey === null
      ? await takeDown(tx)
      : await withItemStatus(tx, item.kind as "overhype" | "ai_image", statusKey, () => takeDown(tx), { deletedBy: "takedown", changed: (r) => r.status === "ok" });
    if (result.status === "ok") {
      // The record commits with the takedown. A photo belongs to no fact, so its
      // row names neither a fact nor a review; the detail says what it was.
      await tx.insert(adminActionsTable).values({
        factId: result.factId,
        // The member it was taken from, so it appears in their History
        // (PLAN_ADMIN_USERS_SUPPORT.md, increment 3).
        subjectMemberId: result.ownerId,
        actorId: adminId,
        action: "content_takedown" satisfies AdminAction,
        detail: { kind: item.kind, key: item.key, ownerId: result.ownerId, reason, wasProfile: result.wasProfile },
      });
    }
    return result;
  });

  async function takeDown(tx: Tx): Promise<TakedownResult> {
    if (item.kind === "overhype") {
      const m = overhypesTable;
      const [row] = await tx
        .update(m)
        .set(ended)
        .where(and(eq(m.permalinkSlug, item.key), ne(m.status, "quarantined"), takeable(m, now)))
        .returning({ ownerId: m.createdById, factId: m.factId });
      return row ? { status: "ok", ownerId: row.ownerId, factId: row.factId, wasProfile: false } : { status: "not_found" };
    }

    if (item.kind === "ai_image") {
      // An AI Image (key: its slug; plan PLAN_PHASE7_OVERHYPES.md §2): it
      // leaves its page, its image and its owner's lists at once, past its
      // restore window, so the purger removes it.
      const a = userAiImagesTable;
      const [row] = await tx
        .update(a)
        .set(ended)
        .where(and(eq(a.permalinkSlug, item.key), eq(a.imageType, MEMBER_PICTURE_IMAGE_TYPE), takeable(a, now)))
        .returning({ attemptId: a.attemptId, ownerId: a.userId, factId: a.factId });
      // The picture itself is removed: its credit returns, once, with the takedown (Phase 17 plan 1, Amendment 1, C).
      if (row?.attemptId != null) await returnRemovedPictureCredit(row.attemptId, tx);
      return row ? { status: "ok", ownerId: row.ownerId, factId: row.factId, wasProfile: false } : { status: "not_found" };
    }

    const t = uploadImageMetadataTable;
    // A photo may be someone's picture, so the takedown takes the picture-write
    // lock order every picture writer uses (profilePhoto.ts): the owner's
    // content lock, then their account row, then the upload rows. A selection
    // racing this takedown then sees the photo gone and is refused.
    const [target] = await tx
      .select({ ownerId: t.userId })
      .from(t)
      .where(and(eq(t.objectPath, item.key), isNull(t.arachnidMatchType), takeable(t, now)))
      .limit(1);
    if (!target) return { status: "not_found" };
    if (target.ownerId) await lockPictureOwner(tx, target.ownerId);
    const [row] = await tx
      .update(t)
      .set({ ...ended, isProfile: false })
      .where(and(eq(t.objectPath, item.key), isNull(t.arachnidMatchType), takeable(t, now)))
      .returning({ ownerId: t.userId, factId: t.factId });
    if (!row) return { status: "not_found" };
    // Any copy of it still at the image engine is due for deletion now
    // (Issue #1365, item 1; lib/vendorCleanup.ts).
    await releaseVendorCopiesForUploads(tx, [item.key]);
    // Its derivatives go with it.
    await tx
      .update(t)
      .set(ended)
      .where(and(eq(t.sourceObjectPath, item.key), isNull(t.arachnidMatchType), takeable(t, now)));
    // The photo on show as the member's face: the account shows no picture
    // until they choose another, and Google's picture is never copied in again
    // (Q16: the takedown is final).
    const cleared = row.ownerId
      ? await tx
        .update(usersTable)
        .set({ profileImageUrl: null, noAutoPicture: true })
        .where(and(eq(usersTable.id, row.ownerId), sql`${usersTable.profileImageUrl} LIKE ${"%" + item.key}`))
        .returning({ id: usersTable.id })
      : [];
    return { status: "ok", ownerId: row.ownerId, factId: row.factId, wasProfile: cleared.length > 0 };
  }
}
