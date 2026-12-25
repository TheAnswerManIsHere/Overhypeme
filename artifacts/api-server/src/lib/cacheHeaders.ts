import type { Request, Response, NextFunction } from "express";

export const CACHE = {
  NO_STORE: "no-store",
  STATIC_IMMUTABLE: "public, max-age=31536000, immutable",
  // Long TTLs are safe because the Overhype image endpoint emits a content-aware
  // ETag (render-pipeline version + overhype.createdAt + SHA of rendered bytes).
  // Overhypes are immutable after save, so createdAt is the stable schema field
  // used to distinguish saved rows while the bytes hash catches renderer
  // changes; clients/CDN edges
  // pull fresh bytes. Short TTLs were causing social crawlers (Twitter/X,
  // Facebook, Slack, Discord) to re-fetch the image on every unfurl AND, in
  // some cases, refuse to cache it as an OG image at all because the
  // `must-revalidate` directive makes it look user-specific.
  //   max-age=3600  → browser cache 1h
  //   s-maxage=86400 → Cloudflare/CDN cache 24h
  OVERHYPE_IMAGE: "public, max-age=3600, s-maxage=86400",
  PUBLIC_OBJECT: "public, max-age=3600, s-maxage=86400",
  // Open Graph shells for crawlers (routes/og.ts): deterministic per slug at a
  // given moment, so an hour everywhere.
  OG_SHELL: "public, max-age=3600, s-maxage=3600",
  // A gag's public example (routes/memberPictures.ts): served only while the
  // gag is offered, so five minutes bounds how long a withdrawn one lingers.
  GAG_EXAMPLE: "public, max-age=300, s-maxage=300",
  // The Fact of the Day email's picture (routes/factOfTheDayPicture.ts): what
  // it serves is decided on every request, so a picture made private or an
  // example withdrawn lingers at most five minutes (David, 2026-11-30, Q1: 2
  // of PLAN_EDGE_CACHE_PHASE_TWO.md).
  FOTD_PICTURE: "public, max-age=300, s-maxage=300",
  PRIVATE_OBJECT: "private, max-age=3600",
} as const;

/**
 * The origin's true caching intent, copied beside Cache-Control (Issue #596,
 * Phase One). Google's front end rewrites a `public` Cache-Control to
 * `private` on every response but passes custom headers untouched (measured
 * 2026-08-29, re-measured 2026-11-30), so the Cloudflare worker cannot tell a
 * public response from a private one by Cache-Control alone. This header
 * says which it is. It is set ONLY by setPublicCache and removed by
 * setNoStore; its absence means private. The worker stores a response in
 * the shared edge cache only when it carries this header (Phase Two).
 */
export const ORIGIN_CACHE_INTENT_HEADER = "X-Origin-Cache-Control";

export function noStore(_req: Request, res: Response, next: NextFunction): void {
  setNoStore(res);
  next();
}

/** Marks a response uncacheable, withdrawing any public intent an earlier setPublicCache declared. */
export function setNoStore(res: Response): void {
  res.setHeader("Cache-Control", CACHE.NO_STORE);
  res.removeHeader(ORIGIN_CACHE_INTENT_HEADER);
}

/** The CACHE policies that are public; only these may declare public intent. */
export type PublicCachePolicy = (typeof CACHE)[Exclude<keyof typeof CACHE, "NO_STORE" | "PRIVATE_OBJECT">];

/**
 * Marks a response publicly cacheable and declares that intent in
 * ORIGIN_CACHE_INTENT_HEADER. Typed to the public CACHE constants, so a
 * private or no-store policy cannot be declared public.
 *
 * Call it only once the response is known to be public. The Cloudflare
 * worker stores any 200 that carries the header (cloudflare/og-router/
 * src/edgeCache.ts), so a route that declares early must call setNoStore
 * on every non-public branch, before any early return (a 304 included).
 */
export function setPublicCache(res: Response, cacheControl: PublicCachePolicy, etagSeed?: string): void {
  res.setHeader("Cache-Control", cacheControl);
  res.setHeader(ORIGIN_CACHE_INTENT_HEADER, cacheControl);
  if (etagSeed) {
    res.setHeader("ETag", `"${etagSeed}"`);
  }
}

export function checkConditional(req: Request, res: Response, etag: string): boolean {
  const ifNoneMatch = req.headers["if-none-match"];
  if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === `"${etag}"`)) {
    res.status(304).end();
    return true;
  }
  return false;
}

export function setPublicCors(res: Response): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Vary", "Origin");
  // This helper is called ONLY after a response is confirmed public (public
  // Overhypes, AI backgrounds, and public-ACL objects — private responses
  // call setNoStore instead). So it is the correct, visibility-classified place
  // to relax the default `same-origin` CORP to `cross-origin` for hotlinking and
  // social unfurls. Owner-only / private bytes never reach here and stay
  // same-origin (non-embeddable). See lib/securityHeaders.ts.
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
}
