/**
 * @purpose The share marker every shared link carries, and the one beacon a page sends when it loads from such a link, so the admin dashboard can count friend-link opens.
 * @subsystem public-site
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Friend-link opens*). The marker identifies nobody: it says only "this link
 * was shared". The beacon goes once per browser session, and the marker is
 * taken out of the address bar so a reload or a copied address does not
 * count again. Social previews never run page script, so they never count.
 */
export const SHARE_MARKER = { key: "s", value: "1" } as const;

/** The link with the share marker added (once; a link already marked is returned as it is). */
export function withShareMarker(url: string): string {
  try {
    const u = new URL(url, typeof window !== "undefined" ? window.location.origin : "https://overhype.me");
    if (u.searchParams.get(SHARE_MARKER.key) === SHARE_MARKER.value) return url;
    u.searchParams.set(SHARE_MARKER.key, SHARE_MARKER.value);
    return u.toString();
  } catch {
    return url;
  }
}

const SENT_KEY = "overhype.shareOpenSent";

/**
 * On a page loaded from a shared link: send the beacon (once per browser
 * session) and remove the marker from the address bar. Safe to call on every
 * load; storage that throws only means the beacon may go again.
 */
export function reportShareOpen(win: Window = window): void {
  const url = new URL(win.location.href);
  if (url.searchParams.get(SHARE_MARKER.key) !== SHARE_MARKER.value) return;
  url.searchParams.delete(SHARE_MARKER.key);
  try {
    win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  } catch { /* the marker stays visible; nothing else depends on it */ }
  let sent = false;
  try { sent = win.sessionStorage.getItem(SENT_KEY) === "1"; } catch { /* unavailable */ }
  if (sent) return;
  try { win.sessionStorage.setItem(SENT_KEY, "1"); } catch { /* unavailable */ }
  void fetch("/api/share/opened", { method: "POST", credentials: "omit", keepalive: true }).catch(() => undefined);
}
