/**
 * @purpose Make one of the member's photos their profile photo (POST /api/users/me/profile-image), the one call Profile's photo card and onboarding's photo step share. The server applies the Overhype photo check first (plan PLAN_PROFILE_PHOTO_CHECK.md), which can take a few seconds, so callers show CHECKING_PHOTO_LABEL while it runs, and a refusal throws with the server's own words.
 * @subsystem accounts-auth
 */

const BASE_URL = import.meta.env.BASE_URL ?? "/";

/** What a busy control says while the photo is being checked. */
export const CHECKING_PHOTO_LABEL = "Checking your photo…";

/**
 * Makes `objectPath` the member's profile photo. `justUploaded`: the photo
 * was uploaded in this flow, so a refusal tells the member it was saved to
 * their Library. Throws on a refusal or failure; the current photo stays.
 */
export async function chooseProfilePhoto(objectPath: string, opts: { justUploaded?: boolean } = {}): Promise<void> {
  const res = await fetch(`${BASE_URL}api/users/me/profile-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ objectPath, ...(opts.justUploaded ? { justUploaded: true } : {}) }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? "Could not save your photo.");
  }
}
