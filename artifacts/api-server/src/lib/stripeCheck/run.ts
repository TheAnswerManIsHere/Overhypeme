/**
 * @purpose One run of the automatic check against Stripe: reads Stripe through the comparison, records what it found on the worklist, resolves what a complete read shows put right, moves coverage, and raises one alert per newly found item — as a job on the job lanes, started daily or by an admin.
 * @subsystem payments
 *
 * Launch Phase 10, increments 4a and 4b (plan section E, *The check runs
 * itself*; Issue #1494). Each run does four things in order:
 *
 *  1. **Check**, writing nothing (compare.ts).
 *  2. **Repair** every finding repairable from Stripe, one at a time, as the
 *     automatic actor (repair.ts); one failure does not stop the rest. Only a
 *     complete read repairs anything: a run that could not read all of Stripe
 *     changes nothing.
 *  3. **Replay what is now safe to replay**: each missed Stripe event, through
 *     the admin replay path, except one about an object whose repair was held,
 *     failed or was refused — replaying it would apply the change that was held.
 *  4. **Record and escalate** what remains on the worklist.
 *
 * **The brake on removals (Q5: 1, David, 2026-12-03).** A repair that restores
 * access or grants credits applies without limit. One that ends access or
 * takes credits back applies only while the members such repairs reach in
 * this run stay at or under the admin setting `stripe_check_removal_brake`;
 * above it, none of them applies, each stays listed as held, and the run
 * alerts. Whether a repair removes is measured, not predicted: each repair is
 * first applied with removals refused (a removal rolls back and is counted),
 * then, within the limit, applied again with removals allowed.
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
  usersTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  type StripeCheckProgress,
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
import { isRepairable, repairFromStripe, type RepairActor, type RepairOutcome } from "./repair";
import { endedObjectsAmong, lockCheckObjects, SUPERSEDED_BY_ENDING } from "./endedRecords";
import { getConfigInt } from "../adminConfig";
import type { CatalogueComparison } from "../stripeCatalogue/compare";
import { catalogueFindings, catalogueObjectId } from "../stripeCatalogue/findings";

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
export const CHECK_ORIGIN = new Date("2026-10-28T00:00:00Z");
/** A change younger than this may still be on its way by webhook. */
export const IN_FLIGHT_MS = 15 * 60_000;
/** How often the check runs on its own. */
export const STRIPE_CHECK_CADENCE_MS = 24 * 60 * 60_000;
/** After an incomplete run, how soon the next is tried (Stripe was unreadable; the health check is red meanwhile). */
export const STRIPE_CHECK_RETRY_MS = 60 * 60_000;
/** The admin setting: how many members one run may remove access or credits from before it holds every removal. */
export const STRIPE_CHECK_BRAKE_KEY = "stripe_check_removal_brake";
export const STRIPE_CHECK_BRAKE_DEFAULT = 5;
/** How many repaired findings the run's summary lists in words. */
const REPAIRED_LISTED = 20;

export type StripeCheckActor = RepairActor;

// ─── Test seams ─────────────────────────────────────────────────────────────

export type MissedEvent = { id: string; type: string; objectIds: string[] };

/** Disputes whose creation event is missed: its replay sends the new-dispute alert (repair.ts, `noticesOwed`). */
export const missedDisputeCreationsOf = (missed: MissedEvent[] | null): Set<string> =>
  new Set((missed ?? []).filter((m) => m.type === "charge.dispute.created").flatMap((m) => m.objectIds));

export interface RunDeps {
  client: () => Promise<{ client: StripeApi; liveMode: boolean }>;
  now: () => Date;
  /** Missed Stripe events (the health check's own comparison), or null when they could not be listed. */
  missedEvents: () => Promise<MissedEvent[] | null>;
  /** Replays one missed event as the automatic actor. */
  replay: (eventId: string) => Promise<{ outcome: string }>;
  /** False: the run checks and records only (a seam for the comparison's own tests). */
  repairs: boolean;
  /** One repair (a seam, so a test can make one fail). */
  repair: typeof repairFromStripe;
  /** The active account's catalogue comparison (Phase 17, Plan 2, B3); never throws, an unreadable read is its outcome. */
  catalogue: (live: boolean) => Promise<CatalogueComparison>;
}
const realDeps: RunDeps = {
  client: () => getVerifiedStripeClient(),
  now: () => new Date(),
  missedEvents: async () => {
    // Imported at call time: the health check reads this module's state.
    const { compareStripeEvents } = await import("../operationalHealth");
    const c = await compareStripeEvents();
    return c.status === "ok" ? c.missing.map((m) => ({ id: m.id, type: m.type, objectIds: m.objectIds })) : null;
  },
  replay: async (eventId) => {
    const { replayStripeEvent } = await import("../stripeEventReplay");
    return replayStripeEvent(eventId, null);
  },
  repairs: true,
  repair: repairFromStripe,
  catalogue: async (live) => {
    const { compareTarget } = await import("../stripeCatalogue");
    return compareTarget(live ? "live" : "test");
  },
};
let deps: RunDeps = realDeps;
/** The seams a run uses, for the member re-check (member.ts), which shares them. */
export const stripeCheckDeps = (): RunDeps => deps;
export function __setStripeCheckDepsForTest(next: Partial<RunDeps> | null): void {
  deps = next ? { ...realDeps, ...next } : realDeps;
}

// ─── The run ────────────────────────────────────────────────────────────────

/** Ids named by events Stripe created in the last `IN_FLIGHT_MS`: changes still being delivered. */
export async function inFlightObjectIds(stripe: StripeApi, now: Date): Promise<Set<string> | null> {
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

export type Executor = Pick<typeof db, "insert" | "update" | "select" | "execute">;

async function writeCoverage(accountId: string, live: boolean, set: Partial<typeof stripeCheckCoverageTable.$inferInsert>, tx: Executor = db): Promise<void> {
  await tx.insert(stripeCheckCoverageTable).values({ accountId, livemode: live, ...set })
    .onConflictDoUpdate({ target: [stripeCheckCoverageTable.accountId, stripeCheckCoverageTable.livemode], set });
}

export const identity = (objectId: string, kind: string) => `${objectId}\u0000${kind}`;

/**
 * Record a run's findings on the worklist: a new item is inserted, an open
 * one re-verified, a resolved one reopened as a new episode. Which of them
 * are new is decided by `announceNew`, from `announced_at`.
 *
 * A finding of a kind an administrative ending supersedes, about an object
 * whose record an admin has ended, is dropped: decided under the objects'
 * locks, shared with the ending, so a run that read the record before it was
 * ended cannot reopen what the ending closed (endedRecords.ts; Issue #1820).
 *
 * Lock order, the ending's own: user rows, then check-object locks. Every
 * user row this transaction will reference while it holds an object lock —
 * each finding's member, and `alsoReferences` (the run's admin, named on its
 * History row) — is taken `FOR KEY SHARE` first, in id order. Otherwise an
 * item's foreign-key check could wait on a member row an ending holds while
 * that ending waits on this transaction's object lock.
 */
export async function recordFindings(tx: Executor, accountId: string, live: boolean, findings: Finding[], explained: Set<string>, now: Date, alsoReferences: string[] = []): Promise<void> {
  const superseded = findings.filter((f) => SUPERSEDED_BY_ENDING.has(f.kind)).map((f) => f.objectId);
  if (superseded.length > 0) {
    const users = [...new Set([...findings.map((f) => f.userId), ...alsoReferences].filter((u): u is string => !!u))].sort();
    if (users.length > 0) {
      await tx.select({ id: usersTable.id }).from(usersTable).where(inArray(usersTable.id, users)).orderBy(usersTable.id).for("key share");
    }
  }
  await lockCheckObjects(tx, accountId, live, superseded);
  const ended = await endedObjectsAmong(tx, live, superseded);
  for (const f of findings) {
    if (ended.has(f.objectId) && SUPERSEDED_BY_ENDING.has(f.kind)) continue;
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
export async function resolveVerified(tx: Executor, accountId: string, live: boolean, examined: Set<string>, found: Finding[], deferred: Set<string>, now: Date, keepKinds: ReadonlySet<string> = new Set()): Promise<number> {
  const open = await tx.select({ id: stripeCheckItemsTable.id, objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind })
    .from(stripeCheckItemsTable)
    .where(itemsOf(accountId, live, true));
  const still = new Set(found.map((f) => identity(f.objectId, f.kind)));
  const gone = open.filter((i) => !keepKinds.has(i.kind) && examined.has(i.objectId) && !deferred.has(i.objectId) && !still.has(identity(i.objectId, i.kind)));
  if (gone.length === 0) return 0;
  await tx.update(stripeCheckItemsTable)
    .set({ status: "resolved", resolvedAt: now, lastVerifiedAt: now })
    .where(and(inArray(stripeCheckItemsTable.id, gone.map((g) => g.id)), eq(stripeCheckItemsTable.status, "open")));
  return gone.length;
}

/** The kind the catalogue comparison records, which the payments read never resolves. */
const CATALOGUE_KIND = "catalogue_differs" as const;
const CATALOGUE_ONLY: ReadonlySet<string> = new Set([CATALOGUE_KIND]);

/**
 * Resolve the open catalogue findings a readable comparison no longer makes.
 * Called only after a readable comparison: an unreadable one resolves nothing,
 * and a comparison that read no mirror leaves the mirror's item as it is.
 */
async function resolveCatalogue(tx: Executor, accountId: string, live: boolean, found: Finding[], mirrorRead: boolean, now: Date): Promise<number> {
  const still = new Set(found.map((f) => f.objectId));
  // The mirror's item resolves only on a mirror that was read and agrees; a mirror not read is no evidence.
  if (!mirrorRead) still.add(catalogueObjectId("mirror"));
  const open = await tx.select({ id: stripeCheckItemsTable.id, objectId: stripeCheckItemsTable.objectId })
    .from(stripeCheckItemsTable)
    .where(and(itemsOf(accountId, live, true), eq(stripeCheckItemsTable.kind, CATALOGUE_KIND)));
  const gone = open.filter((i) => !still.has(i.objectId));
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

// ─── Repair and replay ──────────────────────────────────────────────────────

interface RepairStep {
  /** Identities (object, kind) of findings put right, or found already right: they leave the worklist. */
  fixed: Set<string>;
  summary: Pick<StripeCheckRunSummary, "repaired" | "repairedItems" | "notRepaired" | "brake" | "replayed" | "replayFailed" | "replayWithheld">;
}

/** The limit on members one run may remove access or credits from; a setting an admin changes on the Billing page, under the check. */
export async function brakeLimit(): Promise<number> {
  const n = await getConfigInt(STRIPE_CHECK_BRAKE_KEY, STRIPE_CHECK_BRAKE_DEFAULT);
  return Number.isInteger(n) && n >= 0 ? n : STRIPE_CHECK_BRAKE_DEFAULT;
}

/**
 * Step 2 and 3 of a run: repair what is repairable from Stripe, holding every
 * removal when they would reach more members than the brake allows, then
 * replay each missed event whose object's repair did not stay undone.
 */
async function repairAndReplay(stripe: StripeApi, live: boolean, findings: Finding[], missed: MissedEvent[] | null, inFlight: ReadonlySet<string>, jobId: number | null): Promise<RepairStep> {
  const fixed = new Set<string>();
  const repairedItems: NonNullable<StripeCheckRunSummary["repairedItems"]> = [];
  const notRepaired: NonNullable<StripeCheckRunSummary["notRepaired"]> = [];
  /** Objects whose repair stayed undone: a missed event about any of them is not replayed. */
  // Seeded with what this run left out as still being delivered: a change it never weighed against
  // the brake must not arrive through the replay of an older event about the same object (PR #1589 round 3).
  const blocked = new Set<string>(inFlight);
  const disputeCreations = missedDisputeCreationsOf(missed);
  let repaired = 0;
  const stopped = () => { if (jobAbortSignal()?.aborted) throw new JobOwnershipLostError(jobId ?? 0, "the run was stopped while repairing"); };

  const settle = (f: Finding, r: RepairOutcome): boolean => {
    if (r.outcome === "repaired" || r.outcome === "nothing_to_change") {
      fixed.add(identity(f.objectId, f.kind));
      if (r.outcome === "repaired") repaired += 1;
      if (r.outcome === "repaired" && repairedItems.length < REPAIRED_LISTED) {
        repairedItems.push({ objectId: f.objectId, kind: f.kind, userId: r.userId ?? f.userId, sentence: f.sentence, removed: r.removed });
      }
      return true;
    }
    if (r.outcome === "failed" || r.outcome === "refused") {
      notRepaired.push({ objectId: f.objectId, kind: f.kind, outcome: r.outcome, reason: r.reason });
      for (const id of f.relatedIds) blocked.add(id);
      return true;
    }
    return false; // held
  };
  const attempt = (f: Finding, allowRemoval: boolean) => deps.repair(
    { objectId: f.objectId, kind: f.kind, missedDisputeCreations: disputeCreations },
    { stripe, live, allowRemoval, actor: { kind: "schedule" }, jobId, sentence: f.sentence },
  );

  // First pass: everything, with removals refused. A removal rolls back and is counted.
  const removals: Array<{ f: Finding; userId: string | null }> = [];
  for (const f of findings) {
    if (f.action !== "repair" || !isRepairable(f.kind, f.objectId)) continue;
    stopped();
    const r = await attempt(f, false);
    if (!settle(f, r)) removals.push({ f, userId: r.outcome === "held" ? r.userId ?? f.userId : f.userId });
  }
  // The brake: members, not findings — one member's two removals are one member affected.
  const limit = await brakeLimit();
  const members = new Set(removals.map((x, i) => x.userId ?? `unknown-${i}`)).size;
  const engaged = members > limit;
  const held: string[] = [];
  if (engaged) {
    for (const { f } of removals) { held.push(f.objectId); for (const id of f.relatedIds) blocked.add(id); }
  } else {
    for (const { f } of removals) {
      stopped();
      const r = await attempt(f, true);
      if (!settle(f, r)) { held.push(f.objectId); for (const id of f.relatedIds) blocked.add(id); }
    }
  }

  // Replay what is now safe to replay. A replayed event finds the state already
  // right and changes nothing further; an event about something held stays missed.
  let replayed = 0;
  let replayFailed = 0;
  let replayWithheld = 0;
  for (const e of missed ?? []) {
    if (e.objectIds.some((id) => blocked.has(id))) { replayWithheld += 1; continue; }
    stopped();
    try {
      const r = await deps.replay(e.id);
      if (r.outcome === "failed" || r.outcome === "refused") replayFailed += 1;
      else replayed += 1;
    } catch (err) {
      logger.warn({ err, eventId: e.id }, "[stripeCheck] replay failed");
      replayFailed += 1;
    }
  }

  return {
    fixed,
    summary: {
      repaired,
      repairedItems,
      notRepaired,
      brake: { limit, members, engaged, held },
      replayed,
      replayFailed,
      replayWithheld,
    },
  };
}

export const UNDECLARED = "no Stripe account is declared for the active mode";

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
  const setProgress = (step: StripeCheckProgress["step"], examined: number) =>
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

  // Started now and read after the payments read: independent of it, and the slowest list this run makes.
  const cataloguePending = deps.catalogue(live).catch((err: unknown): CatalogueComparison => ({
    readable: false, readAt: deps.now().toISOString(), reason: err instanceof Error ? err.message : String(err),
  }));

  let outcome: CheckOutcome;
  let deferred = new Set<string>();
  let explained = new Set<string>();
  /** The health check's missed events, read once: "explained" for the record, and what step 3 replays (repairs claim no event). */
  let missed: MissedEvent[] | null = null;
  let stripe: StripeApi | null = null;
  try {
    const { client, liveMode } = await deps.client();
    if (liveMode !== live) throw new Error("the Stripe mode changed as the check started");
    stripe = client;
    const openRows = await db.select({ objectId: stripeCheckItemsTable.objectId }).from(stripeCheckItemsTable)
      .where(itemsOf(accountId, live, true));
    outcome = await checkAgainstStripe({ stripe: client, live, windowFrom, windowTo, progress, signal: jobAbortSignal() }, [...new Set(openRows.map((r) => r.objectId))]);
    const recent = await inFlightObjectIds(client, deps.now());
    if (recent === null) outcome = { ...outcome, complete: false, incomplete: [...outcome.incomplete, "Stripe's recent events could not be read, so changes still being delivered could not be told apart"] };
    else deferred = recent;
    missed = await deps.missedEvents().catch(() => null);
    explained = new Set((missed ?? []).flatMap((m) => m.objectIds));
  } catch (err) {
    // A run stopped for losing its job ends here, writing nothing more.
    rethrowIfOwnershipLost(err);
    if (jobAbortSignal()?.aborted) throw new JobOwnershipLostError(jobId ?? 0, "the run was stopped while reading Stripe");
    logger.warn({ err }, "[stripeCheck] Stripe could not be reached");
    outcome = { complete: false, incomplete: ["Stripe could not be reached"], findings: [], examined: new Set(), passedOverDeleted: 0, foreign: [] };
  }

  // The catalogue is its own read with its own outcome (Phase 17, Plan 2, B3):
  // whether it could be read changes nothing about the payments read, its
  // repairs or its replay, and an unreadable catalogue resolves no catalogue item.
  const catalogue = await cataloguePending;
  const catalogueFound = catalogue.readable ? catalogueFindings(catalogue) : [];

  let findings = outcome.findings.filter((f) => !f.relatedIds.some((id) => deferred.has(id)));
  // Every object a deferred change touches, by the findings' own relationships: none of them is replayed this run.
  const inFlight = new Set<string>(deferred);
  for (const f of outcome.findings) if (f.relatedIds.some((id) => deferred.has(id))) for (const id of f.relatedIds) inFlight.add(id);
  // Steps 2 and 3: only on a complete read. "Stripe did not answer" is never "Stripe says it ended".
  let repairStep: RepairStep | null = null;
  if (outcome.complete && stripe && deps.repairs) {
    await setProgress("repairing", outcome.examined.size);
    try {
      repairStep = await repairAndReplay(stripe, live, findings, missed, inFlight, jobId);
    } catch (err) {
      rethrowIfOwnershipLost(err);
      throw err;
    }
    const fixed = repairStep.fixed;
    findings = findings.filter((f) => !fixed.has(identity(f.objectId, f.kind)));
  }
  // A finding put right is not evidence its item remains.
  const stillFound = repairStep ? outcome.findings.filter((f) => !repairStep.fixed.has(identity(f.objectId, f.kind))) : outcome.findings;

  await setProgress("recording", outcome.examined.size);
  const now = deps.now();
  // The record, the resolutions, the announcement marks, the coverage and the
  // History row commit together, and only while this run still owns its job.
  const { summary, newItems, open } = await fencedTransaction(db, async (tx) => {
    await recordFindings(tx, accountId, live, [...findings, ...catalogueFound], explained, now, actor.kind === "admin" ? [actor.adminId] : []);
    const resolved = (outcome.complete ? await resolveVerified(tx, accountId, live, outcome.examined, stillFound, deferred, now, CATALOGUE_ONLY) : 0)
      + (catalogue.readable ? await resolveCatalogue(tx, accountId, live, catalogueFound, !!catalogue.mirror, now) : 0);
    const newItems = await announceNew(tx, accountId, live, now);
    const open = await countOpen(tx, accountId, live);
    const summary = summarize({
      complete: outcome.complete,
      incomplete: outcome.incomplete,
      windowFrom: windowFrom.toISOString(),
      windowTo: windowTo.toISOString(),
      examined: outcome.examined.size,
      findings: findings.length + catalogueFound.length,
      newItems,
      resolved,
      open,
      passedOverDeleted: outcome.passedOverDeleted,
      ...(repairStep?.summary ?? {}),
      catalogue: catalogue.readable
        ? { readable: true, findings: catalogueFound.length, mirrorInStep: catalogue.mirror ? catalogue.mirror.inStep : null }
        : { readable: false, reason: catalogue.reason },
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
  const brakeHeld = repairStep?.summary.brake?.engaged ? repairStep.summary.brake.held.length : 0;
  const brakeWasHeld = coverage?.lastRunSummary?.brake?.engaged === true;
  if (newItems > 0 || (brakeHeld > 0 && !brakeWasHeld)) {
    // The brake holding is pushed on the change to held, like an incomplete run; staying held is the health check's.
    reportOperationalAlert("stripe_check", { newItems, open, mode: modeName(live), ...(brakeHeld > 0 ? { heldByBrake: brakeHeld } : {}) });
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
      // An incomplete run is tried again within the hour, not the next day (the gap recorded in 4a).
      const dueAt = coverage.lastRunComplete === false
        ? coverage.lastRunAt.getTime() + STRIPE_CHECK_RETRY_MS
        : coverage.lastRunAt.getTime() + STRIPE_CHECK_CADENCE_MS - 60 * 60_000;
      if (now.getTime() < dueAt) return { followUpMs: Math.max(dueAt - now.getTime(), MIN_FOLLOW_UP_MS) };
    }
  }
  await enqueueStripeCheck({ kind: "schedule" });
  // The job runs on its own and finishes later; the scheduler's timer would
  // otherwise wait a whole cadence on the strength of a dispatch alone. Look
  // again within the hour: an incomplete run is then retried, and a complete
  // one answers with when the next is due (PR #1589 round 4).
  return { followUpMs: STRIPE_CHECK_RETRY_MS };
}

// ─── Repair from Stripe, pressed by an admin ────────────────────────────────

export type ItemRepairResult =
  | { outcome: "repaired" | "nothing_to_change" }
  | { outcome: "held" | "failed" | "refused"; reason: string };

/**
 * One open item's repair, run by an admin from the Billing panel: the same
 * repair the automatic run makes, with no brake (the admin is the person the
 * brake hands a removal to). The item is read from the worklist by its id —
 * nothing from the browser's row is trusted — and must belong to the active
 * mode's account. Repaired, or found already matching Stripe, it is resolved:
 * the repair re-read its object from Stripe and wrote what Stripe says.
 */
export async function repairItemAsAdmin(itemId: number, adminId: string): Promise<ItemRepairResult | null> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (!accountId) return { outcome: "refused", reason: UNDECLARED };
  const [item] = await db.select().from(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.id, itemId), itemsOf(accountId, live, true))).limit(1);
  if (!item) return null;
  if (item.action !== "repair" || !isRepairable(item.kind, item.objectId)) {
    return { outcome: "refused", reason: "No repair from Stripe applies to this item; a person has to act in Stripe's dashboard." };
  }
  let client: StripeApi;
  try {
    const verified = await deps.client();
    if (verified.liveMode !== live) return { outcome: "refused", reason: "The Stripe mode changed; reload the page." };
    client = verified.client;
  } catch (err) {
    logger.warn({ err }, "[stripeCheck] Stripe could not be reached for a repair");
    return { outcome: "failed", reason: "Stripe could not be reached." };
  }
  const missed = await deps.missedEvents().catch(() => null);
  const r = await repairFromStripe(
    { objectId: item.objectId, kind: item.kind, missedDisputeCreations: missedDisputeCreationsOf(missed) },
    { stripe: client, live, allowRemoval: true, actor: { kind: "admin", adminId }, sentence: item.sentence },
  );
  if (r.outcome === "repaired" || r.outcome === "nothing_to_change") {
    const now = deps.now();
    await db.update(stripeCheckItemsTable).set({ status: "resolved", resolvedAt: now, lastVerifiedAt: now })
      .where(and(eq(stripeCheckItemsTable.id, item.id), eq(stripeCheckItemsTable.status, "open")));
    return { outcome: r.outcome };
  }
  if (r.outcome === "held") return { outcome: "held", reason: "It would remove access or Hypium, and was not applied." };
  return { outcome: r.outcome, reason: r.reason };
}
