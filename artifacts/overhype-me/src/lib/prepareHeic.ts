/**
 * @purpose Turns a HEIC the browser cannot open into a JPEG it can, so it reaches the framing window like any other photo (plan PLAN_HEIC_FRAMING.md, Issue #2189): the server hands the JPEG straight back and stores nothing. The photo confirmation is asked once for the choice, before the photo is sent, and travels with that choice: from the JPEG to the square framed from it, so saving asks nothing again.
 * @subsystem accounts-auth
 */
import { failureFromResponse, FailedRequest, readFailure, type FailureSurface } from "@/lib/failure-copy";
import { imageTypeOf } from "@/lib/image-types";
import { PHOTO_CONFIRMATION_HEADER } from "@/lib/photoConfirmationFetch";

export const HEIC_NOT_READY: FailureSurface = {
  fallback: "We couldn't get that photo ready. Try again, or pick a different one.",
  codes: { heic_prepare_limit_reached: "That's a lot of iPhone photos for one day. Try again tomorrow, or use a JPEG or PNG." },
};

/** The wording version the member confirmed for a photo, by the file itself: another file, or this one read back later, asks again. */
const confirmed = new WeakMap<File, string>();
/** The headers that carry a photo's confirmation, when it has one already. */
export function confirmationHeaders(photo: File): Record<string, string> {
  const version = confirmed.get(photo);
  return version ? { [PHOTO_CONFIRMATION_HEADER]: version } : {};
}
/** `made` was made from `from`, for the same choice of photo. */
export function carryConfirmation(from: File, made: File): void {
  const version = confirmed.get(from);
  if (version) confirmed.set(made, version);
}

/** The day's allowance is used up, so trying again now cannot help. */
export const isHeicLimit = (err: unknown): boolean => readFailure(err).code === "heic_prepare_limit_reached";
/** The confirmation itself was refused, so the next try has to ask again. */
export const needsNewConfirmation = (err: unknown): boolean => readFailure(err).status === 409;

/** The photo as a JPEG. `version` is what the member confirmed for it. */
export async function prepareHeic(file: File, version: string, signal: AbortSignal): Promise<File> {
  const res = await fetch("/api/storage/prepare-heic", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": imageTypeOf(file), [PHOTO_CONFIRMATION_HEADER]: version },
    body: file,
    signal,
  });
  if (!res.ok) throw new FailedRequest(await failureFromResponse(res));
  const jpeg = new File([await res.blob()], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" });
  confirmed.set(jpeg, version);
  return jpeg;
}
