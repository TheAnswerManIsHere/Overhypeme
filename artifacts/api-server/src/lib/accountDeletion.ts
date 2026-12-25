/**
 * @purpose The one account deletion engine (launch Phase 5, plan S14): accepts a request under the admin population lock (sessions revoked, content hidden by the live rule in the same commit), advances it stage by stage by compare-and-set — subscriptions cancelled, the person told, a billing dispute holding the purge — and at its date purges the account under the owner's content lock: their files through preserve, their Overhypes, uploads and generations; their facts, comments, submissions and links kept and credited to a former member, and their reactions kept in the totals without their name — or, when an admin removed the account, those deleted and the surviving targets recounted; the user row last. Cancel wins any race it can win; every stage is idempotent and resumes where a crash left it.
 * @subsystem security
 */
import { dropOnPurge } from "./itemStatus";
import { openDisputeSql } from "./openDispute";
import { releaseVendorCopiesForAccount } from "./vendorCleanup";
import { recordMemberAction, scrubMemberActionsAtPurge } from "./memberAudit";
import { removeSupportAccessAtPurge } from "./supportViewing";
import { holdHandleAtPurge } from "./handles";
import { destroyFiles, holdBoundaryShared, preservationBlockedSql } from "./reports/preservation";
import { queueStoredFileDeletions } from "./storedFileDeletions";
import { keyOf } from "./reports/restrictions";
import { commentVisibleRaw } from "./comments/visibility";
import { db } from "@workspace/db";
import {
  accountDeletionRequestsTable,
  activityFeedTable,
  commentsTable,
  factsTable,
  heatEventsTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  overhypesTable,
  reactionsTable,
  stripeCheckoutRequestLedgerTable,
  supportRequestsTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  userGenerationCostsTable,
  usersTable,
  type AccountDeletionRequester,
  type AccountDeletionStage,
  type ReactionTargetType,
} from "@workspace/db/schema";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";

import { acquireAdminPopulationLock, assertAdminPopulationSurvives } from "./adminLockoutGuard";
import { isReachableAdminSql } from "./adminIdentity";
import { revokeUserSessions } from "./auth";
import { aiImageIsOwnersOwn, deletionStamp, lockOwnerContent } from "./contentVisibility";
import {
  buildAccountDeletionCancelledEmail,
  buildAccountDeletionScheduledEmail,
  buildUnfinishedAccountDeletionEmail,
  sendEmail,
} from "./email";
import { logger } from "./logger";
import { ObjectStorageService } from "./objectStorage";
import { lockReactionTargets, refreshTargetCounts } from "./reactions";
import { holdHeatLock, recomputeHeat } from "./heat";
import { getSiteBaseUrl } from "./siteUrl";
import { aiImageObjectPaths, enlargedPathsSql } from "./objectAccess";
import { photoEnlargedPathsSql, uploadObjectPaths } from "./enlargements/files";
import { overhypeEnlargedPathsSql, overhypeFilePaths } from "./enlargements/overhypes";
import { blankRequestIdsForAccount } from "./costLedger/record";
import { keepReturnedSpendAtPurge } from "./costLedger/uncovered";
import { BILLABLE_SUBSCRIPTION_STATUSES } from "./billableSubscriptions";


/** The cooling-off before a self-service deletion is purged (David, pick 1). */
export const DELETION_COOLING_OFF_DAYS = 14;

/** A self-registration still not onboarded this long after it was created is scheduled for deletion (David, answer 6). */
export const NEVER_ONBOARDED_AFTER_DAYS = 30;

/** What a purged account's picture attempts keep in place of the description of their photo. */
export const CLEARED_PHOTO_DESCRIPTION = { cleared: "account deleted" } as const;

/** At most this many never-onboarded accounts are scheduled per worker run; the next run takes the rest. */
const NEVER_ONBOARDED_BATCH = 100;


const adr = accountDeletionRequestsTable;

/** A request that is neither cancelled nor finished. */
const active = (userId: string) => and(eq(adr.userId, userId), isNull(adr.cancelledAt), ne(adr.stage, "done"));

// ── Accept and cancel ─────────────────────────────────────────────────

export type AcceptOutcome =
  | { status: "accepted"; purgeAfter: Date }
  | { status: "already_pending"; purgeAfter: Date }
  | { status: "not_found" };

/**
 * Accepts a deletion request: in one transaction under the admin population
 * lock (so it can never remove the last administrator; throws
 * `AdminLockoutError`), the request row is written and every session of the
 * person is deleted. From that commit their content is hidden (the live rule
 * reads the request) and they can only cancel. A repeated request returns the
 * pending one unchanged; a request after a cancel starts a new window.
 * The non-destructive stages are kicked right after the commit; the hourly
 * worker finishes whatever that kick did not. A request by `unonboarded` is
 * re-checked on the locked user row (`neverOnboarded`): an account that has
 * finished onboarding since it was selected is left alone, answering
 * `not_found`, whoever the caller is. `takeOver` (an admin removing the
 * account) makes a pending request the admin's, so the purge applies the
 * admin rule (David, 2026-11-02, answer 1: deleted "when an admin removes the
 * account"); without it a pending request keeps who asked.
 */
export async function acceptAccountDeletion(
  userId: string,
  opts: {
    requestedBy: AccountDeletionRequester; purgeAfter?: Date; now?: Date; kick?: boolean; takeOver?: boolean;
    /** An admin's operation, recorded in this transaction (PLAN_ADMIN_USERS_SUPPORT.md, "History recording"). */
    audit?: { actorId: string | null; action: "member_deletion_purge_now"; detail?: Record<string, unknown> };
  },
): Promise<AcceptOutcome> {
  const now = opts.now ?? new Date();
  const purgeAfter = opts.purgeAfter ?? new Date(now.getTime() + DELETION_COOLING_OFF_DAYS * 86_400_000);
  const outcome = await db.transaction(async (tx): Promise<AcceptOutcome> => {
    await acquireAdminPopulationLock(tx);
    // The owner's content lock, so a content purge already past its in-lock
    // re-check finishes before this acceptance hides the owner's content, and
    // one after it sees the request (plan S14). Lock order: population, then
    // owner, then the user row — the account purge holds the owner lock while
    // it deletes the user row, so the reverse order here could deadlock.
    await lockOwnerContent(tx, userId);
    const premise = opts.requestedBy === "unonboarded" ? neverOnboarded(now) : undefined;
    const [user] = await tx.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.id, userId), premise)).for("update");
    if (!user) return { status: "not_found" };
    const [pending] = await tx.select({ purgeAfter: adr.purgeAfter }).from(adr).where(active(userId));
    if (opts.audit) {
      await recordMemberAction(tx, { memberId: userId, actorId: opts.audit.actorId, action: opts.audit.action, detail: { ...opts.audit.detail, hadPendingRequest: !!pending } });
    }
    if (pending) {
      // An admin's purge-now brings a pending request's date forward, and an
      // admin's removal takes the request over; nothing else changes it.
      const next = opts.purgeAfter && opts.purgeAfter < pending.purgeAfter ? opts.purgeAfter : pending.purgeAfter;
      if (next !== pending.purgeAfter || opts.takeOver) {
        await tx.update(adr).set({ purgeAfter: next, ...(opts.takeOver ? { requestedBy: opts.requestedBy } : {}) }).where(active(userId));
      }
      return { status: "already_pending", purgeAfter: next };
    }
    // Only an account that can reach the console can be the last one that can.
    const [isAdmin] = await tx.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.id, userId), isReachableAdminSql()));
    if (isAdmin) await assertAdminPopulationSurvives(tx, userId);
    await tx
      .insert(adr)
      .values({ userId, requestedAt: now, purgeAfter, requestedBy: opts.requestedBy, stage: "accepted", stageUpdatedAt: now })
      .onConflictDoUpdate({
        // A cancelled (or finished-then-restored) row restarts as a new request.
        target: adr.userId,
        set: {
          requestedAt: now, purgeAfter, requestedBy: opts.requestedBy, cancelledAt: null,
          stage: "accepted", stageUpdatedAt: now, holdReason: null, lastError: null, attempts: 0,
        },
      });
    await revokeUserSessions(tx, userId);
    return { status: "accepted", purgeAfter };
  });
  // A caller that advances the request itself (the admin purge-now) asks for no kick.
  if (outcome.status === "accepted" && opts.kick !== false) kick(userId);
  return outcome;
}

export type CancelOutcome = "cancelled" | "not_pending" | "too_late";

/**
 * Cancels a pending deletion: one compare-and-set on a request not yet
 * purging, so a cancel and the purge can never both win. The person's content
 * is live again at once (whatever they had deleted by hand stays deleted), and
 * an email confirms it. Their sessions are not restored: they sign in again.
 */
export async function cancelAccountDeletion(
  userId: string,
  opts: { notify?: boolean; /** An admin keeping the account on its owner's behalf, recorded with the cancel. */ audit?: { actorId: string | null } } = {},
): Promise<CancelOutcome> {
  const [row] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(adr)
      .set({ cancelledAt: new Date(), holdReason: null, lastError: null })
      .where(and(active(userId), notInArray(adr.stage, ["purging", "done"])))
      .returning({ userId: adr.userId, billingUnsettled: adr.billingUnsettled, requestedBy: adr.requestedBy });
    if (rows[0] && opts.audit) {
      await recordMemberAction(tx, { memberId: userId, actorId: opts.audit.actorId, action: "member_deletion_cancelled", detail: { requestedBy: rows[0].requestedBy } });
    }
    return rows;
  });
  if (!row) {
    const [existing] = await db.select({ stage: adr.stage }).from(adr).where(active(userId));
    return existing ? "too_late" : "not_pending";
  }
  // A subscription the engine already cancelled whose local record has not
  // caught up is still the engine's to settle: keeping the account must not
  // leave a cancelled subscription granting access (refresh only, never cancel).
  if (row.billingUnsettled) {
    void settleBilling(userId).catch((err: unknown) =>
      logger.warn({ err, userId }, "[account-deletion] billing refresh after cancel did not finish; the worker resumes it"),
    );
  }
  if (opts.notify !== false) {
    const [user] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId));
    if (user?.email) {
      await sendEmail({ to: user.email, kind: "account_deletion_cancelled", ...buildAccountDeletionCancelledEmail(getSiteBaseUrl(), { unfinished: row.requestedBy === "unonboarded" }) })
        .catch((err: unknown) => logger.warn({ err, userId }, "[account-deletion] cancel email not queued"));
    }
  }
  return "cancelled";
}

/** The pending request of an account, for the cancel screen and the admin panel; null when none. */
export async function pendingDeletion(userId: string) {
  const [row] = await db.select().from(adr).where(active(userId));
  return row ?? null;
}

export type AdminPurgeOutcome = { status: "not_found" } | { status: "advanced"; stage: AdvanceResult };

/**
 * An admin's purge-now: accepts (or brings forward) the request with a purge
 * date of now and runs the engine at once. `takeOver` is the user editor's
 * permanent delete, which makes a member's own pending request the admin's;
 * the deletion panel's "Purge now" leaves who asked as it is. A failed stage
 * throws after the engine has recorded it; the hourly worker resumes it.
 */
export async function adminPurgeNow(userId: string, opts: { takeOver: boolean; actorId?: string | null }): Promise<AdminPurgeOutcome> {
  const accepted = await acceptAccountDeletion(userId, {
    requestedBy: "admin", purgeAfter: new Date(), kick: false, takeOver: opts.takeOver,
    audit: { actorId: opts.actorId ?? null, action: "member_deletion_purge_now", detail: { takeOver: opts.takeOver } },
  });
  if (accepted.status === "not_found") return { status: "not_found" };
  return { status: "advanced", stage: await advanceAccountDeletion(userId) };
}

/** The admin purge routes' answer for the stage the engine reached. */
export function purgeNowBody(stage: AdvanceResult) {
  return {
    success: true,
    deleted: stage === "done",
    stage,
    ...(stage === "held" ? { message: "Held: an open billing dispute on this account. The purge runs when it resolves." } : {}),
  };
}

/** One row of the admin deletion panel. */
export interface AdminDeletionRow {
  userId: string;
  email: string | null;
  displayName: string | null;
  requestedBy: AccountDeletionRequester;
  requestedAt: Date;
  purgeAfter: Date;
  stage: AccountDeletionStage;
  stageUpdatedAt: Date;
  holdReason: string | null;
  lastError: string | null;
  attempts: number;
  /** Kept by its owner, but a subscription the engine cancelled is not settled yet (the worker retries it hourly). */
  keptWithBillingUnsettled: boolean;
}

/** The most rows the admin panel shows; more is a sign of a fault, not a page to scroll. */
const ADMIN_PANEL_LIMIT = 200;

/**
 * What the admin deletion panel lists: every request still in progress, and
 * every kept account whose billing clean-up is unfinished, so neither a stuck
 * purge nor a stuck refresh is invisible. Rows with an error come first, then
 * the soonest purge.
 */
export async function listDeletionRequestsForAdmin(): Promise<AdminDeletionRow[]> {
  const rows = await db
    .select({
      userId: adr.userId,
      email: usersTable.email,
      displayName: usersTable.displayName,
      requestedBy: adr.requestedBy,
      requestedAt: adr.requestedAt,
      purgeAfter: adr.purgeAfter,
      stage: adr.stage,
      stageUpdatedAt: adr.stageUpdatedAt,
      holdReason: adr.holdReason,
      lastError: adr.lastError,
      attempts: adr.attempts,
      keptWithBillingUnsettled: sql<boolean>`${adr.cancelledAt} IS NOT NULL`,
    })
    .from(adr)
    .innerJoin(usersTable, eq(usersTable.id, adr.userId))
    .where(or(
      and(isNull(adr.cancelledAt), ne(adr.stage, "done")),
      and(isNotNull(adr.cancelledAt), eq(adr.billingUnsettled, true)),
    ))
    .orderBy(sql`${adr.lastError} IS NULL`, adr.purgeAfter)
    .limit(ADMIN_PANEL_LIMIT);
  return rows;
}

// ── Advancing ─────────────────────────────────────────────────────────

/**
 * A request's generation is its `requested_at` as the database stores it, to
 * the microsecond, carried as UTC text. A JavaScript Date keeps milliseconds
 * only, so a generation read into one would never match a row written with
 * finer digits (the column default, a SQL repair, a script) and every fence on
 * it would fail (#1475). The text is session-independent ISO 8601, which
 * Postgres reads back exactly.
 */
const generationOf = sql<string>`to_char(${adr.requestedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const isGeneration = (generation: string): SQL => sql`${adr.requestedAt} = ${generation}::timestamptz`;

/**
 * The most passes one advance makes. A request needs at most four (three
 * stage changes and the purge) plus one re-read per lost race; a run that
 * reaches this is making no progress, and ends with a recorded error rather
 * than holding up the worker.
 */
const MAX_ADVANCE_PASSES = 12;

/**
 * Moves a request from one stage to the next only if it is still the request
 * that was read (`generation`, its `requested_at`), still active and still at
 * the first stage, and `premises` — whatever else the decision rested on —
 * still hold. A cancel and re-request rewrites the same row with a new
 * `requested_at`, so work decided for one request can never advance another.
 */
async function compareAndSet(
  userId: string,
  generation: string,
  from: AccountDeletionStage[],
  to: AccountDeletionStage,
  extra: Partial<typeof adr.$inferInsert> = {},
  premises?: SQL,
): Promise<boolean> {
  const rows = await db
    .update(adr)
    .set({ stage: to, stageUpdatedAt: new Date(), lastError: null, ...extra })
    .where(and(active(userId), isGeneration(generation), inArray(adr.stage, from), premises))
    .returning({ userId: adr.userId });
  return rows.length > 0;
}

async function recordFailure(userId: string, generation: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await db
    .update(adr)
    .set({ lastError: message.slice(0, 1000), attempts: sql`${adr.attempts} + 1` })
    .where(and(eq(adr.userId, userId), isGeneration(generation)));
}

/** Runs `advanceAccountDeletion` without waiting for it: the request is already safe, the worker is the recovery. */
function kick(userId: string): void {
  void advanceAccountDeletion(userId).catch((err: unknown) =>
    logger.warn({ err, userId }, "[account-deletion] kick did not finish; the worker resumes it"),
  );
}

/**
 * Cancels every subscription of the person that still bills or could resume
 * billing, and refreshes each source so membership recomputes from what
 * remains (an admin grant or a lifetime purchase survives). One already
 * cancelled or gone at Stripe counts as done.
 */
async function cancelSubscriptions(userId: string): Promise<void> {
  const subs = await db
    .select({ subscriptionId: membershipEntitlementsTable.providerRef })
    .from(membershipEntitlementsTable)
    .where(and(
      eq(membershipEntitlementsTable.userId, userId),
      eq(membershipEntitlementsTable.sourceType, "stripe_subscription"),
      inArray(membershipEntitlementsTable.lifecycleStatus, [...BILLABLE_SUBSCRIPTION_STATUSES]),
    ));
  if (subs.length === 0) return;
  // From the first cancel until every source has caught up, the engine owes a
  // refresh even if the person keeps their account (`settleBilling`).
  await markBillingUnsettled(userId);
  for (const { subscriptionId } of subs) {
    if (!subscriptionId) continue;
    // A cancel in flight: until its return is recorded, no settlement may
    // trust an observation made shortly after it started (a crash before the
    // return is recorded leaves this set, which is the point).
    await db.update(adr).set({ billingCancelStartedAt: new Date() }).where(eq(adr.userId, userId));
    try {
      await billing.cancel(subscriptionId);
    } catch (err) {
      const code = (err as { code?: string }).code;
      const alreadyGone = code === "resource_missing" || /canceled|cancelled/i.test(err instanceof Error ? err.message : "");
      if (!alreadyGone) throw err;
    }
    // A cancel has returned: any settlement whose observations began before
    // now may have seen the subscription still active, so its clear must not
    // land. Committed before this cancel's own refresh, whose failure is what
    // would otherwise be lost.
    await markBillingUnsettled(userId);
    await refreshOrThrow(subscriptionId, userId);
  }
}

/**
 * Raises the billing marker and bumps its version, so a settlement begun
 * before this moment cannot clear it; also records that no cancel is in
 * flight (the one before it, if any, has returned).
 */
async function markBillingUnsettled(userId: string): Promise<void> {
  await db
    .update(adr)
    .set({ billingUnsettled: true, billingVersion: sql`${adr.billingVersion} + 1`, billingCancelStartedAt: null })
    .where(eq(adr.userId, userId));
}

/** Longer than any one Stripe call can take: a cancel started this long before an observation has resolved at Stripe. */
const CANCEL_SETTLE_BOUND_MS = 10 * 60 * 1000;

/**
 * Refreshes one subscription source and throws when the refresh did not apply
 * (a busy source lease, a failed retrieval, a verification refusal): the stage
 * stays where it is, the reason is recorded, and the worker retries. The
 * engine's stance for any Stripe state it cannot reconcile is "pending,
 * visible, retried", never "advance anyway".
 */
async function refreshOrThrow(subscriptionId: string, userId: string): Promise<void> {
  const result = await billing.refresh(subscriptionId, userId);
  if (!result.applied) throw new Error(`Stripe subscription ${subscriptionId}: local refresh not applied (${result.reason ?? "unknown"})`);
}

/**
 * For a request cancelled while its billing was unsettled: refreshes (never
 * cancels) every subscription source of the person still recorded as billable,
 * so a subscription the engine cancelled stops granting access while one it
 * never reached stays as Stripe says. Clears the flag once all applied.
 */
async function settleBilling(userId: string): Promise<void> {
  const observedFrom = new Date();
  const [marker] = await db.select({ version: adr.billingVersion }).from(adr).where(eq(adr.userId, userId));
  if (!marker) return;
  const subs = await db
    .select({ subscriptionId: membershipEntitlementsTable.providerRef })
    .from(membershipEntitlementsTable)
    .where(and(
      eq(membershipEntitlementsTable.userId, userId),
      eq(membershipEntitlementsTable.sourceType, "stripe_subscription"),
      inArray(membershipEntitlementsTable.lifecycleStatus, [...BILLABLE_SUBSCRIPTION_STATUSES]),
    ));
  // `marker.version` was read before any observation: a cancel returning
  // meanwhile bumps it, and the clear below then does not land.
  for (const { subscriptionId } of subs) if (subscriptionId) await refreshOrThrow(subscriptionId, userId);
  await db
    .update(adr)
    .set({ billingUnsettled: false })
    .where(and(
      eq(adr.userId, userId),
      isNotNull(adr.cancelledAt),
      eq(adr.billingVersion, marker.version),
      // No cancel in flight whose result these observations could predate
      // (one that never recorded its return — a crash — only once it is
      // older than any Stripe call can take).
      or(isNull(adr.billingCancelStartedAt), lt(adr.billingCancelStartedAt, new Date(observedFrom.getTime() - CANCEL_SETTLE_BOUND_MS))),
    ));
}

/**
 * The two Stripe calls the engine makes: cancel a subscription now, then
 * refresh its source so membership recomputes. Replaced by tests
 * (`__setAccountDeletionBillingForTests`); the real ones load the Stripe
 * client lazily, so a run with no subscriptions never touches it.
 */
export interface AccountDeletionBilling {
  cancel(subscriptionId: string): Promise<void>;
  /** `applied: false` (with a reason) when the local source did not take the refresh. */
  refresh(subscriptionId: string, userId: string): Promise<{ applied: boolean; reason?: string }>;
}

const realBilling: AccountDeletionBilling = {
  async cancel(subscriptionId) {
    const { getUncachableStripeClient } = await import("./stripeClient");
    await (await getUncachableStripeClient()).subscriptions.cancel(subscriptionId);
  },
  async refresh(subscriptionId, userId) {
    const { getUncachableStripeClient } = await import("./stripeClient");
    const { refreshSubscriptionSource } = await import("./membershipRefresh");
    const result = await refreshSubscriptionSource(await getUncachableStripeClient(), subscriptionId, { expectedUserId: userId, transitionEvent: "account_deletion" });
    return { applied: result.applied, reason: result.applied ? undefined : String((result as { reason?: unknown }).reason ?? "") };
  },
};

let billing: AccountDeletionBilling = realBilling;

/** Tests only: swap the Stripe calls; returns the restore (the repo's `__…ForTests` convention). */
export function __setAccountDeletionBillingForTests(fake: AccountDeletionBilling): () => void {
  billing = fake;
  return () => { billing = realBilling; };
}

/** A billing dispute is still open for the person: the purge waits for it (lib/openDispute.ts). */
const disputeOpen = (userId: string): SQL => openDisputeSql(userId);

export async function openDispute(userId: string): Promise<boolean> {
  const rows = await db.execute(sql`SELECT ${disputeOpen(userId)} AS open`);
  return Boolean((rows.rows[0] as { open?: boolean } | undefined)?.open);
}

let beforePurgeClaim: ((userId: string) => Promise<void>) | null = null;

/** Tests only: run `fn` between the purge decision and its claim, where a stale worker would sit. */
export function __setBeforePurgeClaimForTests(fn: (userId: string) => Promise<void>): () => void {
  beforePurgeClaim = fn;
  return () => { beforePurgeClaim = null; };
}

let beforePurgeTransaction: ((userId: string) => Promise<void>) | null = null;

/** Tests only: run `fn` after the purge deleted the files and before its locked transaction, where an admin's takeover can land. */
export function __setBeforePurgeTransactionForTests(fn: (userId: string) => Promise<void>): () => void {
  beforePurgeTransaction = fn;
  return () => { beforePurgeTransaction = null; };
}

export type AdvanceResult = AccountDeletionStage | "cancelled" | "gone";

/**
 * Advances one request as far as it can go now and returns the stage it
 * reached. Each step is a compare-and-set from the stage before, so a crash or
 * a concurrent run resumes or no-ops rather than repeating a destructive step.
 */
export async function advanceAccountDeletion(userId: string, now = new Date()): Promise<AdvanceResult> {
  for (let pass = 1; ; pass++) {
    const [row] = await db.select({ ...getTableColumns(adr), generation: generationOf }).from(adr).where(eq(adr.userId, userId));
    if (!row) return "gone";
    if (row.cancelledAt) return "cancelled";
    const { generation } = row;
    try {
      if (pass > MAX_ADVANCE_PASSES) {
        throw new Error(`Account deletion made no progress in ${MAX_ADVANCE_PASSES} passes at stage ${row.stage}; every compare-and-set missed`);
      }
      switch (row.stage) {
        case "accepted":
          await cancelSubscriptions(userId);
          if (!(await compareAndSet(userId, generation, ["accepted"], "subscription_cancelled", { billingUnsettled: false }))) continue;
          break;
        case "subscription_cancelled": {
          // An admin's purge-now tells no one; a scheduled deletion is told its
          // date, and an unfinished sign-up is told why it is going.
          if (row.requestedBy !== "admin") {
            const [user] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId));
            if (user?.email) {
              const keepUrl = `${getSiteBaseUrl()}/account/deletion`;
              await sendEmail({
                to: user.email,
                kind: "account_deletion_scheduled",
                ...(row.requestedBy === "unonboarded"
                  ? buildUnfinishedAccountDeletionEmail(row.purgeAfter, keepUrl)
                  : buildAccountDeletionScheduledEmail(row.purgeAfter, keepUrl)),
              });
            }
          }
          if (!(await compareAndSet(userId, generation, ["subscription_cancelled"], "notified"))) continue;
          break;
        }
        case "notified":
        case "held":
          if (row.purgeAfter > now) return row.stage;
          if (await openDispute(userId)) {
            if (row.stage === "notified") await compareAndSet(userId, generation, ["notified"], "held", { holdReason: "An open billing dispute on this account's purchases" });
            return "held";
          }
          await beforePurgeClaim?.(userId);
          // The claim restates both premises it was decided on — the deadline
          // has passed and no dispute is open — in the same statement.
          if (!(await compareAndSet(userId, generation, ["notified", "held"], "purging", { holdReason: null },
            and(lte(adr.purgeAfter, now), sql`NOT ${disputeOpen(userId)}`)))) continue;
          break;
        case "purging":
          await purgeAccount(userId);
          return "done";
        case "done":
          return "done";
      }
    } catch (err) {
      await recordFailure(userId, generation, err);
      throw err;
    }
  }
}

// ── The purge ─────────────────────────────────────────────────────────

/** Every storage object the person owns, collected by owner rather than only through their Overhypes. */
async function ownedObjects(userId: string): Promise<string[]> {
  const [overhypes, uploads, generated] = await Promise.all([
    // Each Overhype with its larger file (D5).
    db.select({ slug: overhypesTable.permalinkSlug, filePath: overhypesTable.filePath, enlargedPaths: overhypeEnlargedPathsSql }).from(overhypesTable).where(eq(overhypesTable.createdById, userId)),
    // Each photo with the larger copy "Max it" made of it (D4).
    db.select({ objectPath: uploadImageMetadataTable.objectPath, enlargedPaths: photoEnlargedPathsSql }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, userId)),
    // A fact gallery's background is everyone's: never destroyed with the account it was filed under.
    db.select({ storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath, enlargedPaths: enlargedPathsSql }).from(userAiImagesTable).where(and(eq(userAiImagesTable.userId, userId), aiImageIsOwnersOwn(userAiImagesTable))),
  ]);
  return [
    ...overhypes.flatMap(overhypeFilePaths),
    ...uploads.flatMap(uploadObjectPaths),
    ...generated.flatMap(aiImageObjectPaths),
  ];
}

/**
 * The destructive stage, run only from `purging`. Objects first, through
 * preserve-before-change (the 7-day backup keeps them, S15); a failure leaves
 * the request at `purging` with the error recorded, and the next run retries
 * (a key already gone counts as deleted). Then, in one transaction under the
 * owner's content lock (shared with the content purger), the rows, the
 * reaction recount and the user row. Never the photo an Overhype was made from
 * unless it is the person's own upload, and never a quarantine record:
 * `quarantined_overhypes` and `ncmec_reports` keep their rows with the person set
 * null by their foreign keys.
 */
/**
 * What the purge keeps (David, 2026-11-02): when the person leaves on their own
 * (or an unfinished sign-up is cleaned up), the reactions they cast stay
 * in every total without their name, and their comments, submissions awaiting
 * review and links stay, credited to a former member — like their facts. When
 * an admin removes the account, the likely-abuse case, those are deleted and
 * the totals recounted. Their Overhypes, photos and images go either way.
 */
async function purgeAccount(userId: string): Promise<void> {
  const storage = new ObjectStorageService();
  const paths = await ownedObjects(userId);
  // A few at a time: each delete is a preserve-then-delete round trip, most
  // of an Overhype's candidate keys are absent, and the admin purge-now waits on it.
  // Through the preservation boundary (launch Phase 9, increment 2): a file an
  // unsatisfied claim protects is kept, and the claim still names it after
  // the rows below are gone.
  const { kept } = await destroyFiles(storage, paths);
  await beforePurgeTransaction?.(userId);

  await db.transaction(async (tx) => {
    // The heat lock comes before every row lock (lib/heat.ts): an admin's
    // removal deletes the person's heat events and recomputes their facts.
    await holdHeatLock(tx, "shared");
    await lockOwnerContent(tx, userId);
    // Who asked is read here, under the owner lock an admin's takeover also
    // takes: a takeover that lands while the files were being deleted applies.
    const [still] = await tx.select({ stage: adr.stage, requestedBy: adr.requestedBy }).from(adr).where(and(active(userId), eq(adr.stage, "purging"))).for("update");
    if (!still) return;
    const removedByAdmin = still.requestedBy === "admin";
    // The files a claim kept are still the departed account's: they are queued
    // to go once no claim names them, since the rows that would find them go
    // below (Codex, PR #1517 round 9). The queue deletes through the same
    // preservation boundary, so a file child safety holds stays.
    await queueStoredFileDeletions(tx, kept, "account_purge_preserved");

    // Material an unsatisfied preservation claim names (launch Phase 9,
    // increment 2) is not destroyed with the account: its Overhype and photo rows
    // are kept, without an owner, marked deleted so they stay off the site
    // and the content purger takes them once the claim is satisfied. Their
    // files were kept above.
    await holdBoundaryShared(tx);
    const keptOverhypeIds = (await tx.select({ id: overhypesTable.id }).from(overhypesTable)
      .where(and(eq(overhypesTable.createdById, userId), preservationBlockedSql("overhype", keyOf.overhype())))).map((m) => m.id);
    const keptPhotoPaths = (await tx.select({ p: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable)
      .where(and(eq(uploadImageMetadataTable.userId, userId), preservationBlockedSql("photo", keyOf.photo())))).map((u) => u.p);
    const stamp = await deletionStamp();
    if (keptOverhypeIds.length > 0) {
      await tx.update(overhypesTable).set({ createdById: null, deletedAt: sql`COALESCE(${overhypesTable.deletedAt}, ${stamp.deletedAt})`, purgeAfter: stamp.deletedAt })
        .where(inArray(overhypesTable.id, keptOverhypeIds));
    }
    if (keptPhotoPaths.length > 0) {
      await tx.update(uploadImageMetadataTable).set({ userId: null, deletedAt: sql`COALESCE(${uploadImageMetadataTable.deletedAt}, ${stamp.deletedAt})`, purgeAfter: stamp.deletedAt })
        .where(inArray(uploadImageMetadataTable.objectPath, keptPhotoPaths));
    }

    // The reactions the person cast. Kept without their name, so no total
    // moves; or, on an admin's removal, deleted and each surviving target
    // recounted below. The targets are held first, in one fixed order, as
    // every reaction write holds its target before touching its rows
    // (lib/reactions.ts), so this recount cannot interleave with one.
    const targets = removedByAdmin
      ? (await tx.selectDistinct({ type: reactionsTable.targetType, id: reactionsTable.targetId }).from(reactionsTable).where(eq(reactionsTable.userId, userId)))
          .map((t) => ({ type: t.type as ReactionTargetType, id: t.id }))
      : [];
    // The account's own Overhypes and comments are held too, in the same one
    // order (launch Phase 9, increment 2): their reactions are deleted below.
    const ownOverhypeIds = (await tx.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.createdById, userId))).map((m) => m.id);
    const ownCommentIds = removedByAdmin
      ? (await tx.select({ id: commentsTable.id }).from(commentsTable).where(eq(commentsTable.authorId, userId))).map((c) => c.id)
      : [];
    // The facts the person's heat events credit: on an admin's removal those
    // events go and each fact is recomputed from what remains. When the person
    // leaves on their own the events stay, credited to no one (the foreign key
    // nulls the person with the user row), and no value moves. The facts are
    // held with the reaction targets, in their one order (facts before Overhypes
    // and AI Images, as every heat write holds them).
    const heatFacts = removedByAdmin
      ? (await tx.selectDistinct({ factId: heatEventsTable.factId }).from(heatEventsTable).where(eq(heatEventsTable.userId, userId))).map((r) => r.factId)
      : [];
    await lockReactionTargets(tx, [
      ...targets,
      ...heatFacts.map((id) => ({ type: "fact" as const, id })),
      ...ownOverhypeIds.map((id) => ({ type: "overhype" as const, id })),
      ...ownCommentIds.map((id) => ({ type: "comment" as const, id })),
    ]);
    if (removedByAdmin) {
      await tx.delete(heatEventsTable).where(eq(heatEventsTable.userId, userId));
      await recomputeHeat(tx, heatFacts);
    }
    if (removedByAdmin) await tx.delete(reactionsTable).where(eq(reactionsTable.userId, userId));
    else await tx.update(reactionsTable).set({ userId: null }).where(eq(reactionsTable.userId, userId));

    const overhypeIds = (await tx.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.createdById, userId))).map((m) => m.id);
    if (overhypeIds.length > 0) {
      await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "overhype"), inArray(reactionsTable.targetId, overhypeIds)));
      await tx.delete(overhypesTable).where(inArray(overhypesTable.id, overhypeIds));
      await dropOnPurge(tx, "overhype", overhypeIds);
    }

    // Comments, submissions awaiting review and links: credited to a former
    // member, or deleted on an admin's removal.
    const comments = removedByAdmin
      ? await tx.select({ id: commentsTable.id, factId: commentsTable.factId }).from(commentsTable).where(eq(commentsTable.authorId, userId))
      : [];
    const commentIds = comments.map((c) => c.id);
    const commentedFacts = [...new Set(comments.map((c) => c.factId))];
    if (!removedByAdmin) {
      await tx.update(commentsTable).set({ authorId: null, authorDeletedAt: new Date() }).where(eq(commentsTable.authorId, userId));
      await tx.execute(sql`UPDATE external_links SET added_by_id = NULL WHERE added_by_id = ${userId}`);
      await tx.execute(sql`UPDATE pending_reviews SET submitted_by_id = NULL, submitter_deleted_at = now() WHERE submitted_by_id = ${userId}`);
    } else {
      await tx.execute(sql`DELETE FROM external_links WHERE added_by_id = ${userId}`);
      await tx.execute(sql`DELETE FROM pending_reviews WHERE submitted_by_id = ${userId}`);
    }
    if (commentIds.length > 0) {
      await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "comment"), inArray(reactionsTable.targetId, commentIds)));
      await tx.delete(commentsTable).where(inArray(commentsTable.id, commentIds));
      // Each fact the person commented on is recounted from the comments that
      // survive, by the public listing's predicate (approved, not restricted):
      // the same "recount what survives" the reactions get below.
      await tx.execute(sql`
        UPDATE facts f SET comment_count = (
          SELECT count(*)::int FROM comments c WHERE c.fact_id = f.id AND ${commentVisibleRaw("c")}
        )
        WHERE f.id IN (${sql.join(commentedFacts.map((id) => sql`${id}`), sql`, `)})
      `);
    }
    await tx.execute(sql`UPDATE pending_reviews SET reviewed_by_id = NULL WHERE reviewed_by_id = ${userId}`);
    // A legal report keeps the account it was made from only in its form: it goes with the account (Codex, PR #1517 round 7).
    await tx.execute(sql`UPDATE content_reports SET form = form - 'signedInAs' WHERE form->>'signedInAs' = ${userId}`);
    await clearDeletedAccountFromArchive(tx, userId);
    await tx.execute(sql`UPDATE pending_reviews SET production_rejected_by_id = NULL WHERE production_rejected_by_id = ${userId}`);
    await tx.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, userId));
    const aiImageIds = (await tx.select({ id: userAiImagesTable.id }).from(userAiImagesTable).where(eq(userAiImagesTable.userId, userId))).map((r) => r.id);
    await dropOnPurge(tx, "ai_image", aiImageIds);
    await tx.delete(userAiImagesTable).where(eq(userAiImagesTable.userId, userId));

    // Facts persist forever, credited to a former member (plan S3).
    await tx.update(factsTable).set({ submittedById: null, submitterDeletedAt: new Date() }).where(eq(factsTable.submittedById, userId));

    for (const t of targets) {
      if ((t.type === "overhype" && overhypeIds.includes(t.id)) || (t.type === "comment" && commentIds.includes(t.id))) continue;
      await refreshTargetCounts(tx, t.type, t.id);
    }

    // Records that would otherwise outlive the account (David, Q15 and Q17,
    // 2026-11-18): what the person's pictures cost goes, and each picture
    // attempt loses the description of their photo (the column cannot be null,
    // so it keeps a marker), its fingerprint, and everything written with the
    // name or from the photo: the rendered fact text, the engine prompt, the
    // legacy picture plan and the subject check; and the caption a picture was
    // made with, and the member's name and the photo link frozen in its render
    // controls for the engine (PR #1334 round 3, Codex 4714175053; the only
    // reader of those two keys, the render job, falls back without them). The
    // attempt stays with its fact, naming no one.
    await tx.delete(userGenerationCostsTable).where(eq(userGenerationCostsTable.userId, userId));
    await tx.execute(sql`
      UPDATE image_prompt_attempts
      SET source_image_analysis = ${JSON.stringify(CLEARED_PHOTO_DESCRIPTION)}::jsonb, source_image_sha256 = NULL,
          rendered_fact_text = NULL, compiled_prompt = NULL, visual_plan = NULL, subject_fact_compatibility = NULL,
          member_caption = NULL, member_subject = NULL, member_consent = NULL, member_friend_upload = NULL, render_controls = render_controls - 'promptIdentity' - 'referenceImageUrl'
      WHERE user_id = ${userId}
    `);

    // Every copy of their photos still at the image engine is due for deletion
    // now (Issue #1365, item 1; lib/vendorCleanup.ts): the cleanup record
    // outlives the rows deleted here, and the engine cleanup deletes the
    // copies within minutes, retrying any that fail. Their pictures' requests
    // are cleaned there too, as each picture is no longer being drawn.
    await releaseVendorCopiesForAccount(tx, userId);

    // Their support requests go with the account (David, Q19: 1, 2026-11-19):
    // those sent signed in, and those sent signed out from the account's
    // address, which are the same person's words.
    const [owner] = await tx.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId));
    const sentFromAddress = owner?.email ? sql`lower(${supportRequestsTable.email}) = lower(${owner.email})` : undefined;
    await tx.delete(supportRequestsTable).where(or(eq(supportRequestsTable.userId, userId), sentFromAddress));

    // The AI cost record keeps what this person's work cost the platform,
    // never who (launch Phase 11): the fal request ids image provenance links
    // to them are blanked, under the user row's own lock, so a cost write
    // racing this purge either committed first and is blanked here, or waits
    // and then finds no account and stores no id.
    await blankRequestIdsForAccount(tx, userId);
    // Under that same lock: what its failed pictures on bought credits cost
    // stays in the day's figure, naming nobody (Issue #2071). Its account cost
    // and alert rows go with the user row.
    await keepReturnedSpendAtPurge(tx, userId);

    // Rows whose foreign key would block the user row, and which the server
    // writes for a member on its own: the Activity pass, a Stripe event. They
    // go under the user row's lock and never before it: a row written by then
    // is deleted here, and a later one waits and finds no account. Deleted
    // earlier, one committed in between failed the whole purge (Issue #2172).
    await tx.delete(stripeCheckoutRequestLedgerTable).where(eq(stripeCheckoutRequestLedgerTable.userId, userId));
    await tx.update(membershipHistoryTable).set({ performedByAdminId: null }).where(eq(membershipHistoryTable.performedByAdminId, userId));
    await tx.delete(membershipHistoryTable).where(eq(membershipHistoryTable.userId, userId));
    await tx.delete(activityFeedTable).where(eq(activityFeedTable.userId, userId));

    // The handle (launch Phase 6, increment 5): held 30 days naming no one, so
    // nobody can take a departed member's address straight away and it
    // redirects nowhere. Its older history rows lose the account with the row.
    await holdHandleAtPurge(tx, userId);

    // The admin trail about the member keeps who acted, the kind of action
    // and when, and loses the member and every personal value
    // (PLAN_ADMIN_USERS_SUPPORT.md, settled decisions).
    const scrubbed = await scrubMemberActionsAtPurge(tx, userId);
    if (scrubbed > 0) logger.info({ userId, scrubbed }, "[account-deletion] member history rows anonymized at purge");
    // Sign in as a member (increment 5): their viewings end and their
    // support-access grants go, explicitly rather than by the cascade below.
    await removeSupportAccessAtPurge(tx, userId);

    // Last: the user row. Its cascades take sessions, tokens, entitlements,
    // preferences, share intents and this request; `ncmec_reports` and
    // `quarantined_overhypes` keep their rows with the person set null.
    await tx.delete(usersTable).where(eq(usersTable.id, userId));
  });
}

// ── The worker ────────────────────────────────────────────────────────

/** A self-registration still not onboarded `NEVER_ONBOARDED_AFTER_DAYS` after it was created, as of `now`. */
export function neverOnboarded(now: Date): SQL | undefined {
  return and(
    eq(usersTable.registeredUnderOnboarding, true),
    isNull(usersTable.onboardingCompletedAt),
    lte(usersTable.createdAt, new Date(now.getTime() - NEVER_ONBOARDED_AFTER_DAYS * 86_400_000)),
  );
}

/**
 * Schedules the deletion of every self-registration that is still not
 * onboarded `NEVER_ONBOARDED_AFTER_DAYS` after it was created (David, answer
 * 6): the ordinary request, 14-day window and email, requested by
 * `unonboarded`. An account created before the onboarding flow, or by an
 * admin, is never selected (`registered_under_onboarding` is null on both),
 * and neither is one that has ever had a request: an account that kept itself
 * once is not scheduled again. Returns how many were scheduled.
 */
export async function openNeverOnboardedRequests(opts: { userIds?: string[]; now?: Date } = {}): Promise<{ opened: number; failed: number }> {
  const now = opts.now ?? new Date();
  const due = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(
      neverOnboarded(now),
      // Spelled by table name: in a single-table select Drizzle renders the
      // outer column bare, and inside this subquery it would bind to the inner table.
      sql`NOT EXISTS (SELECT 1 FROM "account_deletion_requests" r WHERE r."user_id" = "users"."id")`,
      opts.userIds ? inArray(usersTable.id, opts.userIds) : undefined,
    ))
    .orderBy(usersTable.createdAt)
    .limit(NEVER_ONBOARDED_BATCH);
  let opened = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      // Acceptance re-checks the selection on the locked row.
      const outcome = await acceptAccountDeletion(id, { requestedBy: "unonboarded", now, kick: false });
      if (outcome.status === "accepted") opened++;
    } catch (err) {
      failed++;
      logger.warn({ err, userId: id }, "[account-deletion] could not schedule a never-onboarded account; retried next run");
    }
  }
  return { opened, failed };
}

export interface DeletionWorkerCounts {
  /** Never-onboarded accounts scheduled by this run. */
  opened: number;
  selected: number;
  advanced: number;
  purged: number;
  held: number;
  failed: number;
}

/**
 * One pass over every active request (hourly, `index.ts`): advances each as
 * far as it can go. Recovery for an interrupted kick and the only path to the
 * destructive stage. `userIds` restricts the run (tests).
 */
export async function runAccountDeletionWorker(opts: { userIds?: string[]; now?: Date } = {}): Promise<DeletionWorkerCounts> {
  const counts: DeletionWorkerCounts = { opened: 0, selected: 0, advanced: 0, purged: 0, held: 0, failed: 0 };
  // New requests first, so this same run sends their emails.
  const scheduled = await openNeverOnboardedRequests(opts);
  counts.opened = scheduled.opened;
  counts.failed += scheduled.failed;
  const rows = await db
    .select({ userId: adr.userId, stage: adr.stage, cancelledAt: adr.cancelledAt })
    .from(adr)
    .where(and(
      or(and(isNull(adr.cancelledAt), ne(adr.stage, "done")), and(isNotNull(adr.cancelledAt), eq(adr.billingUnsettled, true))),
      opts.userIds ? inArray(adr.userId, opts.userIds) : undefined,
    ));
  for (const row of rows) {
    counts.selected++;
    if (row.cancelledAt) {
      // Kept, but a subscription the engine cancelled has not been refreshed yet.
      await settleBilling(row.userId).then(
        () => { counts.advanced++; },
        (err: unknown) => { counts.failed++; logger.warn({ err, userId: row.userId }, "[account-deletion] billing refresh after cancel failed; retried next run"); },
      );
      continue;
    }
    try {
      const reached = await advanceAccountDeletion(row.userId, opts.now);
      if (reached === "done") counts.purged++;
      else if (reached === "held") counts.held++;
      else if (reached !== row.stage) counts.advanced++;
    } catch (err) {
      counts.failed++;
      logger.warn({ err, userId: row.userId }, "[account-deletion] stage failed; retried next run");
    }
  }
  if (counts.selected > 0 || counts.failed > 0) logger.info(counts, "[account-deletion] worker run");
  return counts;
}

/**
 * Settings and entitlement history retired into code (migration 0222,
 * `retired_settings_capture`) keep their rows, not the person: the archived
 * copies of `admin_config.updated_by_id` and `tier_feature_permission_audit.actor_id`
 * have no foreign key to clear them, so the purge clears them here (launch
 * Phase 13, increment 6; Codex, PR #1694 round 1).
 */
export async function clearDeletedAccountFromArchive(ex: { execute: (q: SQL) => Promise<unknown> }, userId: string): Promise<void> {
  await ex.execute(sql`UPDATE retired_settings_capture SET row = jsonb_set(row, '{updated_by_id}', 'null') WHERE row->>'updated_by_id' = ${userId}`);
  await ex.execute(sql`UPDATE retired_settings_capture SET row = jsonb_set(row, '{actor_id}', 'null') WHERE row->>'actor_id' = ${userId}`);
}
