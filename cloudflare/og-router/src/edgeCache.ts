/**
 * @purpose The worker's shared edge cache for public meme images, Overhype images and OG shells (Issue #596, Phase Two; plan docs/plans/PLAN_EDGE_CACHE_PHASE_TWO.md): store only a fresh 200 the origin declares public, for at most five minutes.
 * @subsystem worker
 *
 * Google's front end rewrites every origin `Cache-Control: public` to
 * `private`, so the worker cannot read eligibility from Cache-Control. The
 * origin declares it instead in `X-Origin-Cache-Control`, set only by
 * `setPublicCache` and removed by `setNoStore`
 * (artifacts/api-server/src/lib/cacheHeaders.ts). This module is fail-closed
 * on that header: absent, or not public, means the response is not stored.
 *
 * Five minutes is David's ceiling (Q1, 2026-11-30): a picture made private,
 * deleted or taken down may be served from an edge copy for at most that long.
 */

/** The origin's public-intent header (Phase One). */
export const INTENT_HEADER = "X-Origin-Cache-Control";

/** The longest any shared cache may keep a response, in seconds (David, Q1). */
export const EDGE_TTL_SECONDS = 300;

/** The diagnostic header saying what the edge did with a response. */
export const EDGE_STATE_HEADER = "X-Edge-Cache";
export type EdgeState = "HIT" | "MISS-STORED" | "MISS-UNCACHEABLE" | "BYPASS";

/**
 * A fetch init with the standard `cache` option, which this worker's
 * compatibility date (2025-01-15, wrangler.toml) enables: Cloudflare's
 * `cache_option_enabled`, default from 2024-11-11. The bundled type
 * definitions predate it.
 */
export type OriginInit = RequestInit & { cache?: "no-store" };

export interface EdgeDeps {
  /** The origin fetch; called with Cloudflare's own fetch cache bypassed. */
  fetch: (url: string, init: OriginInit) => Promise<Response>;
  cache: Pick<Cache, "match" | "put">;
  /** Keeps the cache write alive after the response is returned. */
  waitUntil: (promise: Promise<unknown>) => void;
  log?: (line: string) => void;
}

/** The headers a refill must not forward: the origin must answer with a full 200, not a 304. */
const CONDITIONAL_HEADERS = ["if-none-match", "if-modified-since", "if-match", "if-unmodified-since", "if-range"];

/** The intent value when the response may be stored, else null: a 200 whose intent is public and names neither private nor no-store. */
export function storableIntent(response: Response): string | null {
  if (response.status !== 200) return null;
  const intent = response.headers.get(INTENT_HEADER);
  if (!intent) return null;
  if (!/^\s*public\b/i.test(intent) || /\b(private|no-store|no-cache)\b/i.test(intent)) return null;
  return intent;
}

/** A public Cache-Control no shared cache may keep past EDGE_TTL_SECONDS; the browser lifetime is capped too. */
export function cappedCacheControl(intent: string): string {
  const maxAge = /\bmax-age=(\d+)/i.exec(intent.replace(/s-maxage=\d+/i, ""));
  const browser = Math.min(maxAge ? Number(maxAge[1]) : EDGE_TTL_SECONDS, EDGE_TTL_SECONDS);
  return `public, max-age=${browser}, s-maxage=${EDGE_TTL_SECONDS}`;
}

/** The response with its diagnostic state set; a HEAD's has no body. */
function finish(response: Response, state: EdgeState, head: boolean): Response {
  const out = head ? new Response(null, response) : response;
  out.headers.set(EDGE_STATE_HEADER, state);
  return out;
}

/**
 * Serve `request` from the edge cache under `url`, or from the origin at the
 * same address. Only a GET can fill the cache; a HEAD may be answered from a
 * GET's entry. A hit is returned as stored: reading never extends its life.
 *
 * `bypass` keeps the cache out of it entirely, read and write: for an answer
 * that belongs to one link alone, such as a fact card naming its recipient.
 */
export async function servePublicCached(request: Request, url: string, deps: EdgeDeps, opts: { bypass?: boolean } = {}): Promise<Response> {
  const head = request.method === "HEAD";
  const path = new URL(url).pathname;
  const key = new Request(url, { method: "GET" });
  const hit = opts.bypass ? undefined : await deps.cache.match(key);
  if (hit) {
    deps.log?.(`edge-cache HIT ${path}`);
    // A matched response's headers are immutable; copy them once.
    return finish(new Response(hit.body, hit), "HIT", head);
  }

  const headers = new Headers(request.headers);
  for (const name of CONDITIONAL_HEADERS) headers.delete(name);
  const origin = await deps.fetch(url, {
    method: request.method,
    headers,
    redirect: "follow",
    // Bypass Cloudflare's fetch cache, which the Cache API shares: a refill
    // needs the origin's fresh decision, never a revalidated old one.
    cache: "no-store",
  });
  const cleaned = new Response(origin.body, origin);
  cleaned.headers.delete("Set-Cookie");

  if (opts.bypass) {
    deps.log?.(`edge-cache BYPASS ${path} ${cleaned.status}`);
    return finish(cleaned, "BYPASS", head);
  }
  const intent = head ? null : storableIntent(cleaned);
  if (!intent) {
    deps.log?.(`edge-cache MISS-UNCACHEABLE ${path} ${cleaned.status}`);
    return finish(cleaned, "MISS-UNCACHEABLE", head);
  }
  cleaned.headers.set("Cache-Control", cappedCacheControl(intent));
  deps.waitUntil(deps.cache.put(key, cleaned.clone()));
  deps.log?.(`edge-cache MISS-STORED ${path}`);
  return finish(cleaned, "MISS-STORED", false);
}

/** Adds a token to a response's Vary header, keeping what is there; the response must have mutable headers. */
export function addVary(response: Response, token: string): Response {
  const tokens = (response.headers.get("Vary") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  if (!tokens.some((t) => t.toLowerCase() === token.toLowerCase() || t === "*")) tokens.push(token);
  response.headers.set("Vary", tokens.join(", "));
  return response;
}
