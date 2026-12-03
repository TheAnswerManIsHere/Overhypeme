/**
 * overhype-og-router — Cloudflare Worker on overhype.me.
 *
 * Three responsibilities (the third, the daily maintenance call, is the
 * `scheduled` handler; src/maintenance.ts):
 *
 *   1. /m/:slug, /o/:slug, /facts/:id and /@handle — bot-vs-human routing. A known
 *      crawler gets the OG shell from `/api/og/...` (a fact's carrying the
 *      recipient its link names, never cached); everyone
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
 * @purpose Cloudflare Worker in front of overhype.me: serves known crawlers the OG shell for /m/:slug, /o/:slug and /facts/:id permalinks and /@handle creator pages, passes everyone else through to the SPA, and serves meme images, Overhype images and OG shells cookie-free, from a five-minute edge cache when the origin declares them public.
 * @subsystem worker
 */
import { callDailyMaintenance, type MaintenanceEnv } from "./maintenance";
import { route, type RouteDeps } from "./route.ts";

type Env = MaintenanceEnv;

function routeDeps(ctx: ExecutionContext): RouteDeps {
  return {
    fetch: (url, init) => fetch(url, init as RequestInit),
    passThrough: (request) => fetch(request),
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

  /** Routing lives in src/route.ts, where the tests drive it. */
  async fetch(request: Request, _env: Env, ctx: ExecutionContext): Promise<Response> {
    return route(request, routeDeps(ctx));
  },
};
