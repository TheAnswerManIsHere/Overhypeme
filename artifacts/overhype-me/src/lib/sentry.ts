import * as Sentry from "@sentry/react";
import { guardFeedbackKeysWhenReady } from "./feedbackKeys";
import { scrubUrl } from "@workspace/redact";
import { appSetting, siteEnvironment } from "./appSettings";

const dsn = appSetting("VITE_SENTRY_DSN");
const environment = siteEnvironment();
// Release name is injected at build time by vite.config.ts (which derives it
// from REPLIT_DEPLOYMENT_ID / REPLIT_GIT_COMMIT_SHA). The same value is passed
// to the source-map upload plugin so events and maps land under the same
// release in Sentry — that's what makes stack traces symbolicate correctly.
const release = (import.meta.env.VITE_SENTRY_RELEASE as string | undefined) ?? "dev";

// One-shot flag: set before throwing a deliberate test error so that only
// the very next captured event is tagged and dropped. Resets after use,
// so no subsequent unrelated errors are affected.
let _debugTestPending = false;

/**
 * The member as error monitoring sees them: the account id and nothing else.
 * No email or name leaves the browser for monitoring (launch Phase 14,
 * increment 2), so the feedback widget no longer pre-fills them.
 */
export function sentryUserFor(user: { id?: string | null } | null | undefined): { id: string } | null {
  return user?.id ? { id: user.id } : null;
}

export function markNextEventAsDebugTest(): void {
  _debugTestPending = true;
}

function scrubSentryEvent(event: Sentry.Event): void {
  if (event.request?.cookies) delete event.request.cookies;
  if (event.request?.headers) {
    delete event.request.headers.Authorization;
    delete event.request.headers.Cookie;
    delete event.request.headers["X-Dev-Preview-Key"];
    delete event.request.headers["x-dev-preview-key"];
  }
  if (typeof event.request?.url === "string") {
    event.request.url = scrubUrl(event.request.url, window.location.origin);
  }
  if (typeof event.request?.query_string === "string") {
    event.request.query_string = scrubUrl(`?${event.request.query_string}`, window.location.origin).replace(/^\?/, "");
  }
}

/** The URL-valued attributes a span or trace may carry (the page's own address among them), scrubbed like every other URL. */
const SPAN_URL_KEYS = ["url", "url.full", "http.url", "sentry.origin.url"] as const;

function scrubUrlFields(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const key of SPAN_URL_KEYS) {
    if (typeof data[key] === "string") data[key] = scrubUrl(data[key] as string, window.location.origin);
  }
}

/**
 * The first words of a console line that an email link scanner's own script
 * writes into every page it opens; nothing of ours writes them. A scanner calls
 * itself an ordinary Chrome and drops requests midway, so its visits read as
 * broken pages nobody saw (docs/SENTRY.md, *Email link scanners*).
 */
const SCANNER_CONSOLE_LINE = "antifingerprint not defined yet";

// Set for the rest of the page's life, not read back from the event: an event
// carries only the newest breadcrumbs, and the scanner's line is the first.
let _scannerVisit = false;

let monitoringStarted = false;

/**
 * Starts error monitoring, once. Called only from `startTelemetry`
 * (lib/telemetry), the single point Phase 14's visitor-admission check gates.
 * No session replay: the approved scope says "Never: session replay" (launch
 * Phase 16, increment 3, Design C), and the Privacy Policy says no recordings.
 */
export function startMonitoring(): void {
  if (monitoringStarted) return;
  monitoringStarted = true;
  Sentry.init({
    dsn,
    environment,
    release,
    tracesSampleRate: environment === "production" ? 0.1 : 1.0,
    sendDefaultPii: false,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.feedbackIntegration({
        colorScheme: "system",
      }),
    ],
    // Same-origin-only: propagate trace headers to relative /api/ paths only.
    // We never want to send tracing headers to third-party domains (Stripe,
    // Resend, fal.ai, etc.) — that would leak our trace IDs and trip CORS.
    tracePropagationTargets: [/^\/api\//],
    beforeSend(event) {
      if (_scannerVisit) return null;
      if (_debugTestPending) {
        _debugTestPending = false;
        event.tags = { ...event.tags, debug: "sentry-test" };
        if (appSetting("VITE_DROP_DEBUG_EVENTS") === "true") {
          return null;
        }
      }
      scrubSentryEvent(event);
      return event;
    },
    beforeSendTransaction(event) {
      scrubSentryEvent(event);
      scrubUrlFields(event.contexts?.trace?.data as Record<string, unknown> | undefined);
      for (const span of event.spans ?? []) scrubUrlFields(span.data as Record<string, unknown> | undefined);
      return event;
    },
    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.category === "console" && breadcrumb.message?.startsWith(SCANNER_CONSOLE_LINE)) _scannerVisit = true;
      if (breadcrumb.data?.url && typeof breadcrumb.data.url === "string") {
        breadcrumb.data.url = scrubUrl(breadcrumb.data.url, window.location.origin);
      }
      if (breadcrumb.data?.from && typeof breadcrumb.data.from === "string") {
        breadcrumb.data.from = scrubUrl(breadcrumb.data.from, window.location.origin);
      }
      if (breadcrumb.data?.to && typeof breadcrumb.data.to === "string") {
        breadcrumb.data.to = scrubUrl(breadcrumb.data.to, window.location.origin);
      }
      return breadcrumb;
    },
  });

  // Keys typed in the Report a Bug form stay in it (lib/feedbackKeys.ts).
  if (dsn) guardFeedbackKeysWhenReady();

  if (!dsn) {
    // eslint-disable-next-line no-console
    console.log("[sentry] VITE_SENTRY_DSN not set — error reporting disabled");
  }
}

export { Sentry };
