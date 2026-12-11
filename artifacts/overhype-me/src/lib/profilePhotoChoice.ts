/**
 * @purpose Make one of the member's photos their profile photo (POST /api/users/me/profile-image), the one call Profile's photo card and onboarding's photo step share. The server applies the Overhype photo check first (plan PLAN_PROFILE_PHOTO_CHECK.md), which can take a few seconds, so callers show CHECKING_PHOTO_LABEL while it runs, and a refusal throws a ProfilePhotoRefusedError with the server's own words, so a caller can offer a different photo instead of the same one again (#1836).
 * @subsystem accounts-auth
 */

const BASE_URL = import.meta.env.BASE_URL ?? "/";

/** What a busy control says while the photo is being checked. */
export const CHECKING_PHOTO_LABEL = "Checking your photo…";

/**
 * The Overhype photo check refused this photo (the server's 422 `photo_unusable`):
 * choosing it again gets the same answer, so the next step is a different photo.
 * Any other failure is a plain Error, and retrying the same photo may work.
 */
export class ProfilePhotoRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfilePhotoRefusedError";
  }
}

/**
 * Makes `objectPath` the member's profile photo. `justUploaded`: the photo
 * was uploaded in this flow, so a refusal tells the member it was saved to
 * their Library. Throws ProfilePhotoRefusedError on a refusal, an Error on any other failure; the current photo stays.
 */
export async function chooseProfilePhoto(objectPath: string, opts: { justUploaded?: boolean } = {}): Promise<void> {
  const res = await fetch(`${BASE_URL}api/users/me/profile-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ objectPath, ...(opts.justUploaded ? { justUploaded: true } : {}) }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    if (res.status === 422 && data.code === "photo_unusable") {
      throw new ProfilePhotoRefusedError(data.error ?? "We can't use this photo as your profile picture.");
    }
    throw new Error(data.error ?? "Could not save your photo.");
  }
}
