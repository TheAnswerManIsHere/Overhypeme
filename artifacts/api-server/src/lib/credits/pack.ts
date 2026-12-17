/**
 * @purpose The credit pack (launch Phase 7, increment 4; plan PLAN_PHASE7_IMAGE_OFFERING.md §4): what makes a Stripe product a pack, the terms frozen at checkout, the grant from a verified paid session, and the reconciliation of its refunds and disputes. Prepare retrieves from Stripe under a lease on the purchase with no transaction open; apply writes in one transaction under the account lock, with no network call.
 * @subsystem membership
 *
 * Trust boundary: a credit count, an amount or a user never comes from a
 * caller or an event payload. The grant reads the session Stripe returns, the
 * snapshot this server wrote into its metadata when it created the session,
 * and the PaymentIntent; a reconciliation reads the refunds and disputes
 * Stripe lists for the PaymentIntent. An event only names what to retrieve.
 */
import type Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { creditLedgerTable, creditPurchasesTable, db, type CreditMembershipPeriod, type CreditPurchaseKind } from "@workspace/db";
import { isTerminalDisputeStatus } from "@workspace/db/schema";
import type { StripeApi } from "../stripeApi";
import type { Executor } from "../visualConceptOwner";
import { logger } from "../logger";
import { acquireLeaseWithWait, assertFenceHeld, releaseLease, type LeaseHandle } from "../membershipLease";
import { loadMembershipConfig } from "../membershipTiming";
import { listAllPages, verifyOneTimeMembershipPurchase } from "../entitlementVerification";
import { makeVerificationDeps } from "../membershipRefresh";
import { lockAccountForSpend } from "./pictures";
import { causeOfMovement, reconcileTakeback, settleDeficits, takebackFor } from "./reversals";
import { readCreditMode } from "./mode";

/** The product metadata key that makes a product a credit pack; its value must be exactly "true". */
export const CREDIT_PACK_METADATA_KEY = "overhype_credit_pack";
/** The product metadata key carrying how many credits one pack grants. */
export const CREDIT_PACK_CREDITS_KEY = "overhype_credits";
/** Session and PaymentIntent metadata the checkout route writes: the pack's terms at checkout. */
/**
 * The terms frozen on a pack's checkout session. `currency` is frozen from
 * Phase 17, Plan 2, increment 2b (B4); a session opened before carries none,
 * and is granted by the rules it was sold under.
 */
export const PACK_SESSION_KEYS = { pack: CREDIT_PACK_METADATA_KEY, credits: CREDIT_PACK_CREDITS_KEY, price: "overhype_price", amount: "overhype_amount", currency: "overhype_currency", maxQuantity: "overhype_max_quantity" } as const;

/**
 * How many packs one checkout may buy (Phase 17, Plan 2, B6; David's Q68: 2).
 * The pack session's one line is adjustable within this range, and the range
 * is frozen on the session (`PACK_SESSION_KEYS.maxQuantity`) beside the
 * per-pack terms. A session opened before carries no range, and its rule was
 * exactly one pack.
 */
export const PACK_QUANTITY = { minimum: 1, maximum: 99 } as const;

/**
 * The most packs a session's frozen terms allow: its frozen range, one for a
 * session opened before quantity existed, or null when the frozen value is not
 * a range this server writes (nothing is sold or granted on it).
 */
export function packMaxQuantityOf(metadata: Record<string, string> | null | undefined): number | null {
  const raw = metadata?.[PACK_SESSION_KEYS.maxQuantity];
  if (raw === undefined) return 1;
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= PACK_QUANTITY.minimum && n <= PACK_QUANTITY.maximum ? n : null;
}

const MAX_PACK_CREDITS = 10_000;

/**
 * The credits a product grants as a pack, or null when it is not one. Fails
 * closed: the flag must be exactly "true" and the count a whole number in
 * range. A product that is also a membership product is never a pack.
 */
export function packCreditsOf(product: Pick<Stripe.Product, "metadata"> | null | undefined, opts: { isMembership: boolean }): number | null {
  if (!product || opts.isMembership) return null;
  if (product.metadata?.[CREDIT_PACK_METADATA_KEY] !== "true") return null;
  const raw = product.metadata?.[CREDIT_PACK_CREDITS_KEY] ?? "";
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= MAX_PACK_CREDITS ? n : null;
}

/** What a pack's refunds and disputes currently return, as Stripe lists them. */
export interface PackMoneyReading {
  refundedCents: number;
  disputedCents: number;
  disputeOpen: boolean;
  /**
   * Whether a dispute that took Hypium back has closed without taking it (won,
   * or otherwise finished without counting): the evidence a give-back's
   * `dispute_closed` cause needs (Issue #1921, Q7). An inquiry never counts.
   */
  disputeClosed: boolean;
}

/** A refund counts once it has succeeded; a pending, failed or cancelled one moves nothing (plan §1). */
export function readRefunds(refunds: Stripe.Refund[]): number {
  return refunds.filter((r) => r.status === "succeeded").reduce((s, r) => s + r.amount, 0);
}

/**
 * A dispute takes credits back while open or lost and stops when won (plan
 * §1). An inquiry (`warning_*`) moves no money and takes nothing, but while it
 * is open it holds the account's deletion, as any open dispute does.
 */
export function readDisputes(disputes: Stripe.Dispute[]): { disputedCents: number; disputeOpen: boolean } {
  const counting = new Set<Stripe.Dispute.Status>(["needs_response", "under_review", "lost"]);
  return {
    disputedCents: disputes.filter((d) => counting.has(d.status)).reduce((s, d) => s + d.amount, 0),
    // Finished is the one canonical classification the membership disputes use
    // too (`prevented` included); anything else, unknown statuses too, holds (Codex, PR #1413 round 5).
    disputeOpen: disputes.some((d) => !isTerminalDisputeStatus(d.status)),
  };
}

/** A dispute that once could count and has finished without taking anything: won, or another terminal status that does not count. */
export function isClosedDispute(dispute: Pick<Stripe.Dispute, "status">): boolean {
  return !dispute.status.startsWith("warning_") && isTerminalDisputeStatus(dispute.status) && dispute.status !== "lost";
}

export async function readMoney(stripe: StripeApi, paymentIntentId: string): Promise<PackMoneyReading | null> {
  const [refunds, disputes] = await Promise.all([
    listAllPages<Stripe.Refund>((p) => stripe.refunds.list({ payment_intent: paymentIntentId, ...p })),
    listAllPages<Stripe.Dispute>((p) => stripe.disputes.list({ payment_intent: paymentIntentId, ...p })),
  ]);
  if (!refunds.complete || !disputes.complete) {
    logger.warn({ paymentIntentId, refunds: refunds.complete || refunds.reason, disputes: disputes.complete || disputes.reason }, "credit pack: refunds or disputes could not be fully listed");
    return null;
  }
  return { refundedCents: readRefunds(refunds.items), ...readDisputes(disputes.items), disputeClosed: disputes.items.some(isClosedDispute) };
}

/**
 * The terms of a verified paid purchase of credits: a pack session, from the
 * snapshot the server wrote at checkout, or a membership invoice, from its
 * paid lines (lib/credits/membership.ts).
 */
export interface PackTerms {
  purchaseKind: CreditPurchaseKind;
  userId: string;
  paymentIntentId: string;
  /** The ledger grant's ref: the PaymentIntent for a pack, the invoice for a membership. */
  ledgerRef: string;
  sessionId: string | null;
  invoiceId: string | null;
  priceId: string;
  credits: number;
  amountCents: number;
  currency: string;
  livemode: boolean;
  /** A membership's billing period, from the invoice lines that decided its grant; null for a pack (Issue #1921). */
  membershipPeriod: CreditMembershipPeriod | null;
  /** How many packs, the verified quantity; null for a membership (Issue #1921). */
  packCount: number | null;
}

export type PackPrepared =
  | { kind: "credit_pack"; lease: LeaseHandle; grant: PackTerms | null; paymentIntentId: string; money: PackMoneyReading; purchaseKind: CreditPurchaseKind }
  | { kind: "noop"; reason: string };

const leaseScope = (paymentIntentId: string) => `credit_pack:${paymentIntentId}`;

export async function claimPackLease(paymentIntentId: string): Promise<LeaseHandle | null> {
  const config = await loadMembershipConfig();
  return acquireLeaseWithWait(leaseScope(paymentIntentId), config.lease_ttl_seconds, config.lease_waiter_timeout_seconds);
}

export async function releasePackLease(lease: LeaseHandle): Promise<void> {
  await releaseLease(lease).catch((err) => logger.warn({ err, scope: lease.scope }, "credit pack: lease release failed"));
}

/** Release the lease a prepared pack write holds. Safe on a no-op. */
export async function releasePackPrepared(prepared: PackPrepared | { kind: "not_pack" }): Promise<void> {
  if (prepared.kind === "credit_pack") await releasePackLease(prepared.lease);
}

/** Whether a retrieved session is one this server created for a pack: it alone writes this metadata. */
export function isPackSession(session: Pick<Stripe.Checkout.Session, "metadata" | "mode">): boolean {
  return session.mode === "payment" && session.metadata?.[PACK_SESSION_KEYS.pack] === "true";
}

/**
 * Verify a pack session and its payment, check what was paid against the
 * terms frozen at checkout, and read its refunds and disputes, under the
 * purchase's lease. Used by the confirm route and `checkout.session.completed`
 * alike, so both reach the same grant, which its ref makes happen once.
 */
export async function preparePackGrant(stripe: StripeApi, sessionId: string, opts: { expectedUserId?: string } = {}): Promise<PackPrepared> {
  const verified = await verifyOneTimeMembershipPurchase(sessionId, makeVerificationDeps(stripe), opts);
  if (!verified.ok) {
    logger.warn({ sessionId, code: verified.code, detail: verified.detail }, "credit pack: purchase not verified");
    return { kind: "noop", reason: verified.code };
  }
  const meta = verified.session.metadata ?? {};
  // Classified by the snapshot this server wrote at checkout, which it writes
  // only after refusing a membership product; the product's live tags never
  // veto a paid pack (plan §4: a later metadata change affects future sales
  // only; Codex, PR #1413 round 6).
  if (!isPackSession(verified.session)) return { kind: "noop", reason: "not_credit_pack" };
  // The frozen terms are per pack; the purchase is the paid quantity of them (B6).
  const credits = Number(meta[PACK_SESSION_KEYS.credits]);
  const amountCents = Number(meta[PACK_SESSION_KEYS.amount]);
  const priceId = meta[PACK_SESSION_KEYS.price] ?? "";
  const maxQuantity = packMaxQuantityOf(meta);
  // What was paid must be exactly the snapshot: one line, the snapshotted price, a quantity within the
  // frozen range (exactly one for a session opened before quantity existed), an amount of price times
  // quantity, and — where the session froze one (B4) — its currency, so an offer is never granted charged in another.
  const frozenCurrency = meta[PACK_SESSION_KEYS.currency];
  const [line, ...more] = verified.lineItems;
  const quantity = line?.quantity ?? 0;
  const paidOk = Number.isInteger(credits) && credits >= 1 && credits <= MAX_PACK_CREDITS
    && Number.isInteger(amountCents) && amountCents > 0
    && line != null && more.length === 0
    && line.price?.id === priceId
    && maxQuantity !== null && Number.isInteger(quantity) && quantity >= PACK_QUANTITY.minimum && quantity <= maxQuantity
    && verified.amount === amountCents * quantity
    && (frozenCurrency === undefined || (verified.currency ?? "").toLowerCase() === frozenCurrency);
  if (!paidOk) {
    logger.error({ sessionId, paymentIntentId: verified.providerRef }, "credit pack: what was paid does not match the terms frozen at checkout — nothing granted");
    return { kind: "noop", reason: "terms_mismatch" };
  }
  const lease = await claimPackLease(verified.providerRef);
  if (!lease) return { kind: "noop", reason: "source_busy" };
  const money = await readMoney(stripe, verified.providerRef);
  if (!money) { await releasePackLease(lease); return { kind: "noop", reason: "incomplete_enumeration" }; }
  return {
    kind: "credit_pack", lease, paymentIntentId: verified.providerRef, money, purchaseKind: "pack",
    grant: {
      purchaseKind: "pack", userId: verified.userId, paymentIntentId: verified.providerRef,
      ledgerRef: verified.providerRef, sessionId, invoiceId: null, priceId,
      credits: credits * quantity, amountCents: amountCents * quantity, currency: verified.currency, livemode: verified.livemode,
      // The verified quantity: the paid line's, within the range frozen at checkout (B6).
      membershipPeriod: null, packCount: quantity,
    },
  };
}

/**
 * What a refund or dispute event for this PaymentIntent means for a purchase
 * of credits (a pack, or a membership invoice that granted credits):
 * `not_pack` (no such purchase; the caller carries on as before), a prepared
 * reconciliation, or a retryable no-op when the PaymentIntent is a pack's whose
 * grant has not landed yet (the grant reads its refunds and disputes too, and
 * a redelivery finds it).
 *
 * The purchase is looked up under its lease. A grant holds the same lease
 * from before it reads the refunds and disputes until its transaction commits,
 * so a refund event for a membership invoice whose grant is in flight either
 * runs first (and the grant then reads the refund) or waits and finds the
 * purchase; it can never be claimed as `not_pack` in between.
 */
export async function preparePackReconcile(stripe: StripeApi, paymentIntentId: string): Promise<PackPrepared | { kind: "not_pack" }> {
  const lease = await claimPackLease(paymentIntentId);
  if (!lease) return { kind: "noop", reason: "source_busy" };
  const [purchase] = await db.select({ kind: creditPurchasesTable.kind }).from(creditPurchasesTable)
    .where(eq(creditPurchasesTable.providerRef, paymentIntentId)).limit(1);
  if (!purchase) {
    await releasePackLease(lease);
    let pi: Stripe.PaymentIntent;
    try {
      pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    } catch (err) {
      logger.warn({ err, paymentIntentId }, "credit pack: payment intent could not be retrieved");
      return { kind: "noop", reason: "retrieval_failed" };
    }
    if (pi.metadata?.[PACK_SESSION_KEYS.pack] !== "true") return { kind: "not_pack" };
    return { kind: "noop", reason: "source_unknown" };
  }
  const money = await readMoney(stripe, paymentIntentId);
  if (!money) { await releasePackLease(lease); return { kind: "noop", reason: "incomplete_enumeration" }; }
  return { kind: "credit_pack", lease, grant: null, paymentIntentId, money, purchaseKind: purchase.kind };
}

export interface PackApplied {
  applied: boolean;
  userId: string | null;
  granted: boolean;
  /** Credits moved by the reconciliation: positive taken back, negative given back. */
  reconciled: number;
}

/**
 * The prepared writes, in the caller's transaction: the fence, the account
 * lock, the grant (once, by its ref), the purchase row, the reconciliation to
 * what Stripe reports, and settling any deficit. No network.
 */
export async function applyPack(tx: Executor, prepared: PackPrepared): Promise<PackApplied> {
  if (prepared.kind !== "credit_pack") return { applied: false, userId: null, granted: false, reconciled: 0 };
  await assertFenceHeld(tx as Parameters<typeof assertFenceHeld>[0], prepared.lease);
  let granted = false;
  if (prepared.grant) {
    const g = prepared.grant;
    const ledgerKind = g.purchaseKind === "pack" ? "pack_grant" : "membership_grant";
    await lockAccountForSpend(g.userId, tx);
    const inserted = await tx.insert(creditLedgerTable)
      .values({ userId: g.userId, kind: ledgerKind, credits: g.credits, ref: g.ledgerRef })
      .onConflictDoNothing().returning({ id: creditLedgerTable.id });
    granted = inserted.length > 0;
    const [lot] = await tx.select({ id: creditLedgerTable.id, userId: creditLedgerTable.userId }).from(creditLedgerTable)
      .where(and(eq(creditLedgerTable.kind, ledgerKind), eq(creditLedgerTable.ref, g.ledgerRef))).limit(1);
    if (!lot || lot.userId !== g.userId) throw new Error(`Hypium ${g.purchaseKind} ${g.ledgerRef}: its grant belongs to another account`);
    await tx.insert(creditPurchasesTable).values({
      userId: g.userId, kind: g.purchaseKind, providerRef: g.paymentIntentId, checkoutSessionId: g.sessionId,
      invoiceId: g.invoiceId, priceId: g.priceId,
      credits: g.credits, amountCents: g.amountCents, currency: g.currency, livemode: g.livemode, lotId: lot.id,
      membershipPeriod: g.membershipPeriod, packCount: g.packCount,
    }).onConflictDoNothing();
  }
  const [purchase] = await tx.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, prepared.paymentIntentId)).limit(1);
  if (!purchase) return { applied: granted, userId: prepared.grant?.userId ?? null, granted, reconciled: 0 };
  if (!prepared.grant) await lockAccountForSpend(purchase.userId, tx);
  // Settlement runs among the lots the active mode shows (./mode.ts); an
  // unreadable mode rolls the whole apply back, and Stripe redelivers.
  const live = await readCreditMode(tx);
  const target = takebackFor(purchase, prepared.money.refundedCents + prepared.money.disputedCents);
  // Why it moves, from the stored reading the last reconciliation wrote to the new one (Issue #1921): the
  // cause is recorded beside the movement, in this transaction.
  const cause = (direction: "take" | "give") => causeOfMovement(direction, purchase, prepared.money);
  const reconciled = await reconcileTakeback({ userId: purchase.userId, providerRef: purchase.providerRef, lotId: purchase.lotId, target, cause }, tx, live);
  if (granted && reconciled === 0) await settleDeficits(purchase.userId, tx, live);
  await tx.update(creditPurchasesTable).set({
    refundedCents: prepared.money.refundedCents, disputedCents: prepared.money.disputedCents,
    disputeOpen: prepared.money.disputeOpen, reconciledAt: new Date(),
  }).where(eq(creditPurchasesTable.id, purchase.id));
  return { applied: granted || reconciled !== 0, userId: purchase.userId, granted, reconciled };
}
