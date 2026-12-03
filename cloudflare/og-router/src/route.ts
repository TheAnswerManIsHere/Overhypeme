/**
 * @purpose The worker's request routing, free of Worker globals so `node --test` can drive it: edge-cached images and OG shells, crawlers to the OG shell for /m, /o and /facts permalinks, everyone else straight through.
 * @subsystem worker
 */
import { isbot } from "isbot";
import { addVary, servePublicCached, type EdgeDeps } from "./edgeCache.ts";
import { EDGE_PATH_RE, edgeUrl } from "./edgePaths.ts";
import { namesRecipient, ogShellUrl } from "./ogShellPath.ts";

export interface RouteDeps extends EdgeDeps {
  /** Hands the request on to the origin unchanged. */
  passThrough: (request: Request) => Promise<Response>;
}

export async function route(request: Request, deps: RouteDeps): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return deps.passThrough(request);

  const url = new URL(request.url);

  // ── Meme images, Overhype images and OG shells ──────────────────────
  // A shell naming a recipient is theirs alone: it never touches the cache.
  if (EDGE_PATH_RE.test(url.pathname)) {
    return servePublicCached(request, edgeUrl(url), deps, { bypass: namesRecipient(url) });
  }

  // ── Bot-vs-human routing for /m/:slug, /o/:slug and /facts/:id ──────
  const shellUrl = ogShellUrl(url);
  if (!shellUrl) return deps.passThrough(request);

  const ua = request.headers.get("user-agent") ?? "";
  if (!isbot(ua)) return deps.passThrough(request);

  // A crawler: the OG shell, fetched and cached under its own /api/og URL,
  // so crawler HTML never shares a key with the SPA at the permalink. A
  // same-zone fetch does not re-enter this Worker's routes, so the shell is
  // served through the edge cache here, not by the /api/og/* branch above.
  // The request's headers are forwarded (accept-language, cf-connecting-ip).
  const shell = await servePublicCached(request, shellUrl.toString(), deps, { bypass: namesRecipient(shellUrl) });
  // A downstream cache sees the permalink address: tell it the answer
  // differs by user agent, so a person is never handed crawler HTML.
  return addVary(shell, "User-Agent");
}
