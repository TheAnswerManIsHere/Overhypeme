/**
 * @purpose Make one of the member's photos their profile photo (POST /api/users/me/profile-image), the one call Profile's photo card and onboarding's photo step share. The server applies the Overhype photo check first (plan PLAN_PROFILE_PHOTO_CHECK.md), which can take a few seconds, so callers show CHECKING_PHOTO_LABEL while it runs, and a refusal throws a ProfilePhotoRefusedError carrying the check's member-facing reason (the declared memberMessage; Phase 17, increment 1), so a caller can offer a different photo instead of the same one again (#1836). Both steps also send a photo the browser cannot open to frame, an iPhone's HEIC in Chrome or Firefox, whole, and the server converts it (W3, Issue #1566).
 * @subsystem accounts-auth
 */

import { uploadUserImage } from "@/lib/image-upload";
import { browserShows, imageTypeOf } from "@/lib/image-types";
import { FailedRequest, failureFromResponse, type Failure } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

/** The words for a failed choice, for failureCopy: a refusal's reason arrives as the member-facing text. */
export const PROFILE_PHOTO_FAILED = { fallback: "Your photo didn't save. Try again." };

/** What a busy control says while the photo is being checked. */
export const CHECKING_PHOTO_LABEL = "Checking your photo…";

/**
 * The Overhype photo check refused this photo (the server's 422 `photo_unusable`):
 * choosing it again gets the same answer, so the next step is a different photo.
 * Any other failure is a plain Error, and retrying the same photo may work.
 */
export class ProfilePhotoRefusedError extends FailedRequest {
  constructor(failure: Failure) {
    super(failure);
    Object.defineProperty(this, "name", { value: "ProfilePhotoRefusedError" });
  }
}

/**
 * Makes `objectPath` the member's profile photo. `justUploaded`: the photo
 * was uploaded in this flow, so a refusal tells the member it was saved to
 * their Library. Throws ProfilePhotoRefusedError on a refusal, a FailedRequest on any other failure; the current photo stays.
 */
export async function chooseProfilePhoto(objectPath: string, opts: { justUploaded?: boolean } = {}): Promise<void> {
  const res = await fetch(`${BASE_URL}api/users/me/profile-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ objectPath, ...(opts.justUploaded ? { justUploaded: true } : {}) }),
  });
  if (!res.ok) {
    const failure = await failureFromResponse(res);
    if (res.status === 422 && failure.code === "photo_unusable") throw new ProfilePhotoRefusedError(failure);
    throw new FailedRequest(failure);
  }
}

/** Whether a photo the crop editor could not open is one the server converts: a HEIC, which only Safari opens. */
export function canSendUnframed(file: File): boolean {
  return !browserShows(imageTypeOf(file));
}

/**
 * Upload such a photo whole. It is stored as a JPEG in the member's photos and
 * shown centred, since there was nothing to frame it with; choose it with
 * `chooseProfilePhoto` as any stored photo.
 */
export async function uploadUnframed(file: File): Promise<string> {
  return (await uploadUserImage(file, { kind: "meme" })).objectPath;
}
