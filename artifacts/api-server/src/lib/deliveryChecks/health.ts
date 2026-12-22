/**
 * @purpose The delivery checks' part of the health verdict — each check that runs here, whether it is failing, and whether it has stopped producing judgements — and, in production, the named "stopped running" alert raised from the health evaluation.
 * @subsystem operations
 *
 * Operations watch, Phase 1 (plan `PLAN_OPS_CANARY.md`, "The canary part of
 * the health verdict"). Unhealthy when this site's own check is failing (an
 * unverified destination inventory is a failure) or any check is overdue. A
 * failing knock on the development site is development's fault, rings its own
 * alert, and never makes production unhealthy. The live-mode refusal and a
 * development attempt interrupted by sleep are neither. **Waking is not
 * stalling**: a check has until `wakeAllowanceEnds` after this process started to
 * produce its first judgement, so time a development app spent asleep never
 * counts toward "overdue", while an earlier genuine failure stays visible
 * through the allowance.
 */
import { reportOperationalAlert, type AlertSource } from "../operationalAlerts";
import { readCheckRecords, type DeliveryCheckResult } from "./record";
import { DELIVERY_CHECKS, DELIVERY_THRESHOLD_MS, OVERDUE_AFTER_MS, WAKE_ALLOWANCE_MS, deliveryCheck, deliveryEnvironment, hourStart, type DeliveryCheckId, type DeliveryEnvironment } from "./table";

export interface CanaryCheckHealth {
  id: DeliveryCheckId;
  label: string;
  status: string;
  reason: string | null;
  failing: boolean;
  overdue: boolean;
  failingSince: Date | null;
  lastAttemptAt: Date | null;
  lastPassAt: Date | null;
  lastJudgedAt: Date | null;
}

export interface CanaryHealth {
  checks: CanaryCheckHealth[];
}

const processStartedAt = new Date();

const asDate = (d: Date | string | null | undefined): Date | null => (d ? new Date(d) : null);

/** Slack after the next hour's delivery threshold: the pending re-look and a slow run. */
const NEXT_HOUR_SLACK_MS = 5 * 60_000;

/**
 * When a start's allowance ends. In development it also reaches the first
 * hour this process can judge: an attempt from the start's own hour that was
 * interrupted by sleep blocks another until the next hour (one attempt per
 * hour), so the first judgement can come as late as that hour's delivery
 * threshold. Bounded by the start, so silence while awake still rings.
 * Production's attempts always end judged, so its allowance is unchanged.
 */
export function wakeAllowanceEnds(startedAt: Date, environment: DeliveryEnvironment): number {
  const fixed = startedAt.getTime() + WAKE_ALLOWANCE_MS;
  if (environment !== "development") return fixed;
  const nextHourJudged = hourStart(startedAt).getTime() + 60 * 60_000 + DELIVERY_THRESHOLD_MS + NEXT_HOUR_SLACK_MS;
  return Math.max(fixed, nextHourJudged);
}

/** Whether a check has gone silent: its newest judgement older than two cadences, counted from no earlier than the wake allowance. */
export function isOverdue(lastJudgedAt: Date | null, startedAt: Date, now: Date, environment: DeliveryEnvironment = "production"): boolean {
  const allowanceRef = wakeAllowanceEnds(startedAt, environment) - OVERDUE_AFTER_MS;
  const ref = Math.max(lastJudgedAt?.getTime() ?? -Infinity, allowanceRef);
  return now.getTime() - ref > OVERDUE_AFTER_MS;
}

export interface CanaryHealthDeps {
  read: (ids: DeliveryCheckId[]) => Promise<Map<string, DeliveryCheckResult>>;
  now: () => Date;
  processStartedAt: Date;
  runsHere: (id: DeliveryCheckId) => boolean;
  environment: DeliveryEnvironment;
}

const realDeps: CanaryHealthDeps = {
  read: (ids) => readCheckRecords(ids),
  now: () => new Date(),
  processStartedAt,
  runsHere: (id) => DELIVERY_CHECKS.find((c) => c.id === id)!.runsHere(),
  get environment() {
    return deliveryEnvironment();
  },
};

/** Every check that runs here, judged. Throws when the record cannot be read: the caller answers that as unhealthy. */
export async function canaryHealth(deps: Partial<CanaryHealthDeps> = {}): Promise<CanaryHealth> {
  const d = { ...realDeps, ...deps };
  const here = DELIVERY_CHECKS.filter((c) => d.runsHere(c.id));
  const rows = await d.read(here.map((c) => c.id));
  const now = d.now();
  return {
    checks: here.map((c) => {
      const row = rows.get(c.id);
      const lastJudgedAt = asDate(row?.lastJudgedAt);
      return {
        id: c.id,
        label: c.label,
        status: row?.status ?? "never",
        reason: row?.reason ?? null,
        failing: row?.failing ?? false,
        overdue: isOverdue(lastJudgedAt, d.processStartedAt, now, d.environment),
        failingSince: asDate(row?.failingSince),
        lastAttemptAt: asDate(row?.lastAttemptAt),
        lastPassAt: asDate(row?.lastPassAt),
        lastJudgedAt,
      };
    }),
  };
}

/** Failing, and the fault is this site's: what the verdict, its public count and its recorded reason all read. */
export const failsThisSite = (c: Pick<CanaryCheckHealth, "id" | "failing">): boolean =>
  c.failing && deliveryCheck(c.id).failureIsOf === "this_site";

export const canaryHealthy = (h: CanaryHealth): boolean => h.checks.every((c) => !failsThisSite(c) && !c.overdue);

/** Checks this process has already named as stopped, so a stall rings once per episode (a restart may ring it again). */
const stoppedNamed = new Set<DeliveryCheckId>();
export function __forgetStoppedForTests(): void {
  stoppedNamed.clear();
}

/**
 * In production, name each check that has stopped: the evaluation that runs
 * for the uptime check every minute raises the check's own "stopped running"
 * alert, so a stalled check is named even when another part already makes the
 * verdict unhealthy. Development's stall is production's probe's to report.
 */
export function raiseStoppedReports(
  h: CanaryHealth,
  env: DeliveryEnvironment = deliveryEnvironment(),
  report: (source: AlertSource, detail: Record<string, string | number | boolean | null>) => void = reportOperationalAlert,
): void {
  if (env !== "production") return;
  for (const c of h.checks) {
    if (!c.overdue) {
      stoppedNamed.delete(c.id);
      continue;
    }
    if (stoppedNamed.has(c.id)) continue;
    stoppedNamed.add(c.id);
    report(DELIVERY_CHECKS.find((x) => x.id === c.id)!.stoppedSource, {
      check: c.id,
      lastJudgedAt: c.lastJudgedAt?.toISOString() ?? null,
    });
  }
}
