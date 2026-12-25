import { track, type SharePlatform } from "@/lib/analytics";

export type ShareIntentPlatform = SharePlatform;
/** What a share names (kept in step with the server's `SHARE_ITEM_KINDS`). */
export type ShareItemKind = "overhype" | "ai_image" | "fact";

/** The item a share is about: its kind and its address (a slug, or a fact's number). */
export interface ShareItem {
  kind: ShareItemKind;
  id: string;
}

/**
 * Records a share once it is handed off (launch Phase 6, increment 2): after
 * a successful copy, after the share sheet resolves, on opening a platform's
 * window, after an invite email is accepted. What happens next happens off
 * the site, so this is the hand-off, not a confirmed delivery.
 *
 * Three writes, each best-effort and never in the share's way:
 *   1. the analytics `share` event, carrying the platform only;
 *   2. for a signed-in member, `POST /api/share-intents` — the durable record
 *      (a signed-out visitor's share earns nothing there, Q9);
 *   3. for a fact, `POST /api/facts/:id/share`, its public share counter, for
 *      everyone as before.
 */
export function logShareIntent(item: ShareItem | null, platform: ShareIntentPlatform, signedIn: boolean): void {
  try {
    track("share", { platform });
  } catch {
    // never let analytics surface to the caller
  }
  if (!item) return;
  if (signedIn) {
    post("/api/share-intents", JSON.stringify({ kind: item.kind, id: item.id, platform }));
  }
  if (item.kind === "fact") post(`/api/facts/${encodeURIComponent(item.id)}/share`);
}

function post(url: string, body?: string): void {
  try {
    void fetch(url, {
      method: "POST",
      ...(body ? { headers: { "Content-Type": "application/json" }, body } : {}),
      credentials: "include",
      keepalive: true,
    }).catch(() => {
      // swallow — see docstring
    });
  } catch {
    // swallow — see docstring
  }
}
