/**
 * @purpose One run of the automatic check against Stripe: reads Stripe through the comparison, records what it found on the worklist, resolves what a complete read shows put right, moves coverage, and raises one alert per newly found item — as a job on the job lanes, started daily or by an admin.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4a (plan section E, *The check runs itself*;
 * Issue #1494). Increment 4b adds the repair and replay steps between the
 * comparison and the record; until then every finding is recorded and
 * escalated, and nothing is changed.
 *
 * The rules a run keeps:
 *
 *  - **Only a complete run resolves anything or moves coverage.** A truncated
 *    list, an unreadable object or Stripe being unavailable leaves every open
 *    item open and the discovery mark where it was, so the next complete run
 *    covers the same ground; an interruption of any length is covered, never
 *    lost behind a fixed lookback.
 *  - **An item stays open until fresh verification shows it resolved.** A
 *    complete run resolves an open item only when it read the item's object
 *    and found nothing of that kind; an object no list reaches any more (a
 *    checkout older than the window) is read again by its id.
 *  - **One push per newly found item, never one for re-observing.** Once-only
 *    comes from the item's own `announced_at`, set in the same statement that
 *    decides to announce; an item resolved and found again is a new episode
 *    and is announced again.
 *  - **A change still being delivered is not a finding yet.** An object with
 *    a Stripe event in the last `IN_FLIGHT_MS` is left out of this run's
 *    findings and its resolution alike: the webhook is on its way.
 *  - **A completed run is recorded for the health check**
 *    (`recordTaskCompleted("stripe_check")`), so a check that stops completing
 *    reads as overdue there and pages, like every other scheduled task.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  type StripeCheckRunSummary,
} from "@workspace/db/schema";
import { enqueueJob, registerJobHandler, RESUMES_FROM_CHECKPOINTS, terminalFailure, type ClaimedJobRow, type JobHandler } from "../asyncJobs";
import { fencedTransaction, jobAbortSignal, JobOwnershipLostError, rethrowIfOwnershipLost } from "../jobFence";
import { getVerifiedStripeClient } from "../stripeClient";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { recordTaskCompleted } from "../recurringTasks";
import { reportOperationalAlert } from "../operationalAlerts";
import type { StripeApi } from "../stripeApi";
import { logger } from "../logger";
import { eventObjectIds } from "../stripeEventObjects";
import type { AdminAction } from "@workspace/api-zod";
import { declaredAccountId, itemsOf, modeName, readCoverage } from "./state";
import { checkAgainstStripe, type CheckOutcome, type Finding } from "./compare";

export const STRIPE_CHECK_QUEUE = "stripe_check";
/** One run at a time across every server: the job's dedupe key. */
const DEDUPE_KEY = "stripe-check";
/** How far before the discovery mark each run starts again, so a checkout completed at the edge is never missed. */
const COVERAGE_OVERLAP_MS = 24 * 60 * 60_000;
/**
 * Where discovery starts for an account and mode never checked: the day the
 * checkout route began tagging this app's objects (decisions.md, 2026-10-28).
 * An untagged checkout is never ours by the check's test, so nothing earlier
 * could be found.
 */
const CHECK_ORIGIN = new Date("2026-10-28T00:00:00Z");
/** A change younger than this may still be on its way by webhook. */
const IN_FLIGHT_MS = 15 * 60_000;
/** How often the check runs on its own. */
export const STRIPE_CHECK_CADENCE_MS = 24 * 60 * 60_000;

export type StripeCheckActor = { kind: "schedule" } | { kind: "admin"; adminId: string };

// ─── Test seams ─────────────────────────────────────────────────────────────

interface RunDeps {
  client: () => Promise<{ client: StripeApi; liveMode: boolean }>;
  now: () => Date;
  missedObjectIds: () => Promise<Set<string>>;
}
const realDeps: RunDeps = {
  client: () => getVerifiedStripeClient(),
  now: () => new Date(),
  missedObjectIds: async () => {
    // Imported at call time: the health check reads this module's state.
    const { compareStripeEvents } = await import("../operationalHealth");
    const c = await compareStripeEvents();
    return new Set(c.status === "ok" ? c.missing.flatMap((m) => m.objectIds) : []);
  },
};
let deps: RunDeps = realDeps;
export function __setStripeCheckDepsForTest(next: Partial<RunDeps> | null): void {
  deps = next ? { ...realDeps, ...next } : realDeps;
}

// ─── The run ────────────────────────────────────────────────────────────────

/** Ids named by events Stripe created in the last `IN_FLIGHT_MS`: changes still being delivered. */
async function inFlightObjectIds(stripe: StripeApi, now: Date): Promise<Set<string> | null> {
  const ids = new Set<string>();
  try {
    let startingAfter: string | undefined;
    for (let page = 0; page < 10; page++) {
      const list = await stripe.events.list({
        created: { gte: Math.floor((now.getTime() - IN_FLIGHT_MS) / 1000) },
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      for (const e of list.data) for (const id of eventObjectIds(e)) ids.add(id);
      if (!list.has_more || list.data.length === 0) return ids;
      startingAfter = list.data[list.data.length - 1]!.id;
    }
    return null;
  } catch (err) {
    logger.warn({ err }, "[stripeCheck] recent events could not be read");
    return null;
  }
}

type Executor = Pick<typeof db, "insert" | "update" | "select">;

async function writeCoverage(accountId: string, live: boolean, set: Partial<typeof stripeCheckCoverageTable.$inferInsert>, tx: Executor = db): Promise<void> {
  await tx.insert(stripeCheckCoverageTable).values({ accountId, livemode: live, ...set })
    .onConflictDoUpdate({ target: [stripeCheckCoverageTable.accountId, stripeCheckCoverageTable.livemode], set });
}

const identity = (objectId: string, kind: string) => `${objectId}\u0000${kind}`;

/**
 * Record a run's findings on the worklist: a new item is inserted, an open
 * one re-verified, a resolved one reopened as a new episode. Which of them
 * are new is decided by `announceNew`, from `announced_at`.
 */
async function recordFindings(tx: Executor, accountId: string, live: boolean, findings: Finding[], explained: Set<string>, now: Date): Promise<void> {
  for (const f of findings) {
    const isExplained = f.relatedIds.some((id) => explained.has(id));
    await tx.insert(stripeCheckItemsTable).values({
      accountId, livemode: live, objectId: f.objectId, kind: f.kind, action: f.action,
      userId: f.userId, sentence: f.sentence, explained: isExplained,
      firstSeenAt: now, lastVerifiedAt: now,
    }).onConflictDoUpdate({
      target: [stripeCheckItemsTable.accountId, stripeCheckItemsTable.livemode, stripeCheckItemsTable.objectId, stripeCheckItemsTable.kind],
      set: {
        action: f.action, userId: f.userId, sentence: f.sentence, explained: isExplained, lastVerifiedAt: now,
        // A resolved item found again is a new episode: open, unannounced, first seen now.
        status: "open",
        episode: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN ${stripeCheckItemsTable.episode} + 1 ELSE ${stripeCheckItemsTable.episode} END`,
        firstSeenAt: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN ${now.toISOString()}::timestamptz ELSE ${stripeCheckItemsTable.firstSeenAt} END`,
        announcedAt: sql`CASE WHEN ${stripeCheckItemsTable.status} = 'resolved' THEN NULL ELSE ${stripeCheckItemsTable.announcedAt} END`,
        resolvedAt: null,
      },
    });
  }
}

/**
 * Resolve the open items a complete read verified gone. Returns how many.
 *
 * `found` is every finding the read made, including those withheld from this
 * run's record because a related object is still being delivered: a finding
 * withheld from the record is still evidence that its item has not gone, so
 * withholding it must never resolve it. An item whose own object is in flight
 * is left alone too.
 */
async function resolveVerified(tx: Executor, accountId: string, live: boolean, examined: Set<string>, found: Finding[], deferred: Set<string>, now: Date): Promise<number> {
  const open = await tx.select({ id: stripeCheckItemsTable.id, objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind })
    .from(stripeCheckItemsTable)
    .where(itemsOf(accountId, live, true));
  const still = new Set(found.map((f) => identity(f.objectId, f.kind)));
  const gone = open.filter((i) => examined.has(i.objectId) && !deferred.has(i.objectId) && !still.has(identity(i.objectId, i.kind)));
  if (gone.length === 0) return 0;
  await tx.update(stripeCheckItemsTable)
    .set({ status: "resolved", resolvedAt: now, lastVerifiedAt: now })
    .where(and(inArray(stripeCheckItemsTable.id, gone.map((g) => g.id)), eq(stripeCheckItemsTable.status, "open")));
  return gone.length;
}

/**
 * Announce every open, unannounced item: marks them announced and returns how
 * many were marked. The mark and the decision are one statement, so two runs
 * can never both announce the same item.
 */
async function announceNew(tx: Executor, accountId: string, live: boolean, now: Date): Promise<number> {
  const marked = await tx.update(stripeCheckItemsTable)
    .set({ announcedAt: now })
    .where(and(itemsOf(accountId, live, true), sql`${stripeCheckItemsTable.announcedAt} IS NULL`))
    .returning({ id: stripeCheckItemsTable.id });
  return marked.length;
}

async function countOpen(tx: Executor, accountId: string, live: boolean): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(stripeCheckItemsTable)
    .where(itemsOf(accountId, live, true));
  return row?.n ?? 0;
}

const UNDECLARED = "no Stripe account is declared for the active mode";

/**
 * One run, start to end. Never throws for anything Stripe does: a Stripe that
 * cannot be reached is an incomplete run, recorded and alerted.
 */
export async function runStripeCheck(actor: StripeCheckActor, jobId: number | null = null): Promise<StripeCheckRunSummary> {
  const startedAt = deps.now();
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  const summarize = (s: Omit<StripeCheckRunSummary, "jobId" | "startedAt" | "actor" | "finishedAt">): StripeCheckRunSummary => ({
    jobId, startedAt: startedAt.toISOString(), actor: actor.kind === "schedule" ? "schedule" : actor.adminId, finishedAt: deps.now().toISOString(), ...s,
  });
  if (!accountId) {
    // Nothing to key coverage on, and nothing could be compared honestly.
    logger.error({ live }, `[stripeCheck] ${UNDECLARED} — the check cannot run`);
    reportOperationalAlert("stripe_check", { newItems: 0, open: 0, incomplete: UNDECLARED });
    const at = startedAt.toISOString();
    return summarize({ complete: false, incomplete: [UNDECLARED], windowFrom: at, windowTo: at, examined: 0, findings: 0, newItems: 0, resolved: 0, open: 0, passedOverDeleted: 0 });
  }

  const coverage = await readCoverage(accountId, live);
  const previousComplete = coverage?.lastRunComplete ?? true;
  const windowFrom = coverage?.discoveredThrough ? new Date(coverage.discoveredThrough.getTime() - COVERAGE_OVERLAP_MS) : CHECK_ORIGIN;
  const windowTo = new Date(startedAt.getTime() - IN_FLIGHT_MS);
  // Every write a run makes goes through the job fence: a run that has lost its
  // job (its time limit passed, or its lease lapsed and another took it) can
  // write nothing more, not even progress over its successor's.
  const setProgress = (step: "reading" | "recording", examined: number) =>
    fencedTransaction(db, (tx) => writeCoverage(accountId, live, { runProgress: { jobId, startedAt: startedAt.toISOString(), step, examined } }, tx));
  await setProgress("reading", 0);
  // One progress write in flight at a time; a count that arrives meanwhile is skipped, the next one catches up.
  let saving = false;
  const progress = (examined: number) => {
    if (saving) return;
    saving = true;
    setProgress("reading", examined)
      .catch((err: unknown) => {
        // A lost job is the comparison's to notice (the abort signal); only log the rest.
        if (!(err instanceof JobOwnershipLostError)) logger.warn({ err }, "[stripeCheck] progress could not be saved");
      })
      .finally(() => { saving = false; });
  };

  let outcome: CheckOutcome;
  let deferred = new Set<string>();
  let explained = new Set<string>();
  try {
    const { client, liveMode } = await deps.client();
    if (liveMode !== live) throw new Error("the Stripe mode changed as the check started");
    const openRows = await db.select({ objectId: stripeCheckItemsTable.objectId }).from(stripeCheckItemsTable)
      .where(itemsOf(accountId, live, true));
    outcome = await checkAgainstStripe({ stripe: client, live, windowFrom, windowTo, progress, signal: jobAbortSignal() }, [...new Set(openRows.map((r) => r.objectId))]);
    const recent = await inFlightObjectIds(client, deps.now());
    if (recent === null) outcome = { ...outcome, complete: false, incomplete: [...outcome.incomplete, "Stripe's recent events could not be read, so changes still being delivered could not be told apart"] };
    else deferred = recent;
    explained = await deps.missedObjectIds().catch(() => new Set<string>());
  } catch (err) {
    // A run stopped for losing its job ends here, writing nothing more.
    rethrowIfOwnershipLost(err);
    if (jobAbortSignal()?.aborted) throw new JobOwnershipLostError(jobId ?? 0, "the run was stopped while reading Stripe");
    logger.warn({ err }, "[stripeCheck] Stripe could not be reached");
    outcome = { complete: false, incomplete: ["Stripe could not be reached"], findings: [], examined: new Set(), passedOverDeleted: 0 };
  }

  await setProgress("recording", outcome.examined.size);
  const now = deps.now();
  const findings = outcome.findings.filter((f) => !f.relatedIds.some((id) => deferred.has(id)));
  // The record, the resolutions, the announcement marks, the coverage and the
  // History row commit together, and only while this run still owns its job.
  const { summary, newItems, open } = await fencedTransaction(db, async (tx) => {
    await recordFindings(tx, accountId, live, findings, explained, now);
    const resolved = outcome.complete ? await resolveVerified(tx, accountId, live, outcome.examined, outcome.findings, deferred, now) : 0;
    const newItems = await announceNew(tx, accountId, live, now);
    const open = await countOpen(tx, accountId, live);
    const summary = summarize({
      complete: outcome.complete,
      incomplete: outcome.incomplete,
      windowFrom: windowFrom.toISOString(),
      windowTo: windowTo.toISOString(),
      examined: outcome.examined.size,
      findings: findings.length,
      newItems,
      resolved,
      open,
      passedOverDeleted: outcome.passedOverDeleted,
    });
    await writeCoverage(accountId, live, {
      lastRunAt: now,
      lastRunComplete: outcome.complete,
      lastRunSummary: summary,
      runProgress: null,
      ...(outcome.complete ? { discoveredThrough: windowTo, lastCompleteRunAt: now } : {}),
    }, tx);
    // Every finished check is in admin History, under the automatic actor
    // (no actor id) or the admin who pressed Check now.
    await tx.insert(adminActionsTable).values({
      actorId: actor.kind === "admin" ? actor.adminId : null,
      action: "stripe_check_run" satisfies AdminAction,
      detail: { mode: modeName(live), ...summary },
    });
    return { summary, newItems, open };
  });

  // After the commit: the push and the completion record describe what committed.
  if (newItems > 0) {
    reportOperationalAlert("stripe_check", { newItems, open, mode: modeName(live) });
  } else if (!outcome.complete && previousComplete) {
    // Once on the change to incomplete; the health check stays unhealthy meanwhile (overdue).
    reportOperationalAlert("stripe_check", { newItems: 0, open, mode: modeName(live), incomplete: outcome.incomplete.slice(0, 3).join("; ") });
  }
  if (outcome.complete) await recordTaskCompleted("stripe_check");
  logger.info({ summary }, "[stripeCheck] run finished");
  return summary;
}

// ─── The job ────────────────────────────────────────────────────────────────

const handler: JobHandler = {
  async run(payload: unknown, row: ClaimedJobRow) {
    const p = (payload ?? {}) as { actor?: string };
    const actor: StripeCheckActor = p.actor && p.actor !== "schedule" ? { kind: "admin", adminId: p.actor } : { kind: "schedule" };
    try {
      const summary = await runStripeCheck(actor, row.id);
      return { ok: true, result: summary };
    } catch (err) {
      rethrowIfOwnershipLost(err);
      logger.error({ err }, "[stripeCheck] run failed");
      return terminalFailure("stripe_check_failed", err instanceof Error ? err.message : String(err));
    }
  },
};

export function registerStripeCheckHandler(): void {
  // A run is safe to repeat from the start: it re-reads everything and writes
  // only behind the job fence. So a run taken back from a stopped holder is
  // simply run again, at once, by a worker that keeps the fence.
  registerJobHandler(STRIPE_CHECK_QUEUE, handler, { lane: "bulk", executionLimitMs: 20 * 60_000, ...RESUMES_FROM_CHECKPOINTS });
}

/** Start a run; one already queued or running is returned instead of a second. */
export async function enqueueStripeCheck(actor: StripeCheckActor): Promise<{ jobId: number; alreadyRunning: boolean }> {
  const r = await enqueueJob({
    queue: STRIPE_CHECK_QUEUE,
    payload: { actor: actor.kind === "schedule" ? "schedule" : actor.adminId },
    dedupeKey: DEDUPE_KEY,
    maxAttempts: 1,
  });
  return { jobId: r.jobId, alreadyRunning: !r.inserted };
}

/** The least the scheduled step waits before looking again, so an early wake never spins. */
const MIN_FOLLOW_UP_MS = 5 * 60_000;

/**
 * The scheduled step: queue a run unless one ran inside the cadence. Every
 * server arms the timer, so this is what keeps several from each queuing a
 * run a day; the dedupe key keeps two from running at once.
 *
 * A skip says when to look again — when the next run is due, from the last
 * run of any kind — so a server started (or an admin's Check now pressed)
 * part-way through the day never pushes the next run a whole cadence later,
 * which would read as overdue on the health check.
 */
export async function scheduledStripeCheck(now = new Date()): Promise<{ followUpMs?: number }> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (accountId) {
    const coverage = await readCoverage(accountId, live);
    if (coverage?.lastRunAt) {
      const dueAt = coverage.lastRunAt.getTime() + STRIPE_CHECK_CADENCE_MS - 60 * 60_000;
      if (now.getTime() < dueAt) return { followUpMs: Math.max(dueAt - now.getTime(), MIN_FOLLOW_UP_MS) };
    }
  }
  await enqueueStripeCheck({ kind: "schedule" });
  return {};
}
