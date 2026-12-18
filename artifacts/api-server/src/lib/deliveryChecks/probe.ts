/**
 * @purpose Production's hourly knock on the development site's payment address from outside: tell an address Replit intercepts (the #1961 failure) from an app that is merely asleep, and notice a development heartbeat that has stopped running.
 * @subsystem operations
 *
 * Operations watch, Phase 1 (plan `PLAN_OPS_CANARY.md`, "Row 2, the
 * development probe"). Development sleeps, so its own heartbeat runs only
 * while someone is using it; this is what covers it asleep. It sends one
 * unsigned POST to the webhook address (never following a redirect), a GET of
 * `/api/healthz`, and, when the app answers, a GET of the canary part of
 * `/api/health/alerts`. It sends no credential and reads only a status and a
 * short body prefix. A reachable address is not a proven delivery: only the
 * signed heartbeat proves that.
 */
import { logger } from "../logger";
import { reportOperationalAlert, type AlertSource } from "../operationalAlerts";
import { plainReason } from "./reasons";
import { readCheckRecord, writeCheckRecord, type DeliveryCheckPatch, type DeliveryCheckResult } from "./record";
import { DEV_SITE_BASE_URL, UNCHECKABLE_PUSH_AFTER_MS, attemptIdFor, previousAttemptId } from "./table";

const CHECK = "dev_webhook_probe" as const;
const REQUEST_TIMEOUT_MS = 15_000;
/** The asleep page names its link near its end, about 12 KB in (measured 2026-12-17). */
const BODY_PREFIX_BYTES = 32_768;

/** `bodyUnread`: the answer's status arrived but its body could not be read, which is never evidence of an empty one. */
export type HttpReading = { status: number; location: string | null; body: string; bodyUnread?: true } | { error: string };

export type ProbeReading =
  | { kind: "reachable" }
  | { kind: "intercepted"; detail: string }
  | { kind: "asleep" }
  | { kind: "unchecked"; detail: string };

const isMissingSignature = (r: HttpReading) => "status" in r && r.status === 400 && r.body.includes("Missing stripe-signature");
/**
 * The asleep or stopped signature, measured 2026-12-17 against the real dev
 * address (`replit-environment.md`, *The dev app can be stopped*): with
 * nothing listening, Replit answers a bodyless `502` on every path for about
 * eleven minutes, then a `404` page "This project isn't available right now"
 * whose link reads **"Open in Replit"**. An address naming no project answers
 * the same `404` page with **"Go to Replit"** instead, so a changed or wrong
 * address is never read as asleep. Should Replit reword either page, the
 * reading falls to "could not check", which rings: the failure is noise, never
 * silence. A bodyless `502` is also a restart or a failed boot; those are not
 * Stripe faults, and the seven-day push covers one that never ends.
 */
const isAsleep = (r: HttpReading) =>
  "status" in r &&
  !r.bodyUnread &&
  ((r.status === 502 && r.body.trim() === "") ||
    (r.status === 404 && r.body.includes("t available right now") && r.body.includes("Open in Replit")));

/** How production reads the two answers (the plan's table, in order). */
export function classifyProbe(webhook: HttpReading, healthz: HttpReading): ProbeReading {
  if (isMissingSignature(webhook)) return { kind: "reachable" };
  if ("status" in webhook && webhook.status >= 300 && webhook.status < 400) {
    const to = webhook.location ? ` to ${new URL(webhook.location, DEV_SITE_BASE_URL).host}` : "";
    return {
      kind: "intercepted",
      detail: plainReason(
        `Development's payment address is blocked: Replit redirected it${to}, so Stripe's deliveries to development are not arriving.`,
        "Turn off Private preview in the Repl (Networking), then check that the next hourly check passes.",
        `the payment address answered a ${webhook.status} redirect`,
      ),
    };
  }
  if ("status" in healthz && healthz.status === 200) {
    return {
      kind: "intercepted",
      detail: plainReason(
        "The development app is running, but its payment address does not reach the payment route, so Stripe's deliveries to development are probably not arriving.",
        "Check the Repl's Networking settings first (Private preview), then the development server log.",
        `the payment address answered ${describe(webhook)} instead of the route's own refusal`,
      ),
    };
  }
  if (isAsleep(webhook) && isAsleep(healthz)) return { kind: "asleep" };
  return {
    kind: "unchecked",
    detail: plainReason(
      "Production could not tell whether the development site is awake or asleep: its answers match neither, so the development payment address could not be checked.",
      "Open the development site in a browser to see what it shows; if it is up and working, Replit may have changed its pages, and the probe needs updating in code (deliveryChecks/probe.ts).",
      `the payment address answered ${describe(webhook)}; the health address answered ${describe(healthz)}`,
    ),
  };
}

function describe(r: HttpReading): string {
  if ("error" in r) return `no answer (${r.error})`;
  if (r.bodyUnread) return `${r.status} with a body that could not be read`;
  const body = r.body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return body ? `${r.status} "${body}"` : `a bodyless ${r.status}`;
}

/** What development's public verdict says of its own heartbeat. */
export type DevCanary = { kind: "fine" } | { kind: "failing" } | { kind: "overdue" } | { kind: "unreadable"; detail: string };

export function readDevCanary(alerts: HttpReading): DevCanary {
  if ("error" in alerts) return { kind: "unreadable", detail: `its health address gave no answer (${alerts.error})` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(alerts.body);
  } catch {
    return { kind: "unreadable", detail: `its health address answered ${alerts.status} without a readable verdict` };
  }
  const canary = (parsed as { canary?: { state?: unknown; overdue?: unknown; failing?: unknown } } | null)?.canary;
  if (!canary || typeof canary.state !== "string") return { kind: "unreadable", detail: "its health verdict has no delivery-check part" };
  if (typeof canary.overdue === "number" && canary.overdue > 0) return { kind: "overdue" };
  if (typeof canary.failing === "number" && canary.failing > 0) return { kind: "failing" };
  if (canary.state !== "ok") return { kind: "unreadable", detail: `its delivery-check part reads "${canary.state}"` };
  return { kind: "fine" };
}

export interface ProbeDeps {
  now: () => Date;
  devBaseUrl: string;
  get: (url: string, method: "GET" | "POST") => Promise<HttpReading>;
  read: () => Promise<DeliveryCheckResult | null>;
  write: (patch: DeliveryCheckPatch) => Promise<boolean>;
  report: (source: AlertSource, detail: Record<string, string | number | boolean | null>) => void;
}

export type ProbeOutcome = { status: DeliveryCheckResult["status"]; source: AlertSource | null; alerted: boolean; reason: string };

export async function runProbe(deps: ProbeDeps): Promise<ProbeOutcome> {
  const now = deps.now();
  let record: DeliveryCheckResult | null = null;
  let recordReadable = true;
  try {
    record = await deps.read();
  } catch (err) {
    recordReadable = false;
    logger.error({ err }, "[deliveryChecks] the probe's record could not be read");
  }

  const [webhook, healthz] = await Promise.all([
    deps.get(`${deps.devBaseUrl}/api/stripe/webhook`, "POST"),
    deps.get(`${deps.devBaseUrl}/api/healthz`, "GET"),
  ]);
  const reading = classifyProbe(webhook, healthz);

  let status: DeliveryCheckResult["status"];
  let source: AlertSource | null = null;
  let reason: string;
  if (reading.kind === "reachable") {
    const canary = readDevCanary(await deps.get(`${deps.devBaseUrl}/api/health/alerts`, "GET"));
    if (canary.kind === "overdue") {
      status = "failing";
      source = "canary_stopped_development";
      reason = plainReason(
        "Development's own hourly Stripe check has stopped producing results, though the development app is awake and its payment address is open.",
        'Look at Admin → Operations on the development site, and the development server log (search "[deliveryChecks]").',
      );
    } else if (canary.kind === "unreadable") {
      status = "failing";
      source = "dev_webhook_unchecked";
      reason = plainReason(
        "The development payment address is open, but production could not read how development's own Stripe check is doing.",
        "Open Admin → Operations on the development site to see its checks; if they show there, the development health address has changed and the probe needs updating in code (deliveryChecks/probe.ts).",
        canary.detail,
      );
    } else {
      status = "passing";
      reason = canary.kind === "failing"
        ? "The development payment address is open. Development's own Stripe check is failing and reports that itself (Admin → Operations on the development site)."
        : "The development payment address is open, and development's own Stripe check is running.";
    }
  } else if (reading.kind === "intercepted") {
    status = "failing";
    source = "dev_webhook_intercepted";
    reason = reading.detail;
  } else if (reading.kind === "asleep") {
    status = "asleep";
    reason = "The development app is asleep, so it was not checked. Stripe holds its deliveries until it wakes; nothing to do.";
  } else {
    status = "failing";
    source = "dev_webhook_unchecked";
    reason = reading.detail;
  }

  const attemptId = attemptIdFor("production", now);
  const patch: DeliveryCheckPatch = { status, reason, lastAttemptId: attemptId, lastAttemptAt: now, lastJudgedAt: now };
  let alerted = false;
  if (source) {
    const key = `${attemptId}#${source}`;
    const prev = previousAttemptId(attemptId);
    const continues = recordReadable && !!record?.failing && !!prev && record.lastAlertedAttemptId === `${prev}#${source}`;
    const already = recordReadable && record?.lastAlertedAttemptId === key;
    if (!continues && !already) {
      deps.report(source, { attempt: attemptId, reason });
      alerted = true;
    }
    Object.assign(patch, {
      failing: true,
      failingSince: record?.failing && record.failingSince ? record.failingSince : now,
      lastFailedAttemptId: attemptId,
      lastAlertedAttemptId: key,
    });
  } else if (status === "passing") {
    Object.assign(patch, { failing: false, failingSince: null, lastPassAt: now, lastPassAttemptId: attemptId, lastAlertedAttemptId: null });
  }

  // Uncheckable: asleep, or an answer that could not be read. Seven days of it
  // in an unbroken run is one push: an address that changed can look asleep forever.
  const uncheckable = reading.kind === "asleep" || source === "dev_webhook_unchecked";
  if (!uncheckable) {
    patch.uncheckableSince = null;
  } else {
    const since = record?.uncheckableSince ? new Date(record.uncheckableSince) : now;
    patch.uncheckableSince = since;
    const ref = since.toISOString();
    if (now.getTime() - since.getTime() >= UNCHECKABLE_PUSH_AFTER_MS && record?.longAlertedRef !== ref) {
      deps.report("dev_uncheckable_week", { since: ref, reason });
      patch.longAlertedRef = ref;
    }
  }
  await deps.write(patch);
  return { status, source, alerted, reason };
}

/** One request, never following a redirect, reading the status and a short body prefix. */
export async function knock(url: string, method: "GET" | "POST"): Promise<HttpReading> {
  try {
    const res = await fetch(url, {
      method,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
    });
    const location = res.headers.get("location");
    try {
      const text = await res.text();
      return { status: res.status, location, body: text.slice(0, BODY_PREFIX_BYTES) };
    } catch {
      // A cut or stalled body is not an empty one: keep the status (a redirect
      // decides on it alone) and say the body was not read.
      return { status: res.status, location, body: "", bodyUnread: true };
    }
  } catch (err) {
    const e = err as { name?: string; message?: string; cause?: { code?: string } };
    return { error: e.name === "TimeoutError" ? "timed out" : e.cause?.code ?? e.message ?? "request failed" };
  }
}

/** The probe as the scheduler runs it in production. */
export async function scheduledProbe(): Promise<void> {
  await runProbe({
    now: () => new Date(),
    devBaseUrl: DEV_SITE_BASE_URL,
    get: knock,
    read: () => readCheckRecord(CHECK),
    write: (patch) => writeCheckRecord(CHECK, patch),
    report: (source, detail) => reportOperationalAlert(source, detail),
  });
}
