/**
 * @purpose Which worker paths go through the edge cache, and the URL each is fetched from and stored under (Issue #596, Phase Two).
 * @subsystem worker
 */

/**
 * Overhype pictures, AI Images, and everything under `/api/og/`: every OG shell
 * (plan PLAN_PHASE7_OVERHYPES.md §2) and a fact card's picture (launch Phase
 * 17, increment 7). `/api/overhypes/ai-user/image` is excluded: it serves a member's own
 * reference picture, owner-only, and never enters this path (Issue #596).
 */
export const EDGE_PATH_RE = /^\/api\/(overhypes\/(?!ai-user\/image$)[^/]+\/image$|ai-images\/[^/]+\/image$|og(\/|$))/;
const OVERHYPE_IMAGE_PATH_RE = /^\/api\/overhypes\/[^/]+\/image$/;

/**
 * A version in every Overhype image's cache key and origin URL (`rv`). Bumping it
 * gives every Overhype image a fresh edge key at once, e.g. after a change to
 * how Overhype pictures are drawn. With a five-minute edge lifetime this is rarely
 * needed: old entries expire on their own.
 *
 * This Worker deploys independently of the app (the Cloudflare production workflow), and
 * the app deploys first (README): bumping this constant does nothing until
 * that deploy runs.
 */
export const OVERHYPE_IMAGE_EDGE_CACHE_VERSION = 4;

/** The URL an edge request is fetched from and stored under: Overhype images carry `rv`. */
export function edgeUrl(url: URL): string {
  const out = new URL(url.toString());
  if (OVERHYPE_IMAGE_PATH_RE.test(out.pathname)) out.searchParams.set("rv", String(OVERHYPE_IMAGE_EDGE_CACHE_VERSION));
  return out.toString();
}
