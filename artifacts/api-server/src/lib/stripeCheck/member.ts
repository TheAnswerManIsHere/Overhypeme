/**
 * @purpose Re-check one member against Stripe (plan PLAN_ADMIN_USERS_SUPPORT.md, *Re-check this member against Stripe*): the account-wide check's comparison and repairs narrowed to one member, run as a job an admin starts from the member's Billing tab, finding payments we hold no record of through the member's own Stripe customer, repairing only what Stripe binds to that member, and reporting in words what it read, matched, put right and could not establish.
 * @subsystem payments
 *
 * What it keeps from the account-wide run (run.ts), and what it does not:
 *
 *  - **The same comparison and the same repairs**, scoped (compare.ts,
 *    `CheckInput.member`; repair.ts): the webhook's own preparers, leases and
 *    fencing, the brake on removals (David, 2026-12-03, recorded at the head
 *    of run.ts) and its admin setting. Whether a repair may apply is that
 *    decision's; this adds no second policy.
 *  - **Only a complete read repairs or resolves anything.** A list read short,
 *    an unreadable object, Stripe unavailable, or recent events unreadable:
 *    nothing is applied, no item is resolved, and the result says what could
 *    not be established.
 *  - **Each repair must bind to this member.** `expectedUserId` refuses, before
 *    anything is applied, an object Stripe's answer gives to someone else; an
 *    object read through the member's customer that belongs to a different
 *    member is reported, never repaired.
 *  - **Each change carries its record.** A repair that changes something writes
 *    the member's History row (`member_stripe_repair`, naming the admin) in its
 *    own transaction.
 *  - **It reads and writes the worklist for the objects it read only.** New
 *    findings are recorded unannounced (the daily run sends the one push per
 *    item, as it does for its own); open items about an object this read
 *    examined resolve when nothing of their kind remains. Coverage, the
 *    account-wide run's discovery mark, is never moved, and no missed event is
 *    replayed: both belong to the whole account.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { asyncJobsTable, stripeCheckItemsTable, usersTable } from "@workspace/db/schema";
import { enqueueJob, registerJobHandler, RESUMES_FROM_CHECKPOINTS, terminalFailure, type ClaimedJobRow, type JobHandler } from "../asyncJobs";
import { fencedTransaction, jobAbortSignal, JobOwnershipLostError, rethrowIfOwnershipLost } from "../jobFence";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { logger } from "../logger";
import type { StripeApi } from "../stripeApi";
import { declaredAccountId, itemsOf, modeName } from "./state";
import { checkAgainstStripe, type CheckOutcome, type Finding } from "./compare";
import { isRepairable, type RepairOutcome } from "./repair";
import { recordMemberAction } from "../memberAudit";
import {
  brakeLimit,
  CHECK_ORIGIN,
  identity,
  IN_FLIGHT_MS,
  inFlightObjectIds,
  recordFindings,
  resolveVerified,
  stripeCheckDeps,
  UNDECLARED,
} from "./run";

export const MEMBER_STRIPE_CHECK_QUEUE = "stripe_check_member";
/** Findings judged across several objects, which a member's read cannot see all of: it records them, never resolves them. */
const ACCOUNT_WIDE_KINDS: ReadonlySet<string> = new Set(["two_billable_subscriptions", "catalogue_differs"]);
const dedupeKeyOf = (memberId: string) => `stripe-check-member:${memberId}`;

/** What a member's re-check found and did, in words the Billing tab shows. */
export interface MemberStripeCheckSummary {
  memberId: string;
  mode: "live" | "test";
  startedAt: string;
  finishedAt: string;
  /** False: something could not be read, so nothing was repaired or resolved. */
  complete: boolean;
  /** Why the read was incomplete, in words. */
  incomplete: string[];
  /** The member has no Stripe customer: only our own records could be read. */
  noCustomer: boolean;
  /** How many Stripe objects were read in full. */
  examined: number;
  /** Put right, each as the finding's sentence. */
  repaired: Array<{ sentence: string; removed: boolean }>;
  /** Not put right by a repair that was tried: failed, or refused (it belongs to someone else, or has no repair). */
  notRepaired: Array<{ sentence: string; outcome: "failed" | "refused"; reason: string }>;
  /** Would remove access or credits beyond the brake: not applied, left for a person. */
  held: string[];
  /** Still differing from Stripe after this re-check, each as its sentence (a person acts on these). */
  remaining: string[];
  /** Objects on the member's customer that belong to a different member: reported, never repaired. */
  foreign: string[];
  /** Open items about objects this read examined that are now resolved. */
  resolved: number;
}

interface Attempt {
  f: Finding;
  r: RepairOutcome;
}

/**
 * The repairs a complete read allows, for one member: everything with
 * removals refused first, then the removals within the brake (one member
 * counts as one; a limit of 0 holds every removal for a person).
 */
async function repairForMember(stripe: StripeApi, live: boolean, memberId: string, adminId: string, findings: Finding[], disputeCreations: ReadonlySet<string>, jobId: number | null): Promise<{ attempts: Attempt[]; held: Finding[] }> {
  const deps = stripeCheckDeps();
  const stopped = () => { if (jobAbortSignal()?.aborted) throw new JobOwnershipLostError(jobId ?? 0, "the re-check was stopped while repairing"); };
  const attempt = (f: Finding, allowRemoval: boolean) => deps.repair(
    { objectId: f.objectId, kind: f.kind, missedDisputeCreations: disputeCreations },
    {
      stripe, live, allowRemoval, actor: { kind: "admin", adminId }, jobId, sentence: f.sentence,
      expectedUserId: memberId,
      // The member's History row, in the repair's own transaction (the plan's History recording).
      onChange: (tx, { removed }) => recordMemberAction(tx, {
        memberId, actorId: adminId, action: "member_stripe_repair",
        detail: { jobId, objectId: f.objectId, kind: f.kind, sentence: f.sentence, removed },
      }),
    },
  );
  const attempts: Attempt[] = [];
  const removals: Finding[] = [];
  for (const f of findings) {
    if (f.action !== "repair" || !isRepairable(f.kind, f.objectId)) continue;
    stopped();
    const r = await attempt(f, false);
    if (r.outcome === "held") removals.push(f);
    else attempts.push({ f, r });
  }
  const held: Finding[] = [];
  // One member is one member reached; a limit of 0 holds every removal for a person.
  if (removals.length > 0 && (await brakeLimit()) < 1) held.push(...removals);
  else {
    for (const f of removals) {
      stopped();
      const r = await attempt(f, true);
      if (r.outcome === "held") held.push(f);
      else attempts.push({ f, r });
    }
  }
  return { attempts, held };
}

/** One member's re-check, start to end. Never throws for anything Stripe does. */
export async function runMemberStripeCheck(memberId: string, adminId: string, jobId: number | null = null): Promise<MemberStripeCheckSummary> {
  const deps = stripeCheckDeps();
  const startedAt = deps.now();
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  const [member] = await db.select({ id: usersTable.id, customerId: usersTable.stripeCustomerId }).from(usersTable).where(eq(usersTable.id, memberId)).limit(1);
  const base = { memberId, mode: modeName(live), startedAt: startedAt.toISOString(), noCustomer: !member?.customerId };
  const empty = { examined: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [], resolved: 0 };
  if (!member) return { ...base, ...empty, finishedAt: deps.now().toISOString(), complete: false, incomplete: ["this member no longer exists"] };
  if (!accountId) return { ...base, ...empty, finishedAt: deps.now().toISOString(), complete: false, incomplete: [UNDECLARED] };

  let outcome: CheckOutcome;
  let deferred = new Set<string>();
  let disputeCreations = new Set<string>();
  let stripe: StripeApi | null = null;
  try {
    const { client, liveMode } = await deps.client();
    if (liveMode !== live) throw new Error("the Stripe mode changed as the re-check started");
    stripe = client;
    // Open items about this member whose checkout no list reaches any more are read again by their id.
    const openRows = await db.select({ objectId: stripeCheckItemsTable.objectId }).from(stripeCheckItemsTable)
      .where(and(itemsOf(accountId, live, true), eq(stripeCheckItemsTable.userId, memberId)));
    outcome = await checkAgainstStripe({
      stripe: client, live, windowFrom: CHECK_ORIGIN, windowTo: new Date(startedAt.getTime() - IN_FLIGHT_MS),
      signal: jobAbortSignal(), member: { userId: memberId, customerId: member.customerId },
    }, [...new Set(openRows.map((r) => r.objectId))]);
    const recent = await inFlightObjectIds(client, deps.now());
    if (recent === null) outcome = { ...outcome, complete: false, incomplete: [...outcome.incomplete, "Stripe's recent events could not be read, so changes still being delivered could not be told apart"] };
    else deferred = recent;
    // No missed event is replayed here, so a repair recording a new dispute sends its admin alert itself
    // rather than leaving it to a replay that waits for the daily run (an alert sent twice is the accepted cost).
    disputeCreations = new Set<string>();
  } catch (err) {
    rethrowIfOwnershipLost(err);
    if (jobAbortSignal()?.aborted) throw new JobOwnershipLostError(jobId ?? 0, "the re-check was stopped while reading Stripe");
    logger.warn({ err, memberId }, "[stripeCheck] member re-check: Stripe could not be reached");
    outcome = { complete: false, incomplete: ["Stripe could not be reached"], findings: [], examined: new Set(), passedOverDeleted: 0, foreign: [] };
  }

  // A change still being delivered is not a finding yet: the webhook is on its way.
  const settled = (f: Finding) => !f.relatedIds.some((id) => deferred.has(id));
  let attempts: Attempt[] = [];
  let held: Finding[] = [];
  if (outcome.complete && stripe && deps.repairs) {
    ({ attempts, held } = await repairForMember(stripe, live, memberId, adminId, outcome.findings.filter(settled), disputeCreations, jobId));
  }
  const fixed = new Set(attempts.filter((a) => a.r.outcome === "repaired" || a.r.outcome === "nothing_to_change").map((a) => identity(a.f.objectId, a.f.kind)));
  // Every finding not put right, deferred ones included, still stands against resolving its item;
  // of those, the settled ones are what this re-check records.
  const stillFound = outcome.findings.filter((f) => !fixed.has(identity(f.objectId, f.kind)));
  const findings = stillFound.filter(settled);

  const now = deps.now();
  const resolved = await fencedTransaction(db, async (tx) => {
    // Findings unannounced: the daily run sends each one's push (run.ts, announceNew).
    await recordFindings(tx, accountId, live, findings, new Set(), now);
    // An item judged across several objects (two memberships billing) needs every one of them, which only the
    // account-wide read has: a member's read, through one customer, never resolves it.
    return outcome.complete ? resolveVerified(tx, accountId, live, outcome.examined, stillFound, deferred, now, ACCOUNT_WIDE_KINDS) : 0;
  });

  return {
    ...base,
    finishedAt: deps.now().toISOString(),
    complete: outcome.complete,
    incomplete: outcome.incomplete,
    examined: outcome.examined.size,
    repaired: attempts.flatMap((a) => (a.r.outcome === "repaired" ? [{ sentence: a.f.sentence, removed: a.r.removed }] : [])),
    notRepaired: attempts.flatMap((a) => (a.r.outcome === "failed" || a.r.outcome === "refused" ? [{ sentence: a.f.sentence, outcome: a.r.outcome, reason: a.r.reason }] : [])),
    held: held.map((f) => f.sentence),
    remaining: findings.map((f) => f.sentence),
    foreign: outcome.foreign,
    resolved,
  };
}

// ─── The job ────────────────────────────────────────────────────────────────

const handler: JobHandler = {
  async run(payload: unknown, row: ClaimedJobRow) {
    const p = (payload ?? {}) as { memberId?: string; adminId?: string };
    if (!p.memberId || !p.adminId) return terminalFailure("bad_payload", "the re-check names no member or no admin");
    try {
      return { ok: true, result: await runMemberStripeCheck(p.memberId, p.adminId, row.id) };
    } catch (err) {
      rethrowIfOwnershipLost(err);
      logger.error({ err, memberId: p.memberId }, "[stripeCheck] member re-check failed");
      return terminalFailure("member_stripe_check_failed", err instanceof Error ? err.message : String(err));
    }
  },
};

export function registerMemberStripeCheckHandler(): void {
  // Safe to repeat from the start, as the account-wide run is: it re-reads everything, and each repair is once by its ref.
  registerJobHandler(MEMBER_STRIPE_CHECK_QUEUE, handler, { lane: "bulk", executionLimitMs: 10 * 60_000, ...RESUMES_FROM_CHECKPOINTS });
}

/** Start a member's re-check; one already queued or running for them is returned instead of a second. */
export async function enqueueMemberStripeCheck(memberId: string, adminId: string): Promise<{ jobId: number; alreadyRunning: boolean }> {
  const r = await enqueueJob({ queue: MEMBER_STRIPE_CHECK_QUEUE, payload: { memberId, adminId }, dedupeKey: dedupeKeyOf(memberId), maxAttempts: 1 });
  return { jobId: r.jobId, alreadyRunning: !r.inserted };
}

/** The member's newest re-check as the Billing tab shows it: queued, reading, done with its result, or could not finish and why. */
export type MemberStripeCheckStatus =
  | { state: "none" }
  | { state: "queued" | "reading"; jobId: number; startedAt: string }
  | { state: "done"; jobId: number; startedAt: string; finishedAt: string; summary: MemberStripeCheckSummary }
  | { state: "failed"; jobId: number; startedAt: string; finishedAt: string; error: string };

export async function readMemberStripeCheck(memberId: string): Promise<MemberStripeCheckStatus> {
  const [job] = await db.select({
    id: asyncJobsTable.id, status: asyncJobsTable.status, result: asyncJobsTable.result, lastError: asyncJobsTable.lastError,
    createdAt: asyncJobsTable.createdAt, updatedAt: asyncJobsTable.updatedAt,
  }).from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, MEMBER_STRIPE_CHECK_QUEUE), eq(asyncJobsTable.dedupeKey, dedupeKeyOf(memberId))))
    .orderBy(desc(asyncJobsTable.id)).limit(1);
  if (!job) return { state: "none" };
  const startedAt = job.createdAt.toISOString();
  if (job.status === "pending" || job.status === "recovering") return { state: "queued", jobId: job.id, startedAt };
  if (job.status === "processing") return { state: "reading", jobId: job.id, startedAt };
  const finishedAt = job.updatedAt.toISOString();
  const summary = job.result as MemberStripeCheckSummary | null;
  if (job.status === "done" && summary && typeof summary === "object" && "complete" in summary) return { state: "done", jobId: job.id, startedAt, finishedAt, summary };
  return { state: "failed", jobId: job.id, startedAt, finishedAt, error: job.lastError ?? "The re-check stopped before it finished." };
}
