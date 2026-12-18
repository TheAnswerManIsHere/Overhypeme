/**
 * @purpose The smallest photo the AI can work with, in one place (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md, workstream #2018; David's #1566 Q5: 2): 512 px on the photo's shorter side. The server refuses uploads and AI use below it, the browser refuses earlier with the same rule, and both word it the same, so the advertised minimum cannot drift from the enforced one.
 * @subsystem visual-pipeline
 */

/** The smallest shorter side, in pixels, of a photo the AI is given. Exactly this passes. */
export const MIN_PHOTO_SHORT_SIDE_PX = 512;

/** The refusal code for a photo under the minimum, distinct from every moderation refusal. */
export const PHOTO_TOO_SMALL_CODE = "photo_too_small";

/** What a member is told when a photo is under the minimum, wherever it happens. */
export const PHOTO_TOO_SMALL_MESSAGE = "This photo is too small. Choose one at least 512 pixels on its shorter side.";

/** The refusal code for a photo whose size could not be read; retryable, and never worded as "too small". */
export const PHOTO_SIZE_UNREADABLE_CODE = "photo_size_unreadable";

/** What a member is told when a photo's size could not be read. */
export const PHOTO_SIZE_UNREADABLE_MESSAGE = "We couldn't read this photo's size. Try again.";

/** A recorded size is known when both sides are positive; older profile photos were recorded as 0 × 0. */
export function isPhotoSizeKnown(width: number | null | undefined, height: number | null | undefined): boolean {
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0;
}

/** A photo's width and height in pixels, as shown (an animation's canvas). */
export interface PhotoSize { width: number; height: number }

/** Whether a known size is under the minimum on its shorter side. Exactly the minimum passes. */
export function isUnderPhotoMinimum(size: PhotoSize): boolean {
  return Math.min(size.width, size.height) < MIN_PHOTO_SHORT_SIDE_PX;
}

/** Whether a photo of this size meets the minimum. An unknown size does not: it is measured first. */
export function meetsPhotoMinimum(width: number | null | undefined, height: number | null | undefined): boolean {
  return isPhotoSizeKnown(width, height) && Math.min(width as number, height as number) >= MIN_PHOTO_SHORT_SIDE_PX;
}
