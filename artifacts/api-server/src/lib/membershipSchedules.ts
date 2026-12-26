/**
 * The recurring membership job: the grace convergence sweep.
 *
 * It converges a stored projection the read path already enforces correctly, so
 * lateness is cosmetic. Hourly, and cheap — it makes no Stripe calls.
 *
 * It carries an alert: if it keeps failing, nobody loses access late — the read
 * path still demotes on the deadline — but the stored tier drifts, and that is
 * what the alert surfaces. A guarantee that depended on this job being healthy
 * would not be a guarantee, which is exactly why it does not.
 *
 * **Reconciliation used to be scheduled here too and is deferred** (PR #287).
 * It repaired SOURCE state that nothing else discovers — the answer to "what if
 * the event never arrives at all" — and its absence is a known, accepted gap:
 * a webhook Stripe never successfully delivers is not repaired automatically,
 * and — in the direction that costs money — cannot be repaired by hand either:
 * the admin surface grants and revokes ADMIN GRANTS, so it can restore access
 * wrongly lost but cannot mark a stale Stripe subscription cancelled or a stale
 * purchase refunded. That is a strictly smaller guarantee than the model itself
 * makes, not a defect in it: every path that DOES receive its event is still
 * authoritative, fenced and idempotent.
 */

import { loadMembershipConfig } from "./membershipTiming.js";
import { sweepExpiredGrace } from "./membershipGraceSweep.js";
import { logger } from "./logger.js";
import { runsBackgroundWork } from "./processRole";
import { lastTaskCompletion } from "./recurringTasks";
import { scheduleRecurringTask } from "./taskScheduler.js";

/**
 * Null until a sweep has actually succeeded.
 *
 * Seeding this with the process start time invented a success that never
 * happened: the panel read "Healthy · last converged just now" while no sweep
 * had run, and — worse — every restart reset the alert clock, so redeploys could
 * mask a sweep that never succeeds indefinitely. Staleness is therefore measured
 * from process start only for the purpose of the alert threshold, and reported
 * as an explicit never-run state.
 */
let lastSuccessfulSweepAt: number | null = null;
const processStartedAt = Date.now();
let lastRunAt: number | null = null;
let lastConverged: number | null = null;
let lastError: string | null = null;
let consecutiveFailures = 0;

/** Exposed for the health surface and for tests that advance a fake clock. */
export function graceSweepStaleSeconds(now: number = Date.now()): number {
  return Math.floor((now - (lastSuccessfulSweepAt ?? processStartedAt)) / 1000);
}

export interface GraceSweepHealth {
  intervalSeconds: number;
  alertAfterSeconds: number;
  staleSeconds: number;
  /** True once the sweep has been failing longer than its alert threshold. */
  alerting: boolean;
  lastRunAt: string | null;
  /** Null when no sweep has succeeded in this process — never a fabricated timestamp. */
  lastSuccessAt: string | null;
  /**
   * No sweep has been ATTEMPTED yet. Distinct from `neverSucceeded`: deriving
   * "not yet run" from the success clock made a sweep that ran and failed report
   * itself as never having run, contradicting the `lastError` and
   * `consecutiveFailures` sitting beside it.
   */
  neverRun: boolean;
  /** Attempted but never succeeded in this process; `staleSeconds` counts from process start. */
  neverSucceeded: boolean;
  lastConvergedCount: number | null;
  lastError: string | null;
  consecutiveFailures: number;
}

/**
 * The AGGREGATE altitude for the sweep.
 *
 * A background job that reports only through log lines is invisible from the
 * product, which is what the two-altitude rule exists to prevent. This is the
 * top half; `driftedMembershipUsers` is the per-item half.
 *
 * In-process state, deliberately: the sweep repairs a projection the read path
 * already enforces, so its history is operational rather than a durable record
 * anything depends on — and a restart resetting it is honest, because the sweep
 * schedule resets with it.
 */
export async function graceSweepHealth(now: number = Date.now()): Promise<GraceSweepHealth> {
  const config = await loadMembershipConfig();
  // The api role never runs the sweep; the worker does, and what this process
  // can read of it is the task's durable record. A failing sweep shows there
  // as one that stopped completing, without its error, which is in the
  // worker's log.
  if (!runsBackgroundWork()) {
    const last = await lastTaskCompletion("grace_sweep");
    const stale = Math.floor((now - (last?.getTime() ?? processStartedAt)) / 1000);
    return {
      intervalSeconds: config.grace_sweep_interval_seconds,
      alertAfterSeconds: config.grace_sweep_alert_after_seconds,
      staleSeconds: stale,
      alerting: stale >= config.grace_sweep_alert_after_seconds,
      lastRunAt: last?.toISOString() ?? null,
      lastSuccessAt: last?.toISOString() ?? null,
      neverRun: last === null,
      neverSucceeded: last === null,
      lastConvergedCount: null,
      lastError: null,
      consecutiveFailures: 0,
    };
  }
  const staleSeconds = graceSweepStaleSeconds(now);
  return {
    intervalSeconds: config.grace_sweep_interval_seconds,
    alertAfterSeconds: config.grace_sweep_alert_after_seconds,
    staleSeconds,
    alerting: staleSeconds >= config.grace_sweep_alert_after_seconds,
    lastRunAt: lastRunAt === null ? null : new Date(lastRunAt).toISOString(),
    lastSuccessAt: lastSuccessfulSweepAt === null ? null : new Date(lastSuccessfulSweepAt).toISOString(),
    neverRun: lastRunAt === null,
    neverSucceeded: lastSuccessfulSweepAt === null,
    lastConvergedCount: lastConverged,
    lastError,
    consecutiveFailures,
  };
}

/** Resolves true when the sweep completed, false when it failed (already reported here). */
export async function runGraceSweepOnce(opts: { asOf?: Date } = {}): Promise<boolean> {
  // The config read used to sit HERE, outside the try, and it is a database
  // call: a transient DB failure escaped before `lastRunAt`, `lastError` and the
  // failure counters could record anything, so the run that failed was invisible
  // on the very panel that exists to report it — and the rejection escaped to
  // the scheduler. It is now read only where it is used, inside the guard.
  lastRunAt = (opts.asOf ?? new Date()).getTime();
  try {
    const result = await sweepExpiredGrace(opts);
    lastSuccessfulSweepAt = (opts.asOf ?? new Date()).getTime();
    lastConverged = result.converged;
    lastError = null;
    consecutiveFailures = 0;
    if (result.converged > 0) {
      logger.info(result, "grace sweep converged stored tiers");
    }
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message.slice(0, 400) : String(err);
    consecutiveFailures += 1;
    const staleFor = graceSweepStaleSeconds((opts.asOf ?? new Date()).getTime());

    // The threshold is itself a database read, and the most likely reason this
    // catch is running at all is that the database is unreachable. Escalate
    // rather than lose the report: with no threshold to compare against, the
    // failure is logged at error level, because an unknowable severity is not
    // the same as a low one.
    let alertAfterSeconds: number | null = null;
    try {
      alertAfterSeconds = (await loadMembershipConfig()).grace_sweep_alert_after_seconds;
    } catch (configErr) {
      logger.warn({ err: configErr }, "could not read the grace sweep alert threshold while reporting a failure");
    }

    if (alertAfterSeconds === null || staleFor >= alertAfterSeconds) {
      // Reported, not escalated into an outage: access was already revoked on
      // the deadline by the read path. What is broken is the accuracy of the
      // stored value, and an operator needs to know that — bounded failure with
      // an alert beats an unbounded retry that expires nobody.
      logger.error(
        { err, staleForSeconds: staleFor, threshold: alertAfterSeconds },
        "grace sweep has been failing past its alert threshold — stored membership tiers are drifting " +
          "from what authorization enforces",
      );
    } else {
      logger.warn({ err, staleForSeconds: staleFor }, "grace sweep failed");
    }
    return false;
  }
}

/**
 * Arm the sweep. The interval is read once at boot; changing the cadence takes
 * effect on the next deploy, which is the same contract every other interval in
 * this process has.
 */
export async function scheduleMembershipJobs(): Promise<void> {
  const config = await loadMembershipConfig();

  // On the shared scheduler (taskScheduler.ts): the first run minutes after a
  // start, a retry in minutes after a failed run or an unrecorded completion,
  // otherwise one interval. Each run arms the next when it finishes, so runs
  // never overlap: the interval is operator-tunable down to a second while a
  // run performs up to 500 sequential recompute transactions, and overlapping
  // runs would mean concurrent recomputes of the same users and racing writes
  // to the shared health counters.
  scheduleRecurringTask({
    cadenceMs: config.grace_sweep_interval_seconds * 1000,
    steps: [
      {
        id: "grace_sweep",
        // runGraceSweepOnce reports its own failures (with the alert
        // threshold), so the step only turns its verdict into a throw.
        run: async () => {
          if (!(await runGraceSweepOnce())) throw new Error("grace sweep failed");
        },
      },
    ],
  });

  logger.info(
    {
      graceSweepIntervalSeconds: config.grace_sweep_interval_seconds,
    },
    "membership grace sweep scheduled",
  );
}
