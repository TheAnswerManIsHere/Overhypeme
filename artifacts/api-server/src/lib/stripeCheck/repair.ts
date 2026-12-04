/**
 * @purpose Repair one finding of the check against Stripe from Stripe's current answer: re-read the object with the verified client, prepare it through the webhook's own preparers, and apply what they prepared in one transaction, so a finding and its repair cannot disagree.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4b (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * section E, *Repair*; Issue #1494).
 *
 * **The standard is the effect the missed events would have had, taken
 * together, as Stripe stands now**: the same records, the same history rows,
 * and the notices those events send today. Each kind of finding runs the path
 * the webhook runs for its object (`prepareSubscriptionRefresh`,
 * `prepareOneTimeCheckout`, `preparePackGrant`, `preparePackReconcile`,
 * `prepareMembershipGrant`, `prepareDisputeEvent`, `prepareLifetimeRefund`),
 * under the same leases and fencing, and applies through `applyPrepared` and
 * `applyPack`.
 *
 * The two conditions the plan sets, and how they hold:
 *
 *  - **A purchase never recorded that is already refunded or disputed gains no
 *    access and no credits at any point.** A pack's grant reads its refunds
 *    and disputes before it is applied and takes them back in the same
 *    transaction (`applyPack`); a lifetime purchase's refund and disputes are
 *    applied in the transaction that creates its source, so no committed state
 *    ever shows the access, and the access-revoked notice is judged on the
 *    member's tier before and after the whole transaction (never sent for
 *    access the member never had).
 *  - **A repair retried, or raced by the late event itself, never duplicates a
 *    grant, a history row or a notice.** Grants are once by their ref; a
 *    subscription's history rows are written on a lifecycle transition only;
 *    a dispute's on a status transition only; a lifetime refund's only on the
 *    change to refunded (`applyRefund`), and a membership invoice's
 *    `invoice_paid` row once per invoice (the webhook's apply skips one that
 *    exists). The new-dispute notice to admins is sent by a repair only when
 *    no missed event explains the dispute; when one does, its replay sends it.
 *
 * **Removals are measured, not predicted.** The apply transaction reads the
 * member's tier before and after, and takes `applyPack`'s count of credits
 * taken back; when a repair would end access or take credits back and the
 * caller has not allowed removals, it throws inside the transaction and
 * nothing commits (`held`). The automatic run uses that to apply the brake
 * (run.ts); an admin's button allows removals.
 *
 * Every repair writes an `admin_actions` attempt row before any processing (no
 * row, no repair) and an outcome row after, naming the actor: the automatic
 * check (no actor id), or the admin who pressed the button. The dashboard
 * counts the outcome rows (`panel.ts`, `readStripeCheckDashboard`).
 */
import type Stripe from "stripe";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  creditLedgerTable,
  creditPurchasesTable,
  entitlementSourceDisputesTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  usersTable,
  type StripeCheckKind,
} from "@workspace/db/schema";
import type { AdminAction } from "@workspace/api-zod";
import type { StripeApi } from "../stripeApi";
import { asId, listAllPages } from "../entitlementVerification";
import {
  applyPrepared,
  prepareDisputeEvent,
  prepareLifetimeRefund,
  prepareOneTimeCheckout,
  prepareSubscriptionRefresh,
  releasePrepared,
  runNotifications,
  subscriptionIdForInvoice,
  type NotificationAction,
  type Prepared,
} from "../membershipRefresh";
import { runBoundedApply } from "../membershipLease";

type Tx = Parameters<Parameters<typeof runBoundedApply>[0]>[0];
import { applyPack, isPackSession, preparePackGrant, preparePackReconcile, releasePackPrepared, type PackPrepared } from "../credits/pack";
import { isAppSubscription, prepareMembershipGrant } from "../credits/membership";
import { notifyAdminsOfDispute } from "../adminNotify";
import { STRIPE_APP_TAG } from "../stripeAppTag";
import { logger } from "../logger";

export const REPAIR_ACTION: AdminAction = "stripe_check_repair";

/** Who repaired: the automatic check, or the admin who pressed Repair from Stripe. */
export type RepairActor = { kind: "schedule" } | { kind: "admin"; adminId: string };

export type RepairOutcome =
  /** Something was changed to match Stripe. */
  | { outcome: "repaired"; userId: string | null; removed: boolean }
  /** Stripe and our records already agree: nothing written. */
  | { outcome: "nothing_to_change"; userId: string | null }
  /** It would end access or take credits back, and removals were not allowed: nothing written. */
  | { outcome: "held"; userId: string | null }
  /** This kind of finding has no repair from Stripe, or the object is not what the kind says. */
  | { outcome: "refused"; reason: string }
  /** Stripe could not be read, or the write failed: nothing written. */
  | { outcome: "failed"; reason: string };

export interface RepairRequest {
  objectId: string;
  kind: StripeCheckKind;
  /** Whether a missed event about this object is in Stripe's list (its replay then sends the new-dispute notice). */
  explained: boolean;
}

export interface RepairOptions {
  stripe: StripeApi;
  live: boolean;
  /** False: a repair that would end access or take credits back is held, and nothing is written. */
  allowRemoval: boolean;
  actor: RepairActor;
  /** The run that made it (the job), for the History row. */
  jobId?: number | null;
  /** The plain sentence of the finding, kept on the History row so the dashboard can say what was fixed. */
  sentence?: string;
  /** A seam: writes one admin_actions row (a failed write can be tested). */
  record?: (actorId: string | null, detail: Record<string, unknown>) => Promise<void>;
}

/** Each kind's object, by its Stripe id prefix: the kind selects a path, and the object must be of the type that path reads. */
const REPAIRABLE: Partial<Record<StripeCheckKind, readonly string[]>> = {
  access_kept: ["sub_", "pi_"],
  access_missing: ["sub_"],
  record_differs: ["sub_", "pi_"],
  payment_unrecorded: ["sub_", "cs_"],
  credits_missing: ["in_"],
  credits_not_taken_back: ["pi_"],
  credits_owed_back: ["pi_"],
  dispute_unrecorded: ["du_", "dp_"],
  dispute_differs: ["du_", "dp_", "pi_"],
};

export function isRepairable(kind: StripeCheckKind, objectId: string): boolean {
  return (REPAIRABLE[kind] ?? []).some((p) => objectId.startsWith(p));
}

class Held extends Error {
  constructor() { super("held: the repair would end access or take credits back"); }
}

type HistoryRow = typeof membershipHistoryTable.$inferInsert;

/** What one repair prepared: entitlement writes, a credit write, history rows, and how to send notices. */
interface Work {
  userId: string | null;
  entitlements: Prepared[];
  pack?: PackPrepared;
  history: HistoryRow[];
  /** Notices to send only when access was lost by the whole transaction (a composed purchase). */
  judgeNoticesByTier?: boolean;
  /** New disputes this repair records with no missed event to bring their admin notice. */
  newDisputes?: Stripe.Dispute[];
}

async function recordRow(actorId: string | null, detail: Record<string, unknown>): Promise<void> {
  await db.insert(adminActionsTable).values({ actorId, action: REPAIR_ACTION, detail });
}

/**
 * Repair one finding from Stripe. Never throws for anything Stripe does: an
 * unreadable object is `failed`, and nothing is written.
 */
export async function repairFromStripe(req: RepairRequest, opts: RepairOptions): Promise<RepairOutcome> {
  const record = opts.record ?? recordRow;
  const actorId = opts.actor.kind === "admin" ? opts.actor.adminId : null;
  const base = { objectId: req.objectId, kind: req.kind, mode: opts.live ? "live" : "test", jobId: opts.jobId ?? null };
  if (!isRepairable(req.kind, req.objectId)) return { outcome: "refused", reason: "no repair from Stripe applies to this kind of finding" };
  try {
    await record(actorId, { phase: "attempt", ...base });
  } catch (err) {
    logger.error({ err, objectId: req.objectId }, "[stripeCheck] repair: the attempt could not be recorded, so nothing was repaired");
    return { outcome: "failed", reason: "the attempt could not be recorded" };
  }
  let result: RepairOutcome;
  try {
    result = await repair(req, opts);
  } catch (err) {
    logger.error({ err, objectId: req.objectId, kind: req.kind }, "[stripeCheck] repair failed");
    result = { outcome: "failed", reason: err instanceof Error ? err.message.slice(0, 300) : String(err) };
  }
  try {
    await record(actorId, { phase: "outcome", ...base, outcome: result.outcome, ...("reason" in result ? { reason: result.reason } : {}), ...(opts.sentence ? { sentence: opts.sentence } : {}) });
  } catch (err) {
    logger.error({ err, objectId: req.objectId, outcome: result.outcome }, "[stripeCheck] repair: the outcome could not be recorded");
  }
  return result;
}

async function repair(req: RepairRequest, opts: RepairOptions): Promise<RepairOutcome> {
  const { stripe } = opts;
  const id = req.objectId;
  let work: Work | RepairOutcome;
  if (id.startsWith("sub_")) work = await subscriptionWork(stripe, id);
  else if (id.startsWith("cs_")) work = await checkoutWork(stripe, id, opts.live, req.explained);
  else if (id.startsWith("in_")) work = await invoiceWork(stripe, id);
  else if (id.startsWith("du_") || id.startsWith("dp_")) work = await disputeWork(stripe, id, req);
  else if (req.kind === "access_kept") work = await lifetimeRefundWork(stripe, id);
  else work = await purchaseWork(stripe, id);
  if ("outcome" in work) return work;
  return applyWork(work, opts.allowRemoval);
}

// ─── What each kind prepares ────────────────────────────────────────────────

const noop = (reason: string): RepairOutcome => ({ outcome: "failed", reason: `Stripe's answer could not be used: ${reason.replace(/_/g, " ")}` });

/** A user id our server wrote on an object, when that account exists. */
async function existingUser(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const [row] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return row?.id ?? null;
}

async function userOfCustomer(customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const [row] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.stripeCustomerId, customerId)).limit(1);
  return row?.id ?? null;
}

/** A subscription: its refresh, which also creates a missing source (linking the customer as the first purchase's event does). */
async function subscriptionWork(stripe: StripeApi, subscriptionId: string): Promise<Work | RepairOutcome> {
  let sub: Stripe.Subscription;
  try { sub = await stripe.subscriptions.retrieve(subscriptionId); } catch { return noop("retrieval_failed"); }
  const [local] = await db.select({ userId: membershipEntitlementsTable.userId }).from(membershipEntitlementsTable)
    .where(and(eq(membershipEntitlementsTable.sourceType, "stripe_subscription"), eq(membershipEntitlementsTable.providerRef, subscriptionId))).limit(1);
  if (!local && !isAppSubscription(sub)) return { outcome: "refused", reason: "this subscription is not one of ours" };
  const hint = local ? null : await existingUser(sub.metadata?.userId);
  const prepared = await prepareSubscriptionRefresh(stripe, subscriptionId, hint ? { linkHintUserId: hint } : {});
  if (prepared.kind === "noop") return noop(prepared.reason);
  return { userId: prepared.kind === "subscription" ? prepared.verified.userId : local?.userId ?? null, entitlements: [prepared], history: [] };
}

/** A completed checkout we have no record of: a pack's grant (its refunds and disputes read with it), or a lifetime purchase with its refund and disputes. */
async function checkoutWork(stripe: StripeApi, sessionId: string, live: boolean, explained: boolean): Promise<Work | RepairOutcome> {
  let session: Stripe.Checkout.Session;
  try { session = await stripe.checkout.sessions.retrieve(sessionId); } catch { return noop("retrieval_failed"); }
  if (session.metadata?.[STRIPE_APP_TAG.key] !== STRIPE_APP_TAG.value || session.mode !== "payment") {
    return { outcome: "refused", reason: "this checkout is not a one-time purchase of ours" };
  }
  if (session.livemode !== live) return { outcome: "refused", reason: "this checkout is in the other Stripe mode" };
  const expectedUserId = (await existingUser(session.metadata?.userId)) ?? (await userOfCustomer(asId(session.customer as string | { id: string } | null)));
  if (!expectedUserId) return { outcome: "refused", reason: "no account owns this checkout" };
  if (isPackSession(session)) {
    const pack = await preparePackGrant(stripe, sessionId, { expectedUserId });
    if (pack.kind === "noop") return noop(pack.reason);
    return { userId: expectedUserId, entitlements: [], pack, history: [] };
  }
  const purchase = await prepareOneTimeCheckout(stripe, sessionId, { expectedUserId });
  if (purchase.kind === "noop") return purchase.reason === "not_membership_product"
    ? { outcome: "refused", reason: "this checkout bought nothing that gives membership" }
    : noop(purchase.reason);
  if (purchase.kind !== "lifetime_purchase") { await releasePrepared(purchase); return noop("unexpected_preparation"); }
  // Its refund and disputes, as Stripe stands now, applied in the same transaction that creates the source.
  const pi = purchase.verified.providerRef;
  const charges = await listAllPages<Stripe.Charge>((p) => stripe.charges.list({ payment_intent: pi, ...p }));
  const disputes = await listAllPages<Stripe.Dispute>((p) => stripe.disputes.list({ payment_intent: pi, ...p }));
  if (!charges.complete || !disputes.complete) { await releasePrepared(purchase); return noop("incomplete_enumeration"); }
  const entitlements: Prepared[] = [purchase];
  const refunded = charges.items.find((c) => c.amount_refunded > 0);
  if (refunded) {
    entitlements.push({ kind: "lifetime_refund", lease: purchase.lease, paymentIntentId: pi, amountRefunded: refunded.amount_refunded, chargeAmount: refunded.amount, currency: refunded.currency });
  }
  for (const dispute of [...disputes.items].sort((a, b) => a.created - b.created)) {
    entitlements.push({ kind: "dispute", lease: purchase.lease, dispute, sourceType: "stripe_lifetime_payment", providerRef: pi });
  }
  return {
    userId: expectedUserId, entitlements, history: [], judgeNoticesByTier: true,
    ...(!explained && disputes.items.length ? { newDisputes: disputes.items } : {}),
  };
}

/** A paid membership invoice whose credits were never granted: the grant `invoice.paid` makes, with its history row. */
async function invoiceWork(stripe: StripeApi, invoiceId: string): Promise<Work | RepairOutcome> {
  let invoice: Stripe.Invoice;
  try { invoice = await stripe.invoices.retrieve(invoiceId); } catch { return noop("retrieval_failed"); }
  const subscriptionId = subscriptionIdForInvoice(invoice);
  if (!subscriptionId) return { outcome: "refused", reason: "this invoice is not a membership's" };
  let sub: Stripe.Subscription;
  try { sub = await stripe.subscriptions.retrieve(subscriptionId); } catch { return noop("retrieval_failed"); }
  const [local] = await db.select({ userId: membershipEntitlementsTable.userId, plan: membershipEntitlementsTable.plan }).from(membershipEntitlementsTable)
    .where(and(eq(membershipEntitlementsTable.sourceType, "stripe_subscription"), eq(membershipEntitlementsTable.providerRef, subscriptionId))).limit(1);
  if (!local && !isAppSubscription(sub)) return { outcome: "refused", reason: "this invoice's subscription is not one of ours" };
  const userId = local?.userId ?? (await existingUser(sub.metadata?.userId)) ?? (await userOfCustomer(asId(sub.customer as string | { id: string })));
  if (!userId) return { outcome: "refused", reason: "no account owns this invoice's subscription" };
  const pack = await prepareMembershipGrant(stripe, invoiceId, sub, userId);
  if (pack.kind === "noop") return noop(pack.reason);
  return {
    userId, entitlements: [], pack,
    history: [{
      userId, event: "invoice_paid", plan: local?.plan ?? undefined, amount: invoice.amount_paid, currency: invoice.currency,
      stripeInvoiceId: invoiceId, stripeSubscriptionId: subscriptionId, stripePaymentIntentId: pack.kind === "credit_pack" ? pack.paymentIntentId : undefined,
    }],
  };
}

/** A dispute on a membership payment: the one transition writer every dispute event goes through. */
async function disputeWork(stripe: StripeApi, disputeId: string, req: RepairRequest): Promise<Work | RepairOutcome> {
  const prepared = await prepareDisputeEvent(stripe, disputeId);
  if (prepared.kind === "noop") return noop(prepared.reason);
  if (prepared.kind !== "dispute") { await releasePrepared(prepared); return noop("unexpected_preparation"); }
  const [source] = await db.select({ userId: membershipEntitlementsTable.userId }).from(membershipEntitlementsTable)
    .where(and(eq(membershipEntitlementsTable.sourceType, prepared.sourceType), eq(membershipEntitlementsTable.providerRef, prepared.providerRef))).limit(1);
  const [recorded] = await db.select({ id: entitlementSourceDisputesTable.stripeDisputeId }).from(entitlementSourceDisputesTable)
    .where(eq(entitlementSourceDisputesTable.stripeDisputeId, disputeId)).limit(1);
  return {
    userId: source?.userId ?? null, entitlements: [prepared], history: [],
    // The admin alert a new dispute raises, unless a missed event will bring it on replay.
    ...(!recorded && !req.explained ? { newDisputes: [prepared.dispute] } : {}),
  };
}

/** A lifetime purchase Stripe says was refunded in full: the refund event's own path. */
async function lifetimeRefundWork(stripe: StripeApi, paymentIntentId: string): Promise<Work | RepairOutcome> {
  const charges = await listAllPages<Stripe.Charge>((p) => stripe.charges.list({ payment_intent: paymentIntentId, ...p }));
  if (!charges.complete) return noop("incomplete_enumeration");
  const full = charges.items.find((c) => c.refunded === true || c.amount_refunded >= c.amount);
  if (!full) return { outcome: "nothing_to_change", userId: null };
  const [source] = await db.select({ userId: membershipEntitlementsTable.userId }).from(membershipEntitlementsTable)
    .where(and(eq(membershipEntitlementsTable.sourceType, "stripe_lifetime_payment"), eq(membershipEntitlementsTable.providerRef, paymentIntentId))).limit(1);
  if (!source) return { outcome: "refused", reason: "we hold no lifetime purchase for this payment" };
  const prepared = await prepareLifetimeRefund({ paymentIntentId, amountRefunded: full.amount_refunded, chargeAmount: full.amount, currency: full.currency });
  if (prepared.kind === "noop") return noop(prepared.reason);
  return { userId: source.userId, entitlements: [prepared], history: [] };
}

/** A recorded credit purchase (a pack, or a membership invoice's credits): its reconciliation to Stripe's refunds and disputes. */
async function purchaseWork(stripe: StripeApi, paymentIntentId: string): Promise<Work | RepairOutcome> {
  const pack = await preparePackReconcile(stripe, paymentIntentId);
  if (pack.kind === "not_pack") return { outcome: "refused", reason: "we hold no credit purchase for this payment" };
  if (pack.kind === "noop") return noop(pack.reason);
  const [purchase] = await db.select({ userId: creditPurchasesTable.userId }).from(creditPurchasesTable)
    .where(eq(creditPurchasesTable.providerRef, paymentIntentId)).limit(1);
  return { userId: purchase?.userId ?? null, entitlements: [], pack, history: [] };
}

// ─── The apply: one transaction, no network ─────────────────────────────────

/**
 * What a member's paid state looks like, read inside the transaction: their
 * tier, their Stripe-backed sources, their credit purchases and grants, and
 * their dispute records. Compared before and after the apply, it says whether
 * the repair changed anything — "nothing to change" is read off the
 * database, never inferred from a writer's flag.
 */
async function snapshot(tx: Tx, userId: string): Promise<{ tier: string | null; state: string }> {
  const [user] = await tx.select({ tier: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const sources = await tx.select({
    id: membershipEntitlementsTable.id, ref: membershipEntitlementsTable.providerRef, status: membershipEntitlementsTable.lifecycleStatus,
    product: membershipEntitlementsTable.isMembershipProduct, plan: membershipEntitlementsTable.plan, end: membershipEntitlementsTable.currentPeriodEnd,
    cancel: membershipEntitlementsTable.cancelAtPeriodEnd, grace: membershipEntitlementsTable.graceStartedAt, graceEnd: membershipEntitlementsTable.graceExpiresAt,
    lost: membershipEntitlementsTable.disputeLossRevokedAt,
  }).from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.userId, userId)).orderBy(membershipEntitlementsTable.id);
  const purchases = await tx.select({
    ref: creditPurchasesTable.providerRef, refunded: creditPurchasesTable.refundedCents, disputed: creditPurchasesTable.disputedCents, open: creditPurchasesTable.disputeOpen,
  }).from(creditPurchasesTable).where(eq(creditPurchasesTable.userId, userId)).orderBy(creditPurchasesTable.providerRef);
  const [ledger] = await tx.select({ n: sql<number>`count(*)::int`, sum: sql<number>`coalesce(sum(${creditLedgerTable.credits}), 0)::int` })
    .from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId));
  const ids = sources.map((s) => s.id);
  const disputes = ids.length
    ? await tx.select({ id: entitlementSourceDisputesTable.stripeDisputeId, status: entitlementSourceDisputesTable.status })
      .from(entitlementSourceDisputesTable).where(inArray(entitlementSourceDisputesTable.sourceId, ids)).orderBy(entitlementSourceDisputesTable.stripeDisputeId)
    : [];
  return { tier: user?.tier ?? null, state: JSON.stringify({ tier: user?.tier, sources, purchases, ledger, disputes }) };
}

/** History rows for an invoice that already has its `invoice_paid` row are left out: an invoice is paid once. */
async function newHistory(tx: Tx, rows: HistoryRow[]): Promise<HistoryRow[]> {
  const out: HistoryRow[] = [];
  for (const row of rows) {
    if (row.event === "invoice_paid" && row.stripeInvoiceId) {
      const [had] = await tx.select({ id: membershipHistoryTable.id }).from(membershipHistoryTable)
        .where(and(eq(membershipHistoryTable.event, "invoice_paid"), eq(membershipHistoryTable.stripeInvoiceId, row.stripeInvoiceId))).limit(1);
      if (had) continue;
    }
    out.push(row);
  }
  return out;
}

async function applyWork(work: Work, allowRemoval: boolean): Promise<RepairOutcome> {
  const release = async () => {
    // One lease may stand behind several prepared writes (a composed purchase): released once.
    const first = work.entitlements[0];
    if (first) await releasePrepared(first);
    if (work.pack) await releasePackPrepared(work.pack);
  };
  try {
    const result = await runBoundedApply(async (tx) => {
      const userId = work.userId;
      const before = userId ? await snapshot(tx, userId) : null;
      const notifications: NotificationAction[] = [];
      for (const prepared of work.entitlements) {
        const applied = await applyPrepared(tx, prepared);
        notifications.push(...applied.notifications);
      }
      let takenBack = 0;
      let granted = false;
      if (work.pack) {
        const applied = await applyPack(tx, work.pack);
        takenBack = Math.max(applied.reconciled, 0);
        granted = applied.granted;
      }
      // A grant's own history row goes only with the grant (once per invoice besides).
      const history = await newHistory(tx, work.pack && !granted ? [] : work.history);
      if (history.length) await tx.insert(membershipHistoryTable).values(history);
      const after = userId ? await snapshot(tx, userId) : null;
      const lostAccess = before?.tier === "legendary" && after?.tier !== "legendary";
      const removed = lostAccess || takenBack > 0;
      if (removed && !allowRemoval) throw new Held();
      const changed = before === null || after === null ? notifications.length > 0 || granted || takenBack !== 0 : before.state !== after.state || history.length > 0;
      // A composed purchase's notices are judged on the whole transaction: a member who never had the access is not told they lost it.
      const notices = work.judgeNoticesByTier
        ? (lostAccess ? notifications.slice(-1) : [])
        : notifications;
      return { changed, removed, notices };
    });
    // After the commit, and only if it committed.
    await runNotifications(result.notices);
    if (result.changed) {
      for (const d of work.newDisputes ?? []) {
        await notifyAdminsOfDispute({ kind: "created", disputeId: d.id, amount: d.amount, currency: d.currency, livemode: d.livemode === true })
          .catch((err: unknown) => logger.error({ err, disputeId: d.id }, "[stripeCheck] repair: the new-dispute alert could not be sent"));
      }
    }
    return result.changed
      ? { outcome: "repaired", userId: work.userId, removed: result.removed }
      : { outcome: "nothing_to_change", userId: work.userId };
  } catch (err) {
    if (err instanceof Held) return { outcome: "held", userId: work.userId };
    throw err;
  } finally {
    await release();
  }
}
