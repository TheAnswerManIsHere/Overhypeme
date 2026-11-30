/**
 * overhype-og-router — Cloudflare Worker on overhype.me.
 *
 * Three responsibilities (the third, the daily maintenance call, is the
 * `scheduled` handler; src/maintenance.ts):
 *
 *   1. /m/:slug and /o/:slug — bot-vs-human routing. A known crawler gets
 *      the OG shell from `/api/og/m/:slug` or `/api/og/o/:slug`; everyone
 *      else passes through to the SPA, whose client-side router handles the
 *      route. `isbot` is bundled: the crawler list shifts, and UA detection
 *      should not be hand-rolled.
 *
 *   2. Meme images, Overhype images and OG shells — strip the `GAESA`
 *      Set-Cookie Google's front end adds to every response, and serve the
 *      public ones from the edge cache (src/edgeCache.ts; Issue #596,
 *      Phase Two). The origin decides what is public, in its
 *      `X-Origin-Cache-Control` header; without it nothing is stored, and
 *      nothing is kept more than five minutes (David, Q1, 2026-11-30).
 */
/**
 * @purpose Cloudflare Worker in front of overhype.me: serves known crawlers the OG shell for /m/:slug and /o/:slug permalinks, passes everyone else through to the SPA, and serves meme images, Overhype images and OG shells cookie-free, from a five-minute edge cache when the origin declares them public.
 * @subsystem worker
 */
import { ogShellPath } from "./ogShellPath";
import { isbot } from "isbot";
import { callDailyMaintenance, type MaintenanceEnv } from "./maintenance";
import { addVary, servePublicCached, type EdgeDeps } from "./edgeCache";
import { EDGE_PATH_RE, edgeUrl } from "./edgePaths";

type Env = MaintenanceEnv;

function edgeDeps(ctx: ExecutionContext): EdgeDeps {
  return {
    fetch: (url, init) => fetch(url, init as RequestInit),
    cache: caches.default,
    waitUntil: (p) => ctx.waitUntil(p),
    log: (line) => console.log(line),
  };
}

export default {
  /**
   * The daily maintenance run (wrangler.toml [triggers]). Awaited, so a
   * throw marks the invocation failed in the Worker's Cron Events.
   */
  async scheduled(_controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    await callDailyMaintenance(env);
  },

  async fetch(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return fetch(request);
    }

    const url = new URL(request.url);

    // ── Meme images, Overhype images and OG shells ──────────────────────
    if (EDGE_PATH_RE.test(url.pathname)) {
      const target = edgeUrl(url);
      return servePublicCached(request, target, target, edgeDeps(ctx));
    }

    // ── Bot-vs-human routing for /m/:slug and /o/:slug ──────────────────
    const shellPath = ogShellPath(url.pathname);
    if (!shellPath) return fetch(request);

    const ua = request.headers.get("user-agent") ?? "";
    if (!isbot(ua)) return fetch(request);

    // A crawler: the OG shell, fetched and cached under its own /api/og URL,
    // so crawler HTML never shares a key with the SPA at the permalink. A
    // same-zone fetch does not re-enter this Worker's routes, so the shell is
    // served through the edge cache here, not by the /api/og/* branch above.
    // The request's headers are forwarded (accept-language, cf-connecting-ip).
    const ogUrl = new URL(shellPath, url.origin).toString();
    const shell = await servePublicCached(request, ogUrl, ogUrl, edgeDeps(ctx));
    // A downstream cache sees the permalink address: tell it the answer
    // differs by user agent, so a person is never handed crawler HTML.
    return addVary(shell, "User-Agent");
  },
};
