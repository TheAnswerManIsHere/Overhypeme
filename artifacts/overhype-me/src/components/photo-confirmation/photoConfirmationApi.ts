/**
 * @purpose The web side of a photo confirmation (launch Phase 14, increment 5): the two wordings and their versions, read from the server so the page shows exactly the text it records; the header an upload names its confirmation in; sending a photo's new use again once the member confirms it after the server's "confirm this photo first" answer (428); and confirming one of the member's older photos.
 * @subsystem accounts-auth
 */
import { useQuery } from "@tanstack/react-query";

export type PhotoConfirmationKind = "self" | "friend";
export interface PhotoConfirmationWording { version: string; text: string }
export type PhotoConfirmationWordings = Record<PhotoConfirmationKind, PhotoConfirmationWording>;

/** The header an upload carries its confirmation in: the photo's bytes are the body. */
export const PHOTO_CONFIRMATION_HEADER = "X-Photo-Confirmation";

export const photoConfirmationKey = ["photo-confirmation"] as const;

export async function fetchPhotoConfirmationWordings(): Promise<PhotoConfirmationWordings> {
  const res = await fetch("/api/photo-confirmation", { credentials: "include" });
  if (!res.ok) throw new Error("We couldn't load the photo confirmation. Reload to try again.");
  return (await res.json()) as PhotoConfirmationWordings;
}

/** The wordings, loaded once per visit. */
export function usePhotoConfirmationWordings() {
  return useQuery({ queryKey: photoConfirmationKey, queryFn: fetchPhotoConfirmationWordings, staleTime: Infinity, retry: 1 });
}

/**
 * Sends a request that puts a photo to a new use; when the server answers that
 * the photo has no confirmation yet (428, `PHOTO_CONFIRMATION_REQUIRED`, naming
 * it), asks the member through `confirmPhoto` and sends it once more. Any other
 * answer, or a "Not now", is returned as it came.
 */
export async function withPhotoConfirmation(
  send: () => Promise<Response>,
  confirmPhoto: (path: string) => Promise<boolean>,
): Promise<Response> {
  const res = await send();
  if (res.status !== 428) return res;
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown; path?: unknown } | null;
  if (body?.code !== "PHOTO_CONFIRMATION_REQUIRED" || typeof body.path !== "string") return res;
  return (await confirmPhoto(body.path)) ? send() : res;
}

/** Confirms one of the member's own photos stored before confirmations existed. */
export async function confirmExistingPhoto(path: string, version: string): Promise<void> {
  const res = await fetch("/api/users/me/uploads/confirm", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, version }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "We couldn't record your confirmation. Try again.");
  }
}
