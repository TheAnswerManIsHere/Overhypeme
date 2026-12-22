/**
 * @purpose The health-transition record: each change of the operational-health verdict, and which parts failed, kept for Admin → Operations; when the record cannot be written, the same diagnosis goes to Sentry instead.
 * @subsystem operations
 *
 * Launch Phase 18, increment 2 (Issue #1705; plan docs/plans/PLAN_PHASE18_SEED.md,
 * "The health-transition record"). The verdict is judged by
 * `lib/operationalHealth.ts`; every evaluation of it hands its answer here, so
 * a failure that lasts one evaluation is kept.
 *
 * A change is a change of the overall verdict (healthy, unhealthy,
 * unjudgeable) or, while it is not healthy, of which parts failed and how: a
 * second part failing during an outage is a new row naming both. The reason
 * text (counts, names) is stored but is not part of the comparison, so a
 * growing backlog behind one failed part is one row, not one per evaluation.
 *
 * Autoscaled servers share one record: the latest row is read and the change
 * appended under one advisory lock, so two servers that see the same change
 * write it once, and no decision is taken outside that lock (PR #1809 round 1:
 * an unlocked "unchanged" read could pass a recovery while an earlier failure
 * was still being written). An empty record reads as healthy.
 *
 * Three rules hold: the record never changes the verdict, never delays its
 * answer (callers do not wait), and never throws. When the write fails, the
 * diagnosis goes through the database-independent reporting path
 * (`reportOperationalDiagnosis`), once per incident per server: repeats of
 * the same change during one outage are sent once, and any comparison that
 * reaches the database again re-arms it. This server also remembers the last
 * change it could not store, so the Operations page can say so and point to
 * Sentry; that note outlives the outage, the suppression does not.
 */
import { desc, gte, sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import { healthTransitionsTable, type HealthTransitionPart } from "@workspace/db/schema";
import { ADVISORY_LOCK_KEYS } from "./advisoryLockKeys";
import { reportOperationalDiagnosis } from "./operationalAlerts";
import { logger } from "./logger";
import { failsThisSite } from "./deliveryChecks/health";
import type { DeliveryCheckId } from "./deliveryChecks/table";

/** How long a transition is kept and listed, in days. Stated in the retention schedule too, and a test holds the two equal. */
export const HEALTH_TRANSITION_RETENTION_DAYS = 30;

export type HealthVerdict = "healthy" | "unhealthy" | "unjudgeable";

/**
 * The shape of `OperationalHealth` (lib/operationalHealth.ts) this module reads,
 * written out so that module can import this one without a cycle.
 */
type Judged<T> = { status: "ok"; healthy: boolean; detail: T } | { status: "unjudgeable"; reason?: string };
export interface HealthReading {
  checkedAt: Date;
  healthy: boolean;
  lanes: Judged<ReadonlyArray<{ lane: string; stalled: boolean }>>;
  tasks: Judged<ReadonlyArray<{ id: string; overdue: boolean }>>;
  jobs: Judged<{ unclaimedQueues: readonly string[]; held: readonly unknown[] }>;
  payments: Judged<{ unprocessed: number }>;
  reconciliation: Judged<{ open: number }>;
  canary: Judged<{ checks: ReadonlyArray<{ id: DeliveryCheckId; failing: boolean; overdue: boolean }> }>;
}

export interface HealthSummary {
  verdict: HealthVerdict;
  failedParts: HealthTransitionPart[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The verdict and each failed or unjudgeable part, with its reason in a few plain words. */
export function summarizeHealth(h: HealthReading): HealthSummary {
  const failedParts: HealthTransitionPart[] = [];
  const unjudgeable = (part: string, reason = "could not be read") => failedParts.push({ part, state: "unjudgeable", reason });
  const unhealthy = (part: string, reason: string) => failedParts.push({ part, state: "unhealthy", reason });

  if (h.lanes.status !== "ok") unjudgeable("lanes");
  else if (!h.lanes.healthy) unhealthy("lanes", `stalled: ${h.lanes.detail.filter((l) => l.stalled).map((l) => l.lane).join(", ")}`);
  if (h.tasks.status !== "ok") unjudgeable("tasks");
  else if (!h.tasks.healthy) unhealthy("tasks", `overdue: ${h.tasks.detail.filter((t) => t.overdue).map((t) => t.id).join(", ")}`);
  if (h.jobs.status !== "ok") unjudgeable("jobs");
  else if (!h.jobs.healthy) {
    const bits: string[] = [];
    if (h.jobs.detail.unclaimedQueues.length > 0) bits.push(`unclaimed: ${h.jobs.detail.unclaimedQueues.join(", ")}`);
    if (h.jobs.detail.held.length > 0) bits.push(`${plural(h.jobs.detail.held.length, "job")} held too long`);
    unhealthy("jobs", bits.join("; "));
  }
  if (h.payments.status !== "ok") unjudgeable("payments", h.payments.reason ?? "could not be read");
  else if (!h.payments.healthy) unhealthy("payments", `${plural(h.payments.detail.unprocessed, "Stripe event")} not processed`);
  if (h.reconciliation.status !== "ok") unjudgeable("reconciliation");
  else if (!h.reconciliation.healthy) unhealthy("reconciliation", `${plural(h.reconciliation.detail.open, "open payment-check item")}`);
  if (h.canary.status !== "ok") unjudgeable("canary");
  else if (!h.canary.healthy) {
    const bits: string[] = [];
    const failing = h.canary.detail.checks.filter(failsThisSite).map((c) => c.id);
    const overdue = h.canary.detail.checks.filter((c) => c.overdue).map((c) => c.id);
    if (failing.length > 0) bits.push(`failing: ${failing.join(", ")}`);
    if (overdue.length > 0) bits.push(`stopped: ${overdue.join(", ")}`);
    unhealthy("canary", bits.join("; "));
  }

  const verdict: HealthVerdict = h.healthy
    ? "healthy"
    : failedParts.some((p) => p.state === "unhealthy") ? "unhealthy" : "unjudgeable";
  return { verdict, failedParts };
}

/** What makes two summaries the same state: the verdict and each failed part's state, never the reason text. */
export function healthSignature(s: HealthSummary): string {
  return [s.verdict, ...s.failedParts.map((p) => `${p.part}:${p.state}`).sort()].join("|");
}

const HEALTHY: HealthSummary = { verdict: "healthy", failedParts: [] };

export interface UnstoredTransition {
  at: string;
  verdict: HealthVerdict;
  failedParts: HealthTransitionPart[];
}

/** The oldest time still kept and listed: 30 days before `now`. The retention-windows job deletes before it. */
export function healthRetentionCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - HEALTH_TRANSITION_RETENTION_DAYS * 24 * 60 * 60_000);
}

/** The last change this server could not store, if any, held for the Operations page. */
let unstored: UnstoredTransition | null = null;
/**
 * The change last sent to Sentry during the current outage, so repeats of it
 * are sent once. Cleared by any comparison that reaches the database.
 */
let reportedSignature: string | null = null;

export function lastUnstoredTransition(now: Date = new Date()): UnstoredTransition | null {
  return unstored && new Date(unstored.at) >= healthRetentionCutoff(now) ? unstored : null;
}

export type RecordOutcome = "recorded" | "unchanged" | "unstored";

export interface RecordDeps {
  db: Pick<typeof defaultDb, "transaction">;
  report: typeof reportOperationalDiagnosis;
}
const realDeps: RecordDeps = { db: defaultDb, report: reportOperationalDiagnosis };
let deps: RecordDeps = realDeps;
export function __setHealthTransitionDepsForTest(next: Partial<RecordDeps> | null): void {
  deps = next ? { ...realDeps, ...next } : realDeps;
  unstored = null;
  reportedSignature = null;
}

async function latestSignature(q: Pick<typeof defaultDb, "select">): Promise<string> {
  const [latest] = await q
    .select({ verdict: healthTransitionsTable.verdict, failedParts: healthTransitionsTable.failedParts })
    .from(healthTransitionsTable)
    .orderBy(desc(healthTransitionsTable.id))
    .limit(1);
  return healthSignature(latest ?? HEALTHY);
}

/**
 * Append the verdict if it differs from the latest stored one. Never throws.
 * On a failed read or write, reports the diagnosis to Sentry (once per
 * incident on this server) and remembers it for the Operations page.
 */
export async function recordHealthTransition(h: HealthReading): Promise<RecordOutcome> {
  const summary = summarizeHealth(h);
  const signature = healthSignature(summary);
  try {
    // Every decision, "unchanged" included, is taken under the lock: a read
    // outside it can miss a write another evaluation is about to commit.
    const wrote = await deps.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.healthTransitions})`);
      if ((await latestSignature(tx)) === signature) return false;
      // Stamped by the database at insert, under the lock, so rows from servers
      // whose clocks differ still read in the order they were written.
      await tx.insert(healthTransitionsTable).values({ verdict: summary.verdict, failedParts: summary.failedParts });
      return true;
    });
    reportedSignature = null; // the database answered: the next outage is a new incident
    return wrote ? "recorded" : "unchanged";
  } catch (err) {
    logger.error({ err, verdict: summary.verdict }, "[healthTransitions] a health change could not be stored");
    if (reportedSignature !== signature) {
      reportedSignature = signature;
      unstored = { at: h.checkedAt.toISOString(), verdict: summary.verdict, failedParts: summary.failedParts };
      try {
        deps.report("health_transition_unstored", "A health change could not be stored in the health record", {
          at: unstored.at,
          verdict: summary.verdict,
          failedParts: JSON.stringify(summary.failedParts),
          error: String((err as Error)?.message ?? err).slice(0, 300),
        });
      } catch {
        // Keeps "never throws" for any reporter, not only the real one, which never does.
      }
    }
    return "unstored";
  }
}

/** The record for Admin → Operations: the last 30 days, newest first. */
export async function recentHealthTransitions(
  dbInstance: Pick<typeof defaultDb, "select"> = defaultDb,
  now: Date = new Date(),
) {
  return dbInstance
    .select()
    .from(healthTransitionsTable)
    .where(gte(healthTransitionsTable.recordedAt, healthRetentionCutoff(now)))
    .orderBy(desc(healthTransitionsTable.recordedAt), desc(healthTransitionsTable.id))
    .limit(500);
}
