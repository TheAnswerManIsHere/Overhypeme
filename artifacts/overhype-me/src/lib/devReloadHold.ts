/**
 * @purpose Development only. Stops Vite's dev client reloading the page when its
 * live-update link drops because the browser was in the background (iPad Safari
 * after Cmd+Tab), and shows a "tap to reload" bar instead. A drop while the page
 * is in plain view (a dev-server restart on desktop) still reloads as before.
 *
 * Why it works: Vite 7's client, on `vite:ws:disconnect`, awaits every custom
 * listener (`notifyListeners` → `Promise.allSettled`) before it pings the
 * server and calls `location.reload()` (vite/dist/client/client.mjs). A
 * listener that returns a promise holds that reload until the promise settles;
 * the bar's button settles it, and Vite's own wait-for-server-then-reload runs.
 * Investigation: docs/investigations/ipados-app-switch-reload.md.
 */

/** The part of `import.meta.hot` this needs. */
export interface HotLike {
  on(event: "vite:ws:disconnect", cb: () => void | Promise<void>): void;
}

/** A timer that misses its beat by more than this means the page was frozen. */
export const FROZEN_GAP_MS = 3_000;
/** A drop this soon after the page came back counts as caused by the absence. */
export const RECENT_RETURN_MS = 5_000;
const TICK_MS = 1_000;

export const BAR_ID = "dev-reload-hold-bar";

/**
 * True when the link most likely dropped because the page was hidden or frozen,
 * not because the dev server went away while someone was looking at it.
 */
export function droppedByAbsence(
  now: number,
  state: { hidden: boolean; lastTick: number; lastReturn: number },
): boolean {
  return (
    state.hidden ||
    now - state.lastTick > FROZEN_GAP_MS ||
    now - state.lastReturn < RECENT_RETURN_MS
  );
}

function showBar(onReload: () => void): void {
  if (document.getElementById(BAR_ID)) return;
  const bar = document.createElement("button");
  bar.id = BAR_ID;
  bar.type = "button";
  bar.textContent = "Dev server link dropped while you were away — tap to reload for the latest code";
  // Set through the style object, which the page's CSP allows (no inline style attribute).
  Object.assign(bar.style, {
    position: "fixed", top: "0", left: "0", right: "0", zIndex: "2147483647",
    padding: "10px 16px", font: "600 14px/1.3 system-ui, sans-serif",
    background: "#111", color: "#fff", border: "0", borderBottom: "2px solid #f5c400",
    textAlign: "center", cursor: "pointer",
  });
  bar.addEventListener("click", () => {
    bar.textContent = "Reloading when the dev server answers…";
    onReload();
  }, { once: true });
  document.body.appendChild(bar);
}

export function installDevReloadHold(hot: HotLike): void {
  let lastTick = Date.now();
  let lastReturn = 0;
  // A frozen page's timer does not run, so its last beat goes stale.
  window.setInterval(() => {
    const now = Date.now();
    if (now - lastTick > FROZEN_GAP_MS) lastReturn = now;
    lastTick = now;
  }, TICK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") lastReturn = Date.now();
  });

  hot.on("vite:ws:disconnect", () => {
    const now = Date.now();
    if (!droppedByAbsence(now, { hidden: document.hidden, lastTick, lastReturn })) return;
    console.info("[dev] live-update link dropped after the page was away; holding Vite's reload until the bar is tapped.");
    return new Promise<void>((resolve) => showBar(resolve));
  });
}
