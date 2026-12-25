/**
 * Application security headers (finding C5).
 *
 * This is an API-only server: it serves `/api/*` JSON, the crawler-facing OG
 * HTML shells (`/api/og/*`), and public image bytes (`/api/overhypes/:slug/image`,
 * templates). The React SPA is served by a SEPARATE static origin (Replit's
 * application router / the Vite dev server), same-origin via path routing — so
 * a Content-Security-Policy set here governs only this server's responses and
 * can NOT break the SPA's own inline scripts/styles. That makes an aggressive
 * baseline safe here; the SPA's document CSP is a separate concern.
 *
 * Design decisions (each is a deliberate divergence from helmet's defaults):
 *
 *  - **CSP is enforced, in three route classes** (launch Phase 15, increment
 *    3d; it was report-only until then). Strict `default-src 'none'` for JSON;
 *    the OG shell additionally allows images; the OAuth popup callback, the one
 *    response here that runs script, gets its own policy admitting only its
 *    own inline script by a per-response nonce ({@link setOAuthCallbackCsp}).
 *    Every class reports violations to lib/cspReport.ts.
 *  - **Frame policy is env-aware.** In production nothing frames the app, so
 *    `X-Frame-Options: DENY` + `frame-ancestors 'none'`. In Replit dev the app
 *    (SPA *and* API) runs inside the Replit "webview" iframe, so we OMIT the
 *    frame headers when `REPLIT_DEV_DOMAIN` is set — a blanket DENY would break
 *    the preview.
 *  - **The app sends no HSTS header.** Replit's front end already sends one on
 *    every response (`max-age=63072000; includeSubDomains`), and it is the one
 *    header the site carries (launch Phase 15, increment 3e; David, Q21 → 1).
 *    The app used to add a weaker second copy on API responses.
 *    `scripts/check-cloudflare.mjs` fails if the header disappears, weakens or
 *    doubles.
 *  - **CORP is decided by actual visibility, not by path.** helmet's default
 *    `same-origin` is the safe baseline set here; the `cross-origin` relaxation
 *    is applied by `setPublicCors()` (lib/cacheHeaders.ts) — which routes call
 *    ONLY after a response is confirmed public. This avoids the trap where a
 *    path pattern like `/api/overhypes/:slug/image` matches BOTH a public Overhype and a
 *    private/owner-only one (or the owner-gated `/api/overhypes/ai-user/image`): a
 *    private response never calls `setPublicCors`, so it correctly stays
 *    `same-origin` (non-embeddable), and a genuinely public object gets
 *    `cross-origin` even though its path isn't in any allowlist here.
 *  - **COOP is disabled.** OAuth popup flows post back to a same-origin callback;
 *    a `Cross-Origin-Opener-Policy` could sever `window.opener` and is low value
 *    on a JSON/redirect surface. COEP stays off (helmet default) — requiring it
 *    would break cross-origin embeds.
 *
 * @purpose The security-header chain app.ts mounts first on every response: helmet baselines, a route-class-aware enforced CSP (JSON, OG shell, and the OAuth popup callback's nonce policy) that reports to lib/cspReport.ts, an env-aware frame policy and no HSTS of its own (Replit's front end sends the one header); the public cross-origin relaxation lives in cacheHeaders instead.
 * @subsystem security
 */
import { randomBytes } from "node:crypto";
import helmet from "helmet";
import type { Request, RequestHandler, Response } from "express";
import { isProductionEnv } from "./env";
import { CSP_REPORT_PATH } from "./cspReport";

/**
 * Where this server's policies report (launch Phase 15, increment 3b): the
 * collector in lib/cspReport.ts. Same-origin and relative, so it is right on
 * every serving hostname. `report-uri` only, with no `report-to`: Chromium
 * ignores `report-uri` whenever `report-to` is present, and measured
 * 2026-11-25 in headless Chromium the `report-to` path delivered nothing in
 * 75 seconds while `report-uri` delivered every violation. Every current
 * browser still sends `report-uri` reports.
 */
const API_REPORT_URL = `${CSP_REPORT_PATH}/api`;

// The OG shells are the only HTML documents this server emits; they carry an
// <img> (same-origin render or a legacy R2/Cloudinary/GCS CDN URL) and NO
// <script>/<style>, so images are the only subresource the CSP must permit.
// (CORP for the images those shells reference is set on the image responses
// themselves via setPublicCors, not here.)
const OG_SHELL_PATTERN = /^\/api\/og\//;

/** The enforced header every class uses (launch Phase 15, increment 3d). */
const CSP_HEADER = "Content-Security-Policy";

/** Build a route-class CSP string; the json and og classes are built once per boot (env is fixed for the process). */
function buildCsp(kind: "json" | "og" | { oauthCallbackNonce: string }, isProduction: boolean): string {
  // `base-uri` and `form-action` have NO fallback to default-src, so list them
  // explicitly. script-src/style-src/etc. inherit 'none' from default-src.
  const directives = ["default-src 'none'", "base-uri 'none'", "form-action 'none'"];
  if (typeof kind === "object") {
    // The callback page's single inline script, and nothing else: no script
    // file, no other inline script, no eval.
    directives.push(`script-src 'nonce-${kind.oauthCallbackNonce}'`);
  } else {
    // An image, video or JSON response opened directly in a tab (ImageCard's
    // "open image" does) is shown in the browser's own viewer, which styles
    // itself with inline style attributes. Without this, enforcement would
    // strip that styling and file a report on every view (measured in
    // Chromium, 2026-11-25). Style attributes run no script.
    directives.push("style-src-attr 'unsafe-inline'");
  }
  if (kind === "og") {
    // Allow the card image from self or any https CDN (legacy R2/Cloudinary/GCS)
    // plus data: for any inline preview. Crawlers ignore CSP; this only governs
    // the human `?noredirect=1` inspection view.
    directives.push("img-src 'self' https: data:");
  }
  // frame-ancestors only in production; in Replit preview the webview frames us.
  if (isProduction) directives.push("frame-ancestors 'none'");
  directives.push(`report-uri ${API_REPORT_URL}`);
  return directives.join("; ");
}

/**
 * Returns the ordered middleware chain that applies the security headers.
 * Reads the environment at call time so the app (and tests) get a policy
 * matching the current NODE_ENV / REPLIT_DEPLOYMENT / REPLIT_DEV_DOMAIN.
 */
export function securityHeaders(): RequestHandler[] {
  const isProduction = isProductionEnv();
  const cspJson = buildCsp("json", isProduction);
  const cspOg = buildCsp("og", isProduction);

  const base = helmet({
    // We emit CSP ourselves (enforced, route-class aware) below.
    contentSecurityPolicy: false,
    // Disabled deliberately — see file header (OAuth popup opener; low value here).
    crossOriginOpenerPolicy: false,
    // Default `same-origin`; overridden to cross-origin for public assets below.
    crossOriginResourcePolicy: { policy: "same-origin" },
    // Never require COEP (helmet default is already off) — would break embeds.
    crossOriginEmbedderPolicy: false,
    // No HSTS from the app: Replit's front end sends the site's one header.
    // See file header.
    hsts: false,
    // DENY in production; omitted in Replit preview (webview iframe).
    frameguard: isProduction ? { action: "deny" } : false,
    referrerPolicy: { policy: "no-referrer" },
  });

  const perRoute: RequestHandler = (req: Request, res, next) => {
    // CORP is intentionally NOT set here — it's decided by visibility in
    // setPublicCors() (see file header). helmet's `same-origin` default stands
    // for everything until a route confirms the response is public.
    res.setHeader(CSP_HEADER, OG_SHELL_PATTERN.test(req.path) ? cspOg : cspJson);
    next();
  };

  return [base, perRoute];
}

/**
 * Replaces this response's policy with the OAuth popup callback's (launch
 * Phase 15, increment 3d) and returns the nonce its inline script must carry.
 * The nonce is fresh per response, 128 bits from the CSPRNG, so a script
 * injected into the page could not guess it. Called only by the popup branch
 * of the OAuth callback (routes/auth.ts), the one response this server sends
 * that runs script.
 */
export function setOAuthCallbackCsp(res: Response): string {
  const nonce = randomBytes(16).toString("base64");
  res.setHeader(CSP_HEADER, buildCsp({ oauthCallbackNonce: nonce }, isProductionEnv()));
  return nonce;
}
