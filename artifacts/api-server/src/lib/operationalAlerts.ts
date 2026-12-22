/**
 * @purpose Report a failure that throws nothing to Sentry, where an alert rule turns it into a push on David's phone.
 * @subsystem operations
 *
 * Launch Phase 16 (Issue #1029; plan `docs/plans/PLAN_PHASE16_ANALYTICS_OPERATIONS.md`,
 * design A, "detector kind 2"). Every report carries the tag `alert_source`,
 * and the Sentry rule "Phone: operational alert" fires on any production event
 * that has it. Each source has its own fingerprint, so each is one Sentry
 * issue whose history is the alert history (no alert table: decision taken
 * on the plan's recommendation).
 *
 * Two rules hold for every caller, and this module is where they are kept:
 *  - **No database write is on this path.** The failure being reported may be
 *    the database itself.
 *  - **It never throws and never waits.** A report that fails is logged and
 *    dropped; the work being reported on carries on unaffected.
 *
 * Repeats of one source are throttled by the Sentry rule (one push per five
 * minutes per source), not here: an in-process cooldown would not be shared
 * across autoscaled servers.
 */
import * as Sentry from "@sentry/node";
import { logger } from "./logger";

/**
 * Every source of an operational alert, defined once: its title (the push
 * body, and how the Operations page recognises the incident), its label on
 * that page, and its Sentry level. One Sentry issue per source.
 */
const SOURCES = {
  test: { title: "Test alert from the Operations page", label: "Test alert", level: "error" },
  job_failed: { title: "A background job failed for good", label: "Job failed", level: "error" },
  job_interrupted: { title: "A background job was interrupted and resumed", label: "Job interrupted", level: "warning" },
  payment_webhook_failed: { title: "A Stripe webhook could not be processed", label: "Payment webhook", level: "error" },
  unrecorded_spend: { title: "Spend could not be recorded after a paid call", label: "Spend not recorded", level: "error" },
  cost_source_unread: { title: "A bill or revenue source has not been read for two days", label: "Bill not read", level: "error" },
  ai_tripwire: { title: "AI paused for everyone, site read-only: the day's uncovered AI spending passed its figure", label: "AI paused (tripwire)", level: "error" },
  // Issue #2071: the day's uncovered AI spending passed $25. AI keeps running.
  ai_spend_site_warning: { title: "The site's uncovered AI spending passed $25 in a day", label: "AI spending (site)", level: "error" },
  // One account's day: $5 (nothing stops), and its stop. One Sentry issue per account and day.
  ai_spend_account_warning: { title: "One account's AI spending reached $5 in a day", label: "AI spending (one account)", level: "error" },
  ai_spend_account_stop: { title: "One account's new AI work is stopped until tomorrow (UTC): it reached its daily figure", label: "AI stopped (one account)", level: "error" },
  photo_check_failing: { title: "The photo check that decides every upload keeps failing", label: "Photo check failing", level: "error" },
  audit_boundary: { title: "The safety ledger's database protection is not in place", label: "Audit boundary", level: "error" },
  // Launch Phase 9, increment 2: an intimate-image or involves-a-minor report
  // (and its re-alerts at 24 and 40 hours while unresolved), and a report
  // whose material could not yet be preserved or handed to child safety.
  urgent_report: { title: "An urgent report needs you: an intimate image or a minor", label: "Urgent report", level: "error" },
  // Launch Phase 10, increment 4: the automatic check against Stripe found
  // payment mismatches it could not fix, or could not read Stripe.
  stripe_check: { title: "Payment mismatches the automatic check could not fix are listed on admin Billing", label: "Payment check", level: "error" },
  // #1635: an identical copy of a picture under an upheld intimate-image
  // report arrived and was hidden at once (Q21: 1); the report links it.
  known_copy_arrived: { title: "A copy of an upheld intimate image was uploaded and hidden at once", label: "Copy hidden on arrival", level: "warning" },
  report_attention: { title: "A report's preservation or child-safety hand-off is still pending", label: "Report pending", level: "error" },
  // Operations watch, Phase 1 (Issue #1982; PLAN_OPS_CANARY.md): the Stripe
  // delivery checks. One fixed title per environment and check, so each push
  // names both. The development heartbeat's source is raised from the
  // development environment and reaches the phone through its own Sentry
  // rule; every other source here is raised from production.
  canary_production: { title: "Production: Stripe's hourly delivery check failed", label: "Delivery check (production)", level: "error" },
  canary_development: { title: "Development: Stripe's hourly delivery check failed", label: "Delivery check (development)", level: "error" },
  canary_stopped_production: { title: "Production: Stripe's hourly delivery check has stopped running", label: "Delivery check stopped (production)", level: "error" },
  probe_stopped: { title: "Production: the outside check of the development payment address has stopped running", label: "Development probe stopped", level: "error" },
  canary_stopped_development: { title: "Development: Stripe's hourly delivery check has stopped running", label: "Delivery check stopped (development)", level: "error" },
  dev_webhook_intercepted: { title: "Development: Stripe cannot reach the payment address", label: "Development address blocked", level: "error" },
  dev_webhook_unchecked: { title: "Could not check development Stripe delivery", label: "Development not checkable", level: "error" },
  dev_uncheckable_week: { title: "Development Stripe delivery has not been checkable for seven days", label: "Development unchecked 7 days", level: "warning" },
} as const satisfies Record<string, { title: string; label: string; level: "error" | "warning" }>;

export type AlertSource = keyof typeof SOURCES;
export const ALERT_SOURCES = Object.keys(SOURCES) as AlertSource[];

export function alertTitle(source: AlertSource): string {
  return SOURCES[source].title;
}

export function alertLabel(source: AlertSource): string {
  return SOURCES[source].label;
}

/** The source whose title this is, if any. */
const SOURCE_BY_TITLE = new Map<string, AlertSource>(ALERT_SOURCES.map((s) => [SOURCES[s].title, s]));
export function alertSourceForTitle(title: string | undefined): AlertSource | null {
  return (title && SOURCE_BY_TITLE.get(title)) || null;
}

/**
 * Whether the reporter is connected to Sentry at all. False when the server
 * started with no `SENTRY_DSN_BACKEND` (instrument.ts then disables error
 * reporting): a report is accepted and silently goes nowhere. Only the
 * Operations page's test button asks; ordinary callers never wait on it.
 */
let readiness: () => boolean = () => Sentry.isEnabled();
export function alertRouteConnected(): boolean {
  try {
    return readiness();
  } catch {
    return false;
  }
}
export function __setAlertReadinessForTest(fn: (() => boolean) | null): void {
  readiness = fn ?? (() => Sentry.isEnabled());
}

/** The capture function, swappable in tests. */
type Capture = (message: string, context: Parameters<typeof Sentry.captureMessage>[1]) => unknown;
let capture: Capture = (message, context) => Sentry.captureMessage(message, context);

export function __setAlertCaptureForTest(fn: Capture | null): void {
  capture = fn ?? ((message, context) => Sentry.captureMessage(message, context));
}

/**
 * Report one operational failure. `detail` holds short, non-personal facts
 * (ids, queue names, counts) that help David act; never an email address,
 * a name or a payload. `incident` separates incidents of one source that must
 * not hide one another (two accounts on one day): each is its own Sentry issue.
 */
export function reportOperationalAlert(
  source: AlertSource,
  detail: Record<string, string | number | boolean | null> = {},
  incident: string[] = [],
): void {
  send(SOURCES[source].title, SOURCES[source].level, ["operational-alert", source, ...incident], { alert_source: source }, detail);
}

type Detail = Record<string, string | number | boolean | null>;

/** The one capture both reporters share: no database write, and it never throws. */
function send(title: string, level: "error" | "warning", fingerprint: string[], tags: Record<string, string>, extra: Detail): void {
  try {
    capture(title, { level, fingerprint, tags, extra });
  } catch (err) {
    logger.error({ err, fingerprint }, "[operationalAlerts] could not report to Sentry");
  }
}

/**
 * Report a diagnosis that must survive the database, without paging David
 * (launch Phase 18, increment 2: a health change the health-transition record
 * could not store). The same capture and the same two rules as an alert — no
 * database write, never throws — but no `alert_source` tag, so the phone rule
 * does not fire: the failure it describes is already the verdict's, and the
 * uptime check rings for that. One Sentry issue per `kind`.
 */
export function reportOperationalDiagnosis(kind: string, title: string, detail: Detail = {}): void {
  send(title, "warning", ["operational-diagnosis", kind], { operational_diagnosis: kind }, detail);
}
