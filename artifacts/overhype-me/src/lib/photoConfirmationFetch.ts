/**
 * @purpose The browser half of a photo's confirmation (launch Phase 14, increment 5): wraps `fetch` so that every photo upload asks the member to confirm before its bytes are sent, carrying the confirmed wording version in the upload's header, and so that any new use of a stored photo the server refuses as unconfirmed (409 `photo_confirmation_required` naming the photo) asks, records the confirmation and retries once. One place for every upload and reuse site; a cancel answers the caller with the server's own refusal, so each site's existing error path shows it.
 * @subsystem accounts-auth
 */
import { failureOf } from "@/lib/failure-copy";

/** The kind of photo the member confirms: their own (or their pet), or someone else's for one Overhype. */
export type PhotoConfirmationKind = "photo" | "friend_photo";

/** Asks the member; resolves to the wording version they confirmed, or null when they cancel. */
export type AskPhotoConfirmation = (kind: PhotoConfirmationKind) => Promise<string | null>;

export const PHOTO_CONFIRMATION_HEADER = "X-Photo-Confirmation";

const UPLOAD_PATH = /\/api\/storage\/upload-(meme|avatar)(\?|$)/;
const CONFIRM_PATH = "/api/users/me/uploads/confirm";

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The refusal a cancelled upload answers with, shaped as the server's own. */
function cancelledUpload(): Response {
  return new Response(
    JSON.stringify({ error: "photo_confirmation_required", message: "Confirm the photo before uploading it." }),
    { status: 409, headers: { "Content-Type": "application/json" } },
  );
}

async function refusedPhoto(res: Response): Promise<string | null> {
  if (res.status !== 409) return null;
  try {
    const failure = failureOf(res.status, await res.clone().json());
    const uploadKey = failure.data?.["uploadKey"];
    return failure.code === "photo_confirmation_required" && typeof uploadKey === "string" ? uploadKey : null;
  } catch {
    return null;
  }
}

/**
 * Returns a `fetch` that adds the confirmation step to `base`. Concurrent
 * refusals for the same photo (a debounced preview and a save) share one
 * question.
 */
export function withPhotoConfirmation(base: typeof fetch, ask: AskPhotoConfirmation): typeof fetch {
  const pending = new Map<string, Promise<boolean>>();

  const confirmStored = (uploadKey: string): Promise<boolean> => {
    const open = pending.get(uploadKey);
    if (open) return open;
    const p = (async () => {
      const version = await ask("photo");
      if (!version) return false;
      const res = await base(CONFIRM_PATH, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: uploadKey, version }),
      });
      return res.ok;
    })().finally(() => pending.delete(uploadKey));
    pending.set(uploadKey, p);
    return p;
  };

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = urlOf(input);

    // An upload: ask before the bytes leave the browser.
    if (UPLOAD_PATH.test(url) && (init?.method ?? "GET").toUpperCase() === "POST") {
      const headers = new Headers(init?.headers);
      if (!headers.has(PHOTO_CONFIRMATION_HEADER)) {
        const version = await ask(/[?&]purpose=friend(&|$)/.test(url) ? "friend_photo" : "photo");
        if (!version) return cancelledUpload();
        headers.set(PHOTO_CONFIRMATION_HEADER, version);
      }
      return base(input, { ...init, headers });
    }

    const res = await base(input, init);
    // A stored photo's first new use: ask, record, and try again once.
    const uploadKey = url.includes("/api/") ? await refusedPhoto(res) : null;
    if (!uploadKey) return res;
    if (!(await confirmStored(uploadKey))) return res;
    return base(input, init);
  };
}
