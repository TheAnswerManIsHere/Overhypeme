/**
 * @purpose Development only. Makes the dev site behave like production when
 * Vite's live-update link drops (iPad Safari drops it on every Cmd+Tab): the
 * page stays as it is, and nothing reloads it on its own. Reloading is left to
 * the person, as on the published site (David, 2026-12-16: "Make it work the
 * same way as production does… I'm perfectly happy to reload a page when I
 * need to"). Hot updates while the link is up are unchanged.
 *
 * How: Vite 7's client, on `vite:ws:disconnect`, awaits every custom listener
 * (`notifyListeners` → `Promise.allSettled`) before it pings the server and
 * calls `location.reload()` (vite/dist/client/client.mjs). This listener's
 * promise never settles, so that reload never runs.
 * Investigation: docs/investigations/ipados-app-switch-reload.md.
 */

/** The part of `import.meta.hot` this needs. */
export interface HotLike {
  on(event: "vite:ws:disconnect", cb: () => void | Promise<void>): void;
}

export function installDevReloadHold(hot: HotLike): void {
  hot.on("vite:ws:disconnect", () => {
    console.info("[dev] Live-update link lost; the page will not reload on its own. Reload it to pick up code changes.");
    return new Promise<void>(() => {});
  });
}
