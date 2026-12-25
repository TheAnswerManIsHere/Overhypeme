import express, { type Express, type Request, type Response, type NextFunction } from "express";
import { costContextMiddleware } from "./lib/costLedger/context";
import { aiPauseResponseMiddleware } from "./lib/costLedger/pauseResponses";
// Registers the cost record's pricer with its seam (see costLedger/pricing.ts).
import "./lib/costLedger/pricing";
import crypto from "crypto";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import * as Sentry from "@sentry/node";
import { scrubObject, scrubUrl } from "@workspace/redact";
import router from "./routes";
import { logger } from "./lib/logger";
import { authMiddleware } from "./middlewares/authMiddleware";
import { DEV_ADMIN_COOKIE_PATHS, devAdminCookie } from "./middlewares/devAdminCookie";
import { requireEligibleActor } from "./middlewares/requireEligibleActor";
import { readOnlyGate } from "./middlewares/readOnlyGate";
import { isReadOnly } from "./lib/readOnlyMode";
import { WebhookHandlers, failedAfterVerification } from "./lib/webhookHandlers";
import { reportOperationalAlert } from "./lib/operationalAlerts";
import { noStore } from "./lib/cacheHeaders";
import { fallbackErrorHandler } from "./lib/errorHandler";
import { SESSION_COOKIE } from "./lib/auth";
import { securityHeaders } from "./lib/securityHeaders";
import { cspReportRouter } from "./lib/cspReport";
import { createGlobalLimiter, globalLimiterLogLevel, type GlobalRateLimiterOverrides } from "./lib/rateLimit";
import { emailUnsubscribeRouter } from "./routes/emailUnsubscribe";
import { resendWebhookHandler } from "./routes/emailWebhook";
import { RESEND_WEBHOOK_PATH } from "./lib/emailWebhook";
import { healthzHandler } from "./routes/health";
import { devPreviewGate } from "./middlewares/devPreviewGate";
import { refuseSupportRequest, supportAllowListGate } from "./middlewares/supportGate";
import { supportAccessLinkRouter } from "./routes/supportAccess";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const CSRF_COOKIE = "csrf_token";
const CSRF_HEADER = "x-csrf-token";
const ORIGIN_EXEMPT_PATHS = new Set([
  "/api/stripe/webhook",
  RESEND_WEBHOOK_PATH,
  // Apple Sign In uses response_mode=form_post: Apple's servers POST the
  // authorization code from appleid.apple.com, which is not in our allowed
  // origins list. CSRF protection for this route is provided by Apple's own
  // `state` parameter (PKCE), so origin-checking here is redundant and wrong.
  "/api/callback/apple",
]);

function isOriginExempt(req: Request): boolean {
  return ORIGIN_EXEMPT_PATHS.has(req.path);
}


function parseAllowedOrigins(): Set<string> {
  const origins = new Set(
    (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  // Always allow the Replit dev-preview domain when running inside a Replit
  // environment.  REPLIT_DEV_DOMAIN is injected automatically by the platform
  // and is stable for the lifetime of a given Repl.
  if (process.env.REPLIT_DEV_DOMAIN) {
    origins.add(`https://${process.env.REPLIT_DEV_DOMAIN}`);
  }
  return origins;
}

function isCookieSessionRequest(req: Request): boolean {
  const hasSidCookie = typeof req.cookies?.[SESSION_COOKIE] === "string";
  const authHeader = req.headers["authorization"];
  const isBearer = typeof authHeader === "string" && authHeader.startsWith("Bearer ");
  return hasSidCookie && !isBearer;
}

// Public asset endpoints that social crawlers (Twitter/X, Facebook, Discord,
// Slack, iMessage) fetch when unfurling links. These responses MUST NOT
// carry a Set-Cookie header — Twitter/X explicitly treats any response with
// Set-Cookie as user-specific content and refuses to use it as an OG image
// (you get the small "no preview" card instead of the summary_large_image
// card). The csrf_token cookie is only needed by the SPA for double-submit
// CSRF protection on mutations; crawlers never mutate, so issuing it on
// these paths is pure breakage.
//
// Also: when a Set-Cookie header is present, Cloudflare downgrades
// `Cache-Control: public` to `private`, which makes the image uncacheable
// at the edge — a second-order disaster for OG performance.
const PUBLIC_ASSET_PATH_PATTERNS: RegExp[] = [
  /^\/api\/og\//,                  // OG shell endpoint (consumed by crawlers)
  /^\/api\/overhypes\/[^/]+\/image$/,  // Overhype image endpoint (the actual og:image)
  /^\/api\/facts\/\d+\/email-picture$/, // the Fact of the Day email's picture (mail apps' image proxies)
];

function isPublicAssetRequest(req: Request): boolean {
  if (!SAFE_METHODS.has(req.method)) return false;
  return PUBLIC_ASSET_PATH_PATTERNS.some((re) => re.test(req.path));
}

/**
 * Builds a fresh Express app instance. This is a factory rather than a
 * module-level singleton specifically so the global rate limiter can be
 * isolated per test: `createGlobalLimiter()` (called below, once per
 * `createApp()` call) constructs a fresh limiter + store every time, and
 * `limiterOverrides` lets a test inject a low ceiling without ever mutating
 * shared module state that other test files in the same shard could
 * observe. The module still exports a `default` singleton (below) built by
 * calling this once, for the production entrypoint and for existing code
 * that imports the app directly.
 */
export function createApp(options: { limiterOverrides?: GlobalRateLimiterOverrides } = {}): Express {
  const app: Express = express();

  // Trust the Replit / cloud proxy — required so req.secure is true and
  // SameSite=None; Secure cookies are correctly accepted by Express.
  app.set("trust proxy", 1);

  // Application security headers (C5). Mounted first so EVERY response — including
  // the Stripe webhook, /api/config, and error responses — carries the baseline
  // headers. CSP is enforced per route class and the frame/HSTS policy is env-aware; see
  // lib/securityHeaders.ts for the full rationale.
  app.disable("x-powered-by");
  app.use(...securityHeaders());

  // pino-http calls `logger.info()` on response finish. If the pino-pretty
  // transport worker has exited, that write would throw synchronously and kill
  // the response lifecycle. The `logger` exported from ./lib/logger is already
  // wrapped to swallow such errors, but we still wrap the request-logger
  // middleware itself so that any synchronous throw from pino-http or our
  // custom serializers (e.g. scrubUrl/scrubObject choking on an exotic body)
  // can never bubble out and crash the process.
  const requestLogger = pinoHttp({
    logger,
    // See globalLimiterLogLevel's doc comment (lib/rateLimit.ts) for why this
    // is needed on top of the limiter's own throttled log line.
    customLogLevel: (_req, res) => globalLimiterLogLevel(res),
    serializers: {
      req(req) {
        try {
          return {
            id: req.id,
            method: req.method,
            url: req.url != null ? scrubUrl(req.url) : req.url,
            body: Buffer.isBuffer(req.raw?.body) ? "[Buffer]" : scrubObject(req.raw?.body),
          };
        } catch {
          return { id: req.id, method: req.method };
        }
      },
      res(res) {
        try {
          return { statusCode: res.statusCode };
        } catch {
          return {};
        }
      },
    },
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    try {
      requestLogger(req, res, next);
    } catch (err) {
      // Transport dead or some other logging-pipeline failure. Swallow so the
      // request can still be served; the safe logger has already written the
      // error to stderr. Note: this only catches synchronous setup-time
      // throws from pino-http itself. Throws from the response-finish hook
      // (`onResFinished` -> `logger.info`) are caught upstream by the safe
      // logger Proxy in ./lib/logger.
      try {
        process.stderr.write(
          JSON.stringify({
            level: 50,
            time: Date.now(),
            pid: process.pid,
            msg: "request logger middleware failed (transport may have exited)",
            err: err instanceof Error
              ? { type: err.name, message: err.message }
              : { type: typeof err, message: String(err) },
          }) + "\n",
        );
      } catch {
        // Nothing more we can do.
      }
      next();
    }
  });

  // Sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5,
  // rule 2): a request presenting a support credential is served only by a
  // route on the allow-list of verified reads, whatever its method. Mounted
  // here, where requests are first received, so it stands ahead of every
  // route, the ones mounted before ordinary authentication included (the
  // Stripe and Resend webhooks, the unsubscribe and support-access links,
  // the CSP report collector, healthz). It reads only the header and the
  // path; the credential itself is checked in the auth middleware.
  app.use(supportAllowListGate);

  // The dev preview key's unlock call (launch Phase 14, increment 3): ahead of
  // the origin and CSRF checks, since its fetch carries no CSRF header. The
  // key itself guards only the dev admin shortcut, checked in its handler
  // (routes/localAuth.ts). No-op in the published deployment.
  app.use(devPreviewGate());

  // Stripe webhook MUST be registered BEFORE express.json() to get raw Buffer
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
      const signature = req.headers["stripe-signature"];
      if (!signature) { res.status(400).json({ error: "Missing stripe-signature" }); return; }
      const sig = Array.isArray(signature) ? signature[0] : signature;
      try {
        await WebhookHandlers.processWebhook(req.body as Buffer, sig);
        res.status(200).json({ received: true });
      } catch (err) {
        logger.error({ err }, "Stripe webhook error");
        // Launch Phase 16: until now this failure reached nobody (the 400 is
        // Stripe's to retry). Reported without a database write; the response
        // and the processing are unchanged. Only a failure after the delivery
        // was verified as Stripe's is reported (lib/webhookHandlers.ts).
        if (failedAfterVerification(err)) {
          reportOperationalAlert("payment_webhook_failed", { error: (err instanceof Error ? err.name : "non-error").slice(0, 60) });
        }
        res.status(400).json({ error: "Webhook processing error" });
      }
    },
  );

  const allowedOrigins = parseAllowedOrigins();
  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
  }));

  // `/api/healthz` is RE-REGISTERED here, immediately after cors() and before
  // the parser/auth chain — and the global rate limiter is mounted right after
  // it. Exempting healthz from the limiter does not make its request path
  // cheap on its own: the parser/auth chain below still runs cookie parsing
  // and authMiddleware for any OTHER exempt-adjacent request, and any caller
  // could otherwise force a session lookup even on a path meant to be free.
  // Registering the real handler this early, ahead of that chain, is what
  // actually makes the exemption honest. This imports the canonical
  // `healthzHandler` (routes/health.ts) rather than redefining one, so there
  // is exactly one implementation.
  app.get("/api/healthz", healthzHandler);
  app.head("/api/healthz", healthzHandler);

  // Coarse, API-wide rate-limiting backstop — satisfies CodeQL's
  // js/missing-rate-limiting check, which only recognizes specific packages
  // (this one) rather than this repo's existing DB-backed limiters. See
  // lib/rateLimit.ts's createGlobalLimiter for the ceiling, exemptions, and
  // store. Mounted early enough that a rejected request never pays for body
  // parsing, CSRF, or authMiddleware's DB session lookup, but late enough
  // that its 429 carries correct CORS headers (cors() already ran above).
  // Direct-passed to app.use(), not wrapped — CodeQL's query is
  // pattern-sensitive on this exact shape.
  const globalLimiter = createGlobalLimiter(options.limiterOverrides);
  app.use("/api", globalLimiter);

  // The CSP report collector (launch Phase 15, increment 3b): a browser posts
  // its own violation report, with no CSRF header and no reason to carry a
  // session, so it sits ahead of the cookie parser, the body parsers, the
  // origin and CSRF checks and the auth chain. It reads only the two report
  // media types, caps the body and has its own per-address limit; see
  // lib/cspReport.ts.
  app.use(cspReportRouter());

  // The unsubscribe token endpoints (launch Phase 12, increment 1): the token
  // is the whole authority, so they sit ahead of the cookie parser, the CSRF
  // and origin checks, the auth chain, the verified-actor gate and the
  // read-only gate — a member held at a sign-in step, suspended, or reading
  // during a pause can still stop email. Their own parsers, limits and
  // body-scrubbing are in routes/emailUnsubscribe.ts.
  app.use("/api", emailUnsubscribeRouter());

  // The Allow and Stop links of sign in as a member (increment 5): like the
  // unsubscribe links, the token is the whole authority and a suspended
  // member can still answer, so they sit ahead of the cookie parser, the
  // CSRF and origin checks and the auth chain (routes/supportAccess.ts).
  app.use("/api", supportAccessLinkRouter());

  // Resend's bounce and complaint reports (launch Phase 12, increment 4):
  // verified on the raw body, so ahead of express.json(), and behind the
  // global limiter (PR #1506 round 1, CodeQL): an unsigned flood stops there.
  // A throttled report gets a 429, which Resend retries; it is applied once.
  app.post(RESEND_WEBHOOK_PATH, express.raw({ type: "application/json", limit: "256kb" }), resendWebhookHandler);

  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isOriginExempt(req)) return next();
    const origin = req.get("origin");
    if (!origin) return next();
    if (allowedOrigins.has(origin)) return next();

    res.status(403).json({ error: "Origin not allowed" });
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    // Skip csrf_token cookie issuance on public asset GETs — see
    // isPublicAssetRequest's comment above for why.
    if (isPublicAssetRequest(req)) return next();
    const token = req.cookies?.[CSRF_COOKIE];
    if (!token) {
      res.cookie(CSRF_COOKIE, crypto.randomUUID(), {
        httpOnly: false,
        secure: true,
        sameSite: "none",
        path: "/",
      });
    }
    next();
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method) || isOriginExempt(req)) return next();
    if (!isCookieSessionRequest(req)) return next();

    const origin = req.get("origin");
    const referer = req.get("referer");
    let source = origin ?? null;
    if (!source && referer) {
      try {
        source = new URL(referer).origin;
      } catch {
        source = null;
      }
    }
    // Only reject when an origin/referer is *present* and not in the allowlist.
    // If no origin can be determined (e.g. the Replit proxy strips the header),
    // we fall through to the double-submit cookie token check, which is the
    // primary CSRF defence and is sufficient on its own.
    if (source && !allowedOrigins.has(source)) {
      res.status(403).json({ error: "Origin not allowed" });
      return;
    }

    const csrfCookie = req.cookies?.[CSRF_COOKIE];
    const csrfHeader = req.get(CSRF_HEADER);
    if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
      res.status(403).json({ error: "Invalid CSRF token" });
      return;
    }

    next();
  });
  app.use(authMiddleware);
  // Development only: a page signed in by the dev shortcut's token gets the
  // matching cookie back, so its private pictures load too.
  app.use(DEV_ADMIN_COOKIE_PATHS, devAdminCookie);
  // A support credential the auth middleware refused (invalid, ended,
  // expired) is answered here, before any route (increment 5, rule 1).
  app.use(refuseSupportRequest);
  // The verified-actor gate (launch Phase 5, plan S1): a signed-in account
  // that is not yet eligible cannot write, except through the routes its state
  // allows. After authMiddleware, which sets req.user.eligibility.
  app.use(requireEligibleActor);
  // Read-only mode (launch Phase 16, increment 4): while the switch is on, a
  // visitor's or member's own writes are refused with READ_ONLY_MODE. After
  // the body parsers (a name-only profile save is read from the body), and
  // after the Stripe webhook, which is registered above everything.
  app.use(readOnlyGate);

  // The cost record's initiator and default kind (launch Phase 11).
  app.use(costContextMiddleware());
  // A request that met the AI pause and answers with a server error says so (launch Phase 11, increment 4).
  app.use(aiPauseResponseMiddleware());

  // Attach the authenticated user (id only — no PII) to the per-request Sentry
  // isolation scope so every reported error/transaction in this request can be
  // filtered by user. Using the isolation scope (not setUser on the global scope)
  // ensures concurrent requests don't leak each other's user context.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const scope = Sentry.getIsolationScope();
    // A support viewing is never the member's own activity (increment 5, rule 6).
    if (req.user?.id && !req.supportViewing) {
      scope.setUser({ id: req.user.id });
    } else {
      scope.setUser(null);
    }
    next();
  });

  // Ensure auth, admin, mutation, and webhook routes are never cached
  app.use([
    "/api/auth",
    "/api/login",
    "/api/logout",
    "/api/callback",
    "/api/admin",
    "/api/stripe/checkout",
    "/api/stripe/credit-pack/checkout",
    "/api/stripe/portal",
    "/api/stripe/subscription",
    "/api/stripe/webhook",
    RESEND_WEBHOOK_PATH,
    "/api/share",
    "/api/storage/uploads",
    "/api/storage/upload-avatar",
    "/api/storage/upload-overhype",
    "/api/storage/prepare-heic",
  ], noStore);

  // Public config endpoint — registered BEFORE the main router so nothing can intercept it
  app.get("/api/config", async (_req, res) => {
    try {
      const { getPublicConfig } = await import("./lib/adminConfig");
      const config = await getPublicConfig();
      // The site-wide notice. A server that has never confirmed the switch
      // refuses writes (isReadOnly answers true), and says so here too.
      res.json({ ...config, readOnlyMode: await isReadOnly() });
    } catch {
      res.json({});
    }
  });

  app.use("/api", router);

  // Sentry's express error handler — must be registered AFTER all routes/middleware.
  // Captures any error thrown in a route handler (including async handlers in Express 5)
  // and forwards it to Sentry before passing to the next error handler.
  Sentry.setupExpressErrorHandler(app);

  // Final fallback error handler — returns a clean JSON 500 instead of leaking
  // HTML stack traces. Sentry has already captured the error by this point.
  // Any structured details attached to the error (which may echo request body
  // data) are passed through scrubObject so that passwords, tokens, and other
  // PII are never returned to the client verbatim.
  app.use(fallbackErrorHandler);

  return app;
}

// Deliberately NO default-exported singleton here (round-18 Codex finding).
// `export default createApp();` would evaluate `createApp()` as a side
// effect of merely IMPORTING this module — including importing only the
// named `createApp` export — since ES module evaluation runs the whole file
// regardless of which binding a consumer asks for. A test file that imports
// `createApp` before another test file's `beforeEach` has set an env var
// like `ALLOWED_ORIGINS` would silently freeze that env state into a
// singleton the second file then reuses. Callers that want a ready-made app
// call `createApp()` themselves: the production entrypoint (`index.ts`) and
// `csrf.integration.test.ts`'s `getApp()` both do.
