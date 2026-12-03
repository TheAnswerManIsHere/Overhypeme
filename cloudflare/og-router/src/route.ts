/**
 * @purpose The worker's request routing, free of Worker globals so `node --test` can drive it: edge-cached images and OG shells, crawlers to the OG shell for /m, /o and /facts permalinks and /@handle creator pages, everyone else straight through.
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
  // A shell naming a recipient is theirs alone: it never touches the cache
  // (plan PLAN_PHASE6_THE_LOOP.md, Proposed Design 2), whatever the origin says.
  if (EDGE_PATH_RE.test(url.pathname)) return serveShellOrImage(request, new URL(edgeUrl(url)), deps);

  // ── Bot-vs-human routing for /m/:slug, /o/:slug, /facts/:id and /@handle
  // The user agent first: a person never pays for building a shell address.
  if (!isbot(request.headers.get("user-agent") ?? "")) return deps.passThrough(request);
  const shellUrl = ogShellUrl(url);
  if (!shellUrl) return deps.passThrough(request);

  // A crawler: the OG shell, fetched and cached under its own /api/og URL,
  // so crawler HTML never shares a key with the SPA at the permalink. A
  // same-zone fetch does not re-enter this Worker's routes, so the shell is
  // served through the edge cache here, not by the /api/og/* branch above.
  // The request's headers are forwarded (accept-language, cf-connecting-ip).
  const shell = await serveShellOrImage(request, shellUrl, deps);
  // A downstream cache sees the permalink address: tell it the answer
  // differs by user agent, so a person is never handed crawler HTML.
  return addVary(shell, "User-Agent");
}

/** The one place the recipient rule meets the edge cache. */
function serveShellOrImage(request: Request, target: URL, deps: RouteDeps): Promise<Response> {
  return servePublicCached(request, target.toString(), deps, { bypass: namesRecipient(target) });
}
