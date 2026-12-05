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
 *
 * **A repair for one member** (the member re-check, member.ts; plan
 * PLAN_ADMIN_USERS_SUPPORT.md, *History recording*) adds two things. It is
 * refused, before anything is applied, unless Stripe's answer binds the object
 * to that member (`expectedUserId`). And the member's History row, naming the
 * admin, is written inside the apply transaction (`attribution`): a change
 * that commits carries its record, which the outcome row, written after the
 * commit, cannot promise.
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
  withoutRecordedInvoicePaid,
  type NotificationAction,
  type Prepared,
} from "../membershipRefresh";
import { runBoundedApply } from "../membershipLease";

type Tx = Parameters<Parameters<typeof runBoundedApply>[0]>[0];
import { findSourceByProviderRef } from "../membershipSources";
import { lockAccountForSpend } from "../credits/pictures";
import { applyPack, isPackSession, preparePackGrant, preparePackReconcile, releasePackPrepared, type PackPrepared } from "../credits/pack";
import { isAppSubscription, paymentIntentForInvoice, prepareMembershipGrant } from "../credits/membership";
import { notifyAdminsOfDispute } from "../adminNotify";
import { recordMemberAction } from "../memberAudit";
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
  /**
   * Disputes whose `charge.dispute.created` event is in Stripe's list of
   * missed events: that event's replay sends the new-dispute admin alert, as
   * the webhook does. For any other dispute this repair records for the first
   * time, the repair sends it — a missed `.updated` or `.closed` event does not
   * (PR #1589 round 4).
   */
  missedDisputeCreations: ReadonlySet<string>;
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
  /** Apply only if Stripe's answer binds the object to this member; otherwise refused, nothing written. */
  expectedUserId?: string;
  /** Written in the apply transaction when the repair changes something: the member's History row and who to name. */
  attribution?: { memberId: string; adminId: string; jobId: number | null };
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
  /** The account the object's own Stripe record names (its `userId` metadata, which our server wrote), when it names one. */
  claimedUserId?: string | null;
  entitlements: Prepared[];
  pack?: PackPrepared;
  history: HistoryRow[];
  /** Notices to send only when access was lost by the whole transaction (a composed purchase). */
  judgeNoticesByTier?: boolean;
  /** New disputes this repair records with no missed event to bring their admin notice. */
  newDisputes?: Stripe.Dispute[];
}

/** Disputes whose admin alert this repair owes: those whose missed creation event will not bring it on replay. */
const noticesOwed = (disputes: Stripe.Dispute[], missedDisputeCreations: ReadonlySet<string>): Stripe.Dispute[] =>
  disputes.filter((d) => !missedDisputeCreations.has(d.id));

/** Every dispute Stripe holds on one payment, or null when the list could not be read to the end. */
async function disputesOn(stripe: StripeApi, paymentIntentId: string): Promise<Stripe.Dispute[] | null> {
  const listed = await listAllPages<Stripe.Dispute>((p) => stripe.disputes.list({ payment_intent: paymentIntentId, ...p }));
  return listed.complete ? listed.items : null;
}

let disputeNotice: typeof notifyAdminsOfDispute = notifyAdminsOfDispute;
/** Test seam: where a repair's new-dispute admin alert goes. */
export function __setDisputeNoticeForTest(fn: typeof notifyAdminsOfDispute | null): void {
  disputeNotice = fn ?? notifyAdminsOfDispute;
}

async function recordRow(actorId: string | null, detail: Record<string, unknown>): Promise<void> {
  await db.insert(adminActionsTable).values({ actorId, action: REPAIR_ACTION, detail });
}

/**
 * Repair one finding from Stripe. Never throws for anything Stripe does: an
 * unreadable object is `failed`, and nothing is written.
 */
export async function repairFromStripe(req: RepairRequest, opts: RepairOptions): Promise<RepairOutcome> {
  const actorId = opts.actor.kind === "admin" ? opts.actor.adminId : null;
  // `by` is stored because `actor_id` is nulled when an admin's account is deleted (Issue #1275).
  const base = { objectId: req.objectId, kind: req.kind, mode: opts.live ? "live" : "test", jobId: opts.jobId ?? null, by: opts.actor.kind === "admin" ? "admin" : "automatic" };
  if (!isRepairable(req.kind, req.objectId)) return { outcome: "refused", reason: "no repair from Stripe applies to this kind of finding" };
  try {
    await recordRow(actorId, { phase: "attempt", ...base });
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
    await recordRow(actorId, { phase: "outcome", ...base, outcome: result.outcome, ...("reason" in result ? { reason: result.reason } : {}), ...(opts.sentence ? { sentence: opts.sentence } : {}) });
  } catch (err) {
    logger.error({ err, objectId: req.objectId, outcome: result.outcome }, "[stripeCheck] repair: the outcome could not be recorded");
  }
  return result;
}

async function repair(req: RepairRequest, opts: RepairOptions): Promise<RepairOutcome> {
  const { stripe } = opts;
  const id = req.objectId;
  let work: Work | RepairOutcome;
  if (id.startsWith("sub_")) work = await subscriptionWork(stripe, id, req.missedDisputeCreations);
  else if (id.startsWith("cs_")) work = await checkoutWork(stripe, id, opts.live, req.missedDisputeCreations);
  else if (id.startsWith("in_")) work = await invoiceWork(stripe, id);
  else if (id.startsWith("du_") || id.startsWith("dp_")) work = await disputeWork(stripe, id, req);
  else if (req.kind === "access_kept") work = await lifetimeRefundWork(stripe, id);
  else work = await purchaseWork(stripe, id, req.missedDisputeCreations);
  if ("outcome" in work) return work;
  if (opts.expectedUserId !== undefined) {
    // Both must agree: the account Stripe's answer binds it to, and any existing account its own record names.
    const claimed = await existingUser(work.claimedUserId);
    if (work.userId !== opts.expectedUserId || (claimed !== null && claimed !== opts.expectedUserId)) {
      await releaseWork(work);
      return {
        outcome: "refused",
        reason: work.userId === null ? "Stripe's answer binds it to no account" : "Stripe's records name a different account for it",
      };
    }
  }
  return applyWork(work, opts.allowRemoval, { ...opts, objectId: req.objectId, kind: req.kind });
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

/**
 * A subscription: its refresh, which also creates a missing source (linking
 * the customer as the first purchase's event does), with every dispute Stripe
 * holds on its paid invoices applied in the same transaction. A subscription
 * repaired into existence or back into access while one of its payments is
 * disputed therefore never shows the access at any committed point: the
 * dispute's hold (or a lost one's revocation) lands with it, as a lifetime
 * purchase's does (PR #1589 round 1).
 */
async function subscriptionWork(stripe: StripeApi, subscriptionId: string, missedDisputeCreations: ReadonlySet<string>): Promise<Work | RepairOutcome> {
  let sub: Stripe.Subscription;
  try { sub = await stripe.subscriptions.retrieve(subscriptionId); } catch { return noop("retrieval_failed"); }
  const local = await findSourceByProviderRef(db, "stripe_subscription", subscriptionId);
  if (!local && !isAppSubscription(sub)) return { outcome: "refused", reason: "this subscription is not one of ours" };
  // Its disputes, read before the lease is taken (the refresh holds it across one bounded read only).
  const invoices = await listAllPages<Stripe.Invoice>((p) => stripe.invoices.list({ subscription: subscriptionId, status: "paid", ...p }));
  if (!invoices.complete) return noop("incomplete_enumeration");
  const disputes: Stripe.Dispute[] = [];
  for (const invoice of invoices.items) {
    if (!invoice.id || invoice.amount_paid <= 0) continue;
    let pi: string | null;
    try { pi = await paymentIntentForInvoice(stripe, invoice.id); } catch { return noop("retrieval_failed"); }
    if (!pi) continue;
    const listed = await disputesOn(stripe, pi);
    if (!listed) return noop("incomplete_enumeration");
    disputes.push(...listed);
  }
  const recorded = new Map(disputes.length
    ? (await db.select({ id: entitlementSourceDisputesTable.stripeDisputeId, status: entitlementSourceDisputesTable.status }).from(entitlementSourceDisputesTable)
      .where(inArray(entitlementSourceDisputesTable.stripeDisputeId, disputes.map((d) => d.id)))).map((r) => [r.id, r.status as string] as const)
    : []);
  const hint = local ? null : await existingUser(sub.metadata?.userId);
  const prepared = await prepareSubscriptionRefresh(stripe, subscriptionId, hint ? { linkHintUserId: hint } : {});
  if (prepared.kind === "noop") return noop(prepared.reason);
  if (prepared.kind !== "subscription") { await releasePrepared(prepared); return noop("unexpected_preparation"); }
  const entitlements: Prepared[] = [prepared];
  // Only what differs from our records: an unchanged dispute has no transition to write.
  for (const dispute of [...disputes].sort((a, b) => a.created - b.created)) {
    if (recorded.get(dispute.id) === dispute.status) continue;
    entitlements.push({ kind: "dispute", lease: prepared.lease, dispute, sourceType: "stripe_subscription", providerRef: subscriptionId });
  }
  const unrecorded = disputes.filter((d) => !recorded.has(d.id));
  return {
    userId: prepared.verified.userId, claimedUserId: sub.metadata?.userId ?? null, entitlements, history: [], judgeNoticesByTier: disputes.length > 0,
    ...(unrecorded.length ? { newDisputes: noticesOwed(unrecorded, missedDisputeCreations) } : {}),
  };
}

/** A completed checkout we have no record of: a pack's grant (its refunds and disputes read with it), or a lifetime purchase with its refund and disputes. */
async function checkoutWork(stripe: StripeApi, sessionId: string, live: boolean, missedDisputeCreations: ReadonlySet<string>): Promise<Work | RepairOutcome> {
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
    // A pack's dispute has no entitlement repair of its own to raise the admin alert (PR #1589 round 1).
    const disputed = pack.kind === "credit_pack" && (pack.money.disputeOpen || pack.money.disputedCents > 0);
    const disputes = disputed ? await disputesOn(stripe, pack.paymentIntentId) : [];
    if (disputes === null) { await releasePackPrepared(pack); return noop("incomplete_enumeration"); }
    return { userId: expectedUserId, claimedUserId: session.metadata?.userId ?? null, entitlements: [], pack, history: [], ...(disputes.length ? { newDisputes: noticesOwed(disputes, missedDisputeCreations) } : {}) };
  }
  const purchase = await prepareOneTimeCheckout(stripe, sessionId, { expectedUserId });
  if (purchase.kind === "noop") return purchase.reason === "not_membership_product"
    ? { outcome: "refused", reason: "this checkout bought nothing that gives membership" }
    : noop(purchase.reason);
  if (purchase.kind !== "lifetime_purchase") { await releasePrepared(purchase); return noop("unexpected_preparation"); }
  // Its refund and disputes, as Stripe stands now, applied in the same transaction that creates the source.
  const pi = purchase.verified.providerRef;
  const [charges, disputes] = await Promise.all([
    listAllPages<Stripe.Charge>((p) => stripe.charges.list({ payment_intent: pi, ...p })),
    listAllPages<Stripe.Dispute>((p) => stripe.disputes.list({ payment_intent: pi, ...p })),
  ]);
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
    userId: expectedUserId, claimedUserId: session.metadata?.userId ?? null, entitlements, history: [], judgeNoticesByTier: true,
    ...(disputes.items.length ? { newDisputes: noticesOwed(disputes.items, missedDisputeCreations) } : {}),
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
    userId, claimedUserId: sub.metadata?.userId ?? null, entitlements: [], pack,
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
  const source = await findSourceByProviderRef(db, prepared.sourceType, prepared.providerRef);
  const [recorded] = await db.select({ id: entitlementSourceDisputesTable.stripeDisputeId }).from(entitlementSourceDisputesTable)
    .where(eq(entitlementSourceDisputesTable.stripeDisputeId, disputeId)).limit(1);
  return {
    userId: source?.userId ?? null, entitlements: [prepared], history: [],
    // The admin alert a new dispute raises, unless a missed event will bring it on replay.
    ...(!recorded ? { newDisputes: noticesOwed([prepared.dispute], req.missedDisputeCreations) } : {}),
  };
}

/** A lifetime purchase Stripe says was refunded in full: the refund event's own path. */
async function lifetimeRefundWork(stripe: StripeApi, paymentIntentId: string): Promise<Work | RepairOutcome> {
  const charges = await listAllPages<Stripe.Charge>((p) => stripe.charges.list({ payment_intent: paymentIntentId, ...p }));
  if (!charges.complete) return noop("incomplete_enumeration");
  const full = charges.items.find((c) => c.refunded === true || c.amount_refunded >= c.amount);
  if (!full) return { outcome: "nothing_to_change", userId: null };
  const source = await findSourceByProviderRef(db, "stripe_lifetime_payment", paymentIntentId);
  if (!source) return { outcome: "refused", reason: "we hold no lifetime purchase for this payment" };
  const prepared = await prepareLifetimeRefund({ paymentIntentId, amountRefunded: full.amount_refunded, chargeAmount: full.amount, currency: full.currency });
  if (prepared.kind === "noop") return noop(prepared.reason);
  return { userId: source.userId, entitlements: [prepared], history: [] };
}

/**
 * A recorded credit purchase (a pack, or a membership invoice's credits): its
 * reconciliation to Stripe's refunds and disputes. A dispute on a purchase
 * that recorded none until now is new to us: its admin alert is owed here,
 * unless a missed event will bring it on replay (PR #1589 round 1).
 */
async function purchaseWork(stripe: StripeApi, paymentIntentId: string, missedDisputeCreations: ReadonlySet<string>): Promise<Work | RepairOutcome> {
  const [purchase] = await db.select({ userId: creditPurchasesTable.userId, disputeOpen: creditPurchasesTable.disputeOpen, disputedCents: creditPurchasesTable.disputedCents })
    .from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, paymentIntentId)).limit(1);
  const pack = await preparePackReconcile(stripe, paymentIntentId);
  if (pack.kind === "not_pack") return { outcome: "refused", reason: "we hold no credit purchase for this payment" };
  if (pack.kind === "noop") return noop(pack.reason);
  const knewOfDispute = !!purchase && (purchase.disputeOpen || purchase.disputedCents > 0);
  const disputedNow = pack.kind === "credit_pack" && (pack.money.disputeOpen || pack.money.disputedCents > 0);
  const disputes = !knewOfDispute && disputedNow ? await disputesOn(stripe, paymentIntentId) : [];
  if (disputes === null) { await releasePackPrepared(pack); return noop("incomplete_enumeration"); }
  return { userId: purchase?.userId ?? null, entitlements: [], pack, history: [], ...(disputes.length ? { newDisputes: noticesOwed(disputes, missedDisputeCreations) } : {}) };
}

// ─── The apply: one transaction, no network ─────────────────────────────────

/**
 * What a member's paid state looks like, read inside the transaction: their
 * tier, their Stripe-backed sources, their credit purchases and grants, and
 * their dispute records. Compared before and after the apply, it says whether
 * the repair changed anything — "nothing to change" is read off the
 * database, never inferred from a writer's flag.
 */
async function snapshot(tx: Tx, userId: string): Promise<{ tier: string | null; credits: number; state: string }> {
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
  return { tier: user?.tier ?? null, credits: ledger?.sum ?? 0, state: JSON.stringify({ tier: user?.tier, sources, purchases, ledger, disputes }) };
}

async function releaseWork(work: Work): Promise<void> {
  // One lease may stand behind several prepared writes (a composed purchase): released once.
  const first = work.entitlements[0];
  if (first) await releasePrepared(first);
  if (work.pack) await releasePackPrepared(work.pack);
}

async function applyWork(work: Work, allowRemoval: boolean, opts: Pick<RepairOptions, "attribution" | "sentence"> & { objectId?: string; kind?: StripeCheckKind } = {}): Promise<RepairOutcome> {
  const release = () => releaseWork(work);
  try {
    const result = await runBoundedApply(async (tx) => {
      const userId = work.userId;
      // The member's account lock first — the same row lock every credit and entitlement writer takes
      // before it mutates — so the before-and-after measurement is this repair's alone: another
      // payment's grant or a spend cannot commit in between and mask a removal from the brake
      // (PR #1589 round 2).
      if (userId) await lockAccountForSpend(userId, tx);
      const before = userId ? await snapshot(tx, userId) : null;
      const notifications: NotificationAction[] = [];
      for (const prepared of work.entitlements) {
        const applied = await applyPrepared(tx, prepared);
        notifications.push(...applied.notifications);
      }
      let granted = false;
      if (work.pack) {
        const applied = await applyPack(tx, work.pack);
        granted = applied.granted;
      }
      // A grant's own history row goes only with the grant (once per invoice besides).
      const history = await withoutRecordedInvoicePaid(tx, work.pack && !granted ? [] : work.history);
      if (history.length) await tx.insert(membershipHistoryTable).values(history);
      const after = userId ? await snapshot(tx, userId) : null;
      const lostAccess = before?.tier === "legendary" && after?.tier !== "legendary";
      // Credits are judged by the member's net balance: a grant taken back in the same step (a purchase
      // already refunded or disputed) removes nothing the member had (PR #1589 round 1).
      const lostCredits = before !== null && after !== null && after.credits < before.credits;
      const removed = lostAccess || lostCredits;
      if (removed && !allowRemoval) throw new Held();
      const changed = before === null || after === null ? notifications.length > 0 || granted : before.state !== after.state || history.length > 0;
      // The member's record of a change made for them commits with the change, or neither does.
      if (changed && opts.attribution) {
        await recordMemberAction(tx, {
          memberId: opts.attribution.memberId,
          actorId: opts.attribution.adminId,
          action: "member_stripe_repair",
          detail: { jobId: opts.attribution.jobId, objectId: opts.objectId ?? null, kind: opts.kind ?? null, sentence: opts.sentence ?? null, removed },
        });
      }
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
        await disputeNotice({ kind: "created", disputeId: d.id, amount: d.amount, currency: d.currency, livemode: d.livemode === true })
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
