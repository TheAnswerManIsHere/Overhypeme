/**
 * @purpose Which of a member's stored photos a picker offers (walk item W13, Issue #1566; plan docs/plans/PLAN_WALK_PAGE_CHANGES.md): a photo known to be under the minimum size, or whose stored check says unusable, is left out rather than shown and refused. Both pickers, the Overhype page's My photos and Profile's "Pick from your uploads", read this one rule. The server's refusals are unchanged and are what binds.
 * @subsystem accounts-auth
 */
import type { StoredSubjectCheck } from "@/components/ai-picture/pictureApi";
import { MIN_PHOTO_SHORT_SIDE_PX, isPhotoSizeKnown, meetsPhotoMinimum } from "@workspace/api-zod";

/** What the uploads listing sends with each photo that decides it. */
export interface StoredPhoto {
  width?: number;
  height?: number;
  subjectCheck?: StoredSubjectCheck;
}

/** Known to be no use: too small, or checked and unusable. A photo still being checked, or whose check failed, is neither. */
export function isKnownUnusable(p: StoredPhoto): boolean {
  if (isPhotoSizeKnown(p.width, p.height) && !meetsPhotoMinimum(p.width, p.height)) return true;
  return p.subjectCheck?.state === "checked" && p.subjectCheck.subject === "unusable";
}

/** Whether a photo can be offered for an Overhype: a photo whose size is unknown cannot, until it is measured (PLAN_MIN_PHOTO_SIZE.md). */
export function isOfferedForOverhype(p: StoredPhoto): boolean {
  return isPhotoSizeKnown(p.width, p.height) && !isKnownUnusable(p);
}

/** The one quiet line under both pickers. */
export const USABLE_PHOTOS_LINE = `Only photos we can use are shown: one clear face or pet, at least ${MIN_PHOTO_SHORT_SIDE_PX} pixels on the shorter side.`;
