/**
 * @purpose Serves the built web app (dist/public) in the published deployment from a process of our own instead of Replit's static service, so increment 3 of launch Phase 14 can send a visitor on Replit's own address to overhype.me, where Cloudflare's country rule applies (plan PLAN_PHASE14_COMPLIANCE.md, the feasibility step; scope as slimmed by David, Q20, 2026-11-19).
 * @subsystem public-site
 *
 * It reproduces what the static service did (measured 2026-11-18 on the
 * Replit hostname): a file under dist/public is answered as itself with
 * `cache-control: private`, and every other GET is answered with index.html
 * so in-app navigation works. One deliberate difference: a missing file under
 * /assets/ or /fonts/ is a 404, not index.html served as a script.
 *
 * In the published deployment a request addressed to a Replit hostname
 * (`*.replit.app`) is sent to the canonical host, so an ordinary visitor
 * never reaches the app around Cloudflare. It is an address check, not a
 * proof: a deliberate visitor can still go around Cloudflare, as a VPN goes
 * around any country rule (David, Q20: a shared secret with Cloudflare is a
 * hardening item before Full US launch). The health path is answered first.
 *
 * Browser protections (launch Phase 15, increment 3a): every response carries
 * `X-Content-Type-Options: nosniff` and a referrer policy; in the published
 * deployment it also refuses to be framed (`X-Frame-Options: DENY` and
 * `frame-ancestors 'none'`), which the workspace preview, a Replit iframe
 * running Vite, never reaches. Every HTML page carries the web app's Content
 * Security Policy, **enforced** (launch Phase 15, increment 3f, after a
 * report-only window of deployed traffic from 2026-11-26), and still reporting
 * every violation to the API's collector (`/api/csp-report/web`,
 * artifacts/api-server/src/lib/cspReport.ts), so a page the policy breaks is
 * seen, not only felt.
 *
 * Settings (docs/plans/PLAN_AWS_HOSTING.md, *One image, four roles*): one
 * build runs on every site, so what differs between sites is written into
 * index.html as it is served: `APP_ENVIRONMENT` and the public identifiers in
 * SERVED_SETTINGS. The policy's hash is taken from the page as sent.
 *
 * Caching (Issue #596, Phase One): a file under /assets/ whose name carries
 * Vite's content hash (`index-WhbB9sA6.js`) is cached by the browser for a
 * year as immutable — its name changes whenever its bytes do. Everything else,
 * index.html above all, stays `private` with no lifetime, so a new build is
 * picked up on the next page load. Google's front end rewrites `public` to
 * `private` on the way out, which keeps shared caches away but does not stop
 * a browser honouring max-age and immutable (measured 2026-08-29). These
 * files carry no X-Origin-Cache-Control: edge-caching them is #596's
 * deferred Phase Three, so the worker treats them as private.
 *
 * Node built-ins and one plain JavaScript file (`@workspace/app-environment`),
 * and no build step: the published run command starts it directly, so it
 * depends on nothing the API's build produces. The
 * workspace preview is unchanged: development still runs Vite.
 */
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { pipeline } from "node:stream";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appEnvironment, isHostedEnv, isOpenSite, isProductionEnv } from "@workspace/app-environment";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** The platform's start-up health check (artifact.toml); answered before the host check, whatever address the platform uses. */
const HEALTH_PATH = "/__health";

/** Replit's own published hostnames; a request addressed to one is sent to the canonical host. */
const REPLIT_HOST = /\.replit\.app$/;

/** The explanation page Cloudflare's country rule sends a refused visitor to; a script-free file in the build. Same path as the API's lib/geography.ts. */
const EXPLANATION_PATH = "/unavailable";
const EXPLANATION_FILE = "/unavailable.html";

/** The standalone unsubscribe page (launch Phase 12): served outside the app, like the explanation page. Same path as the API's lib/emailLinks.ts. */
const UNSUBSCRIBE_PATH = "/unsubscribe";
const UNSUBSCRIBE_FILE = "/unsubscribe.html";
const INVITE_BLOCK_PATH = "/stop-invites";
const INVITE_BLOCK_FILE = "/stop-invites.html";
/** Sign in as a member's Allow and Stop link pages (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): one standalone file serves both. Same paths as the API's lib/supportViewing.ts. */
const SUPPORT_ACCESS_PATHS = new Set(["/support-access/allow", "/support-access/stop"]);
const SUPPORT_ACCESS_FILE = "/support-access.html";

/** Cache-Control for a content-hashed build file; matches CACHE.STATIC_IMMUTABLE in the API's lib/cacheHeaders.ts. */
export const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

/** A Vite build file: under /assets/, named `<name>-<8-character hash>.<ext>`. */
const HASHED_ASSET = /^\/assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/;

/** True when the path names a content-hashed build file, safe to cache forever. */
export function isHashedAsset(urlPath) {
  return HASHED_ASSET.test(urlPath);
}

/** Paths whose missing files answer 404 rather than the app's page. */
const FILE_ONLY_PREFIXES = ["/assets/", "/fonts/"];

/**
 * Where the web policy reports: the API's collector, same-origin; must match
 * CSP_REPORT_PATH in the API's lib/cspReport.ts (this file imports nothing
 * from the API, by design). `report-uri`
 * only, for the reason given in the API's lib/securityHeaders.ts (Chromium
 * ignores it when `report-to` is present, and `report-to` was not seen to
 * deliver).
 */
export const WEB_REPORT_URL = "/api/csp-report/web";

/**
 * The third-party origins the app loads from, by what it loads. Each is named
 * in src/ (or index.html): Turnstile (sign-up), Google Analytics 4 and
 * PostHog (src/lib/analytics.ts), Sentry (src/lib/sentry.ts, DSN host
 * supplied by SERVED_SETTINGS), AdSense (index.html, only with a publisher
 * id), Stripe (src/components/checkout/StripeCheckoutForm.tsx: Stripe.js and
 * its embedded form, loaded on /checkout only; PLAN_OWN_CHECKOUT_PAGE.md,
 * Phase 2: Stripe.js and the form's frame on js.stripe.com, and nothing
 * else — measured 2026-12-15 by paying sandbox sessions through the real
 * form, bank verification included, on the built site under this policy with
 * no report; the form's own calls and the bank's challenge run inside Stripe's
 * frames, under Stripe's policy). Anything missing here is blocked in the browser and shows up as a
 * report; a new third-party host is added here, in the same change that
 * starts loading it.
 */
const THIRD_PARTY = {
  script: [
    "https://challenges.cloudflare.com",
    "https://www.googletagmanager.com",
    "https://us-assets.i.posthog.com",
    "https://pagead2.googlesyndication.com",
    "https://js.stripe.com",
  ],
  connect: [
    "https://us.i.posthog.com",
    "https://us-assets.i.posthog.com",
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
    // Google Analytics 4 also sends its hits to www.google.com/g/collect
    // (measured under the enforced policy, increment 3f: every page view on
    // the built site was blocked there until this host was named).
    "https://www.google.com",
    "https://www.googletagmanager.com",
    "https://*.ingest.sentry.io",
    "https://*.ingest.us.sentry.io",
    "https://pagead2.googlesyndication.com",
  ],
  frame: [
    "https://challenges.cloudflare.com",
    "https://googleads.g.doubleclick.net",
    "https://tpc.googlesyndication.com",
    "https://www.google.com",
    "https://js.stripe.com",
  ],
};

/** The `'sha256-…'` source for every inline script in an HTML document, so the policy admits exactly the scripts the build shipped. */
export function inlineScriptHashes(html) {
  const hashes = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)) {
    if (/\bsrc\s*=/i.test(match[1])) continue;
    hashes.push(`'sha256-${createHash("sha256").update(match[2], "utf8").digest("base64")}'`);
  }
  return hashes;
}

/** The web app's Content Security Policy for one HTML document. */
export function buildWebCsp({ scriptHashes = [], denyFraming = false } = {}) {
  const directives = [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes, ...THIRD_PARTY.script].join(" "),
    // React and the UI kit set style attributes, which only 'unsafe-inline' admits.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    ["connect-src 'self'", ...THIRD_PARTY.connect].join(" "),
    ["frame-src", ...THIRD_PARTY.frame].join(" "),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  if (denyFraming) directives.push("frame-ancestors 'none'");
  directives.push(`report-uri ${WEB_REPORT_URL}`);
  return directives.join("; ");
}

/** The headers every response carries; framing is refused only where nothing legitimate frames the app. */
function baseHeaders(denyFraming) {
  const headers = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  };
  if (denyFraming) headers["x-frame-options"] = "DENY";
  return headers;
}

/** The public identifiers the page may be given (src/lib/appSettings.ts reads them): every one is visible to a visitor, and nothing else is ever sent. */
export const SERVED_SETTINGS = [
  "VITE_ADSENSE_PUBLISHER_ID",
  "VITE_ADSENSE_SLOT_FACT_FOOTER",
  "VITE_ADSENSE_SLOT_LEADERBOARD",
  "VITE_DROP_DEBUG_EVENTS",
  "VITE_GA_MEASUREMENT_ID",
  "VITE_POSTHOG_KEY",
  "VITE_SENTRY_DSN",
  "VITE_TURNSTILE_SITE_KEY",
];

/** The settings a page served in `env` carries. */
export function servedSettings(env) {
  const settings = { APP_ENVIRONMENT: appEnvironment(env) };
  for (const name of SERVED_SETTINGS) if ((env[name] ?? "").trim() !== "") settings[name] = env[name].trim();
  return settings;
}

const SETTINGS_SCRIPT = '<script id="app-settings">window.__APP_SETTINGS__ = {};</script>';

/** `html` with `settings` in its settings script; a page without that script is sent as it is. */
function withSettings(html, settings) {
  // `<` escaped, so no value can close the script.
  const json = JSON.stringify(settings).replaceAll("<", "\\u003c");
  return html.replace(SETTINGS_SCRIPT, () => `<script id="app-settings">window.__APP_SETTINGS__ = ${json};</script>`);
}

/** The finished page and its policy per HTML file, rebuilt only when the file changes. */
function htmlPages({ denyFraming, settings }) {
  const cache = new Map();
  return (file, stat) => {
    const cached = cache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
    const html = withSettings(readFileSync(file, "utf8"), settings);
    const page = {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      body: Buffer.from(html, "utf8"),
      policy: buildWebCsp({ scriptHashes: inlineScriptHashes(html), denyFraming }),
    };
    cache.set(file, page);
    return page;
  };
}

function fileAt(root, urlPath) {
  const resolved = path.resolve(root, `.${urlPath}`);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  try {
    const stat = statSync(resolved);
    return stat.isFile() ? { file: resolved, stat } : null;
  } catch {
    return null;
  }
}

function send(req, res, { file, stat }, base, htmlPage, cacheControl = "private") {
  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers = {
    ...base,
    "content-type": contentType,
    "content-length": stat.size,
    "cache-control": cacheControl,
    "last-modified": stat.mtime.toUTCString(),
  };
  if (contentType.startsWith("text/html")) {
    const page = htmlPage(file, stat);
    res.writeHead(200, { ...headers, "content-length": page.body.length, "content-security-policy": page.policy });
    return res.end(req.method === "HEAD" ? undefined : page.body);
  }
  // A typeface is public and carries no credentials: any origin may read one.
  // Stripe's checkout form draws in its own frame and fetches our self-hosted
  // Inter from there (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2), so no request leaves
  // for a typeface and the form still sets in the site's font.
  if (contentType.startsWith("font/")) headers["access-control-allow-origin"] = "*";
  res.writeHead(200, headers);
  if (req.method === "HEAD") return res.end();
  // pipeline, not pipe: when the visitor goes away mid-download, pipe leaves
  // the file open for the life of the process; pipeline closes it.
  pipeline(createReadStream(file), res, () => {});
}

/** True when the request is addressed to one of Replit's own hostnames rather than the canonical one. */
export function onReplitHost(req) {
  const host = String(req.headers.host ?? "").toLowerCase().split(":")[0];
  return REPLIT_HOST.test(host);
}

/**
 * The request handler for a built app at `root` (an absolute directory).
 * When `options.redirectReplitHost` is true (the published deployment), a
 * request on a Replit hostname is sent to `options.canonicalOrigin`.
 */
export function createHandler(root, options = {}) {
  const absoluteRoot = path.resolve(root);
  const { redirectReplitHost = false, canonicalOrigin = "https://overhype.me", denyFraming = false, settings = {} } = options;
  const htmlPage = htmlPages({ denyFraming, settings });
  const base = baseHeaders(denyFraming);
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...base, allow: "GET, HEAD" });
      return res.end();
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://local").pathname);
    } catch {
      res.writeHead(400, base);
      return res.end();
    }
    if (urlPath === HEALTH_PATH) {
      res.writeHead(200, { ...base, "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return res.end("ok");
    }
    if (redirectReplitHost && onReplitHost(req)) {
      // Plain concatenation, never new URL(req.url, origin): a target such as
      // //evil.example would then replace the host (an open redirect).
      res.writeHead(308, { ...base, location: canonicalOrigin + (req.url ?? "/"), "cache-control": "no-store" });
      return res.end();
    }
    if (urlPath === EXPLANATION_PATH) {
      const page = fileAt(absoluteRoot, EXPLANATION_FILE);
      if (page) return send(req, res, page, base, htmlPage);
    }
    if (urlPath === UNSUBSCRIBE_PATH || urlPath === INVITE_BLOCK_PATH || SUPPORT_ACCESS_PATHS.has(urlPath)) {
      const page = fileAt(absoluteRoot, urlPath === UNSUBSCRIBE_PATH ? UNSUBSCRIBE_FILE : urlPath === INVITE_BLOCK_PATH ? INVITE_BLOCK_FILE : SUPPORT_ACCESS_FILE);
      // No caching: the page is tiny, and an old copy must never outlive a fix.
      if (page) return send(req, res, page, base, htmlPage, "no-store");
    }
    const hit = urlPath.endsWith("/") ? null : fileAt(absoluteRoot, urlPath);
    if (hit) return send(req, res, hit, base, htmlPage, isHashedAsset(urlPath) ? IMMUTABLE_CACHE : "private");
    if (FILE_ONLY_PREFIXES.some((p) => urlPath.startsWith(p))) {
      res.writeHead(404, { ...base, "content-type": "text/plain; charset=utf-8", "cache-control": "private" });
      return res.end("Not found");
    }
    const index = fileAt(absoluteRoot, "/index.html");
    if (!index) {
      res.writeHead(503, { ...base, "content-type": "text/plain; charset=utf-8" });
      return res.end("The app has not been built");
    }
    return send(req, res, index, base, htmlPage);
  };
}

/**
 * How long an idle connection stays open. Node's default is five seconds, and a
 * client that reuses connections can send its next request just as the server
 * closes one: the request is reset, not answered (Issue #2200). Google's load
 * balancer, which fronts the published site, keeps a connection for ten
 * minutes, so this is longer: the side that sends requests closes first. The
 * API's twin is `artifacts/api-server/src/lib/httpKeepAlive.ts`.
 */
export const KEEP_ALIVE_TIMEOUT_MS = 620_000;

/** The HTTP server this app is served from, published or in the browser suites. */
export function createSiteServer(listener) {
  return createServer({ keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS }, listener);
}

/** What the `web` role cannot do its work without, by environment; the API's roles have theirs in lib/processRole.ts. */
function missingSettings(env) {
  const needed = ["APP_ENVIRONMENT", "PORT"];
  if (isHostedEnv(env)) needed.push("SITE_BASE_URL");
  // Without its site key the page shows Cloudflare's always-pass test widget, whose tokens the API refuses.
  if (isOpenSite(env)) needed.push("VITE_TURNSTILE_SITE_KEY");
  return needed.filter((name) => (env[name] ?? "").trim() === "");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Started as the image's `web` role, it has everything it needs or says what is missing.
  if (process.argv[2] === "web") {
    const missing = missingSettings(process.env);
    if (missing.length > 0) throw new Error(`[start] the web role cannot start without: ${missing.join(", ")}`);
  }
  const root = process.env.WEB_PUBLIC_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/public");
  // A page without the settings script would name no site and carry no identifiers.
  if (!readFileSync(path.join(root, "index.html"), "utf8").includes(SETTINGS_SCRIPT)) throw new Error("[start] the built index.html has no app-settings script to fill in");
  const port = Number(process.env.PORT ?? 26169);
  const handler = createHandler(root, {
    // Only production has a Replit address of its own to leave.
    redirectReplitHost: isProductionEnv(),
    // A deployed site refuses framing: the workspace preview's iframe runs
    // Vite, and a run of this file anywhere else keeps the same latitude.
    denyFraming: isHostedEnv(),
    // Mirrors the API's getSiteBaseUrl() for the deployment (lib/siteUrl.ts).
    canonicalOrigin: (process.env.SITE_BASE_URL ?? "https://overhype.me").replace(/\/$/, ""),
    settings: servedSettings(process.env),
  });
  const server = createSiteServer(handler).listen(port, "0.0.0.0", () => {
    console.log(`[web] serving ${root} on 0.0.0.0:${port}`);
  });
  // As the image's first process it gets no default handling of a stop: without
  // this it would sit out the platform's whole grace period and then be killed.
  process.on("SIGTERM", () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
