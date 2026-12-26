/**
 * @purpose The table of delivery checks — which run where, how often, when an attempt is judged and when a silent check counts as stopped — that the scheduler, the judgement, the alert sources and the Operations block all read.
 * @subsystem operations
 *
 * Operations watch, Phase 1 (Issue #1982; plan `docs/plans/PLAN_OPS_CANARY.md`,
 * "One check table"). Two rows ship: the Stripe heartbeat, which runs in every
 * environment and proves a real Stripe-signed event arrives as a delivery, and
 * the development probe, which runs in production and knocks on the
 * development site's payment address from outside, because development
 * sleeps. Another quiet path is another row.
 */
import type { AlertSource } from "../operationalAlerts";
import { isProductionEnv } from "../env";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export type DeliveryEnvironment = "production" | "development";

/**
 * The environment a check reports as: production, or anything else. Sentry
 * tags every event from the same `APP_ENVIRONMENT` (`instrument.ts`), and the
 * phone rules route on that tag, so a check can never call itself production
 * while Sentry files its alert elsewhere, or the reverse.
 */
export function deliveryEnvironment(env: NodeJS.ProcessEnv = process.env): DeliveryEnvironment {
  return isProductionEnv(env) ? "production" : "development";
}

/**
 * True when Stripe is the in-process test double, which reaches no account:
 * no delivery exists to check. Read from the same setting the driver selection
 * reads (`stripeDriver.ts`); a value that selection would refuse stops the
 * boot before any check runs.
 */
export function stripeIsTheDouble(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.STRIPE_BACKEND ?? "").trim() === "fake-double";
}

/** One scheduled run per hour, pinned to the top of the hour: the hour is an attempt's identity. */
export const CHECK_CADENCE_MS = HOUR;
/**
 * The first look at an attempt: a delivery normally lands in seconds, and
 * development seldom stays awake for fifteen minutes. Only a pass can be
 * concluded this early.
 */
export const EARLY_LOOK_MS = 3 * MINUTE;
/** The final judgement: the payment comparison's own delivery threshold (`operationalHealth.ts`). */
export const DELIVERY_THRESHOLD_MS = 15 * MINUTE;
/** A check whose newest judgement is older than two cadences has stopped. */
export const OVERDUE_AFTER_MS = 2 * CHECK_CADENCE_MS;
/**
 * After a process starts, the time a check has to produce its first
 * judgement before silence counts as stopped: the first run (two minutes),
 * the delivery threshold, a failed run's retry, and slack. Time a development
 * app spent asleep never counts, because the reference is this start.
 */
export const WAKE_ALLOWANCE_MS = 45 * MINUTE;
/** How long development may stay uncheckable (asleep, or unreadable) before one push says so. */
export const UNCHECKABLE_PUSH_AFTER_MS = 7 * 24 * HOUR;

export type DeliveryCheckId = "stripe_heartbeat" | "dev_webhook_probe";

export interface DeliveryCheck {
  id: DeliveryCheckId;
  /** What David reads on the Operations page. */
  label: string;
  /** Whether this check runs in this process. A check that does not run here is not judged here. */
  runsHere: () => boolean;
  /** The alert raised when the check's own attempt fails, by the environment it runs in. */
  failureSource: (env: DeliveryEnvironment) => AlertSource | null;
  /** The alert raised by production's health evaluation when the check has stopped producing judgements. */
  stoppedSource: AlertSource;
  /**
   * Whose fault a failure is. "elsewhere" never makes this site's verdict
   * unhealthy: the check raises its own alert, and the uptime check's "site
   * down" is kept for this site. A check that has stopped is always this site's.
   */
  failureIsOf: "this_site" | "elsewhere";
}

export const DELIVERY_CHECKS: readonly DeliveryCheck[] = [
  {
    id: "stripe_heartbeat",
    label: "Stripe delivers a test event to this site",
    runsHere: () => !stripeIsTheDouble(),
    failureSource: (env) => (env === "production" ? "canary_production" : "canary_development"),
    stoppedSource: "canary_stopped_production",
    failureIsOf: "this_site",
  },
  {
    id: "dev_webhook_probe",
    label: "The development site's payment address answers from outside",
    runsHere: () => deliveryEnvironment() === "production" && !stripeIsTheDouble(),
    // The probe's alerts depend on what it read; see probe.ts.
    failureSource: () => null,
    stoppedSource: "probe_stopped",
    failureIsOf: "elsewhere",
  },
];

export function deliveryCheck(id: DeliveryCheckId): DeliveryCheck {
  return DELIVERY_CHECKS.find((c) => c.id === id)!;
}

/**
 * The development site the probe knocks on. `docs/ai-context/dev-site.md` is
 * its one home for people; `deliveryChecks.test.ts` holds this value equal to
 * it, so a changed address is changed in both or the build fails.
 */
export const DEV_SITE_BASE_URL = "https://1f4dceef-1d85-4176-b8e7-de6afe117cc4-00-2g4ys2kfyzqjj.spock.replit.dev";

/**
 * The Stripe accounts on which isolation from Connect platforms and installed
 * apps has been established, by a person reading each account's settings,
 * because Stripe's API lists neither. An account not named here is refused
 * before anything is created or sent on it, and the refusal is a named check
 * failure (plan, "Isolation gate, every time"). Webhook endpoints and event
 * destinations are read from Stripe on every run and are not covered here.
 */
export const ISOLATION_ESTABLISHED: Readonly<Record<string, { mode: "test"; establishedBy: string; on: string; reading: string }>> = {
  // The Development Sandbox (PR #1985, Q3: 1).
  acct_1UfOd5BYg36SqRmT: {
    mode: "test",
    establishedBy: "David",
    on: "2026-12-17",
    reading: "no installed apps and no Connect platform, read in the account's settings",
  },
  // The Production Sandbox (PR #1985, Q3: 1).
  acct_1TGbDFBoYd2wqzWn: {
    mode: "test",
    establishedBy: "David",
    on: "2026-12-17",
    reading: "no installed apps and no Connect platform, read in the account's settings",
  },
};

let isolationOverride: Readonly<Record<string, unknown>> | null = null;
/** Test seam: the accounts a test treats as established. `null` restores the real list. */
export function __setIsolationEstablishedForTests(next: Readonly<Record<string, unknown>> | null): void {
  isolationOverride = next;
}
export function isolationEstablishedFor(accountId: string): boolean {
  return Object.prototype.hasOwnProperty.call(isolationOverride ?? ISOLATION_ESTABLISHED, accountId);
}

// ─── Attempt identity ───────────────────────────────────────────────────────

/** The scheduled hour an instant belongs to, as `2026-12-17T05Z`. */
export function hourOf(at: Date): string {
  return `${at.toISOString().slice(0, 13)}Z`;
}

/** The start of the hour an attempt id names. */
export function hourStart(at: Date): Date {
  const d = new Date(at.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

/**
 * An attempt's identity: environment and scheduled hour. It is the marker
 * written to the canary customer, which exists once per account and mode, so
 * environment and hour single out one attempt; the Stripe idempotency key adds
 * the account and mode (`attemptIdempotencyKey`).
 */
export function attemptIdFor(env: DeliveryEnvironment, at: Date): string {
  return `${env}:${hourOf(at)}`;
}

/** The attempt one cadence before this one: what an unbroken episode's previous attempt was. */
export function previousAttemptId(attemptId: string): string | null {
  const m = /^(production|development):(\d{4}-\d{2}-\d{2}T\d{2})Z$/.exec(attemptId);
  if (!m) return null;
  const at = new Date(`${m[2]}:00:00Z`);
  return attemptIdFor(m[1] as DeliveryEnvironment, new Date(at.getTime() - CHECK_CADENCE_MS));
}

export function attemptIdempotencyKey(attemptId: string, accountId: string, liveMode: boolean): string {
  return `overhype-canary-attempt:${liveMode ? "live" : "test"}:${accountId}:${attemptId}`;
}

/** The canary customer's markers. It carries the app tag like every customer the app creates, and never a member id. */
export const CANARY_MARKER_KEY = "overhype_delivery_check";
export const CANARY_ATTEMPT_KEY = "overhype_delivery_attempt";

/**
 * Whether a Stripe event is about the delivery check's canary customer: its
 * snapshot carries the canary marker. Billing labels such an entry, so an
 * operator never takes it for a member's payment (plan, "Canary entries in
 * existing payment evidence").
 */
export function isDeliveryCheckEvent(event: { data?: { object?: unknown } }): boolean {
  const metadata = (event.data?.object as { metadata?: Record<string, unknown> } | undefined)?.metadata;
  return typeof metadata?.[CANARY_MARKER_KEY] === "string";
}
