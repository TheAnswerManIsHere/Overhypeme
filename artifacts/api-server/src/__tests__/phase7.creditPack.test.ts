/**
 * Launch Phase 7, increment 4: the credit pack (plan
 * docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §1 and §4).
 *
 * Driven through `preparePackGrant` / `preparePackReconcile` / `applyPack`
 * and the webhook's `processAuthenticEvent`, against a typed in-memory Stripe
 * (`FakeStripe` below) that holds sessions, line items, PaymentIntents,
 * refunds and disputes. The repo's Stripe fake driver (`stripeFakeDriver.ts`)
 * produces none of those yet (#695), so these tests bring their own; the code
 * under test calls only the bounded `StripeApi` contract either way.
 *
 *   - a purchase grants its credits once, whether the confirm route or the
 *     webhook applies it, and twice applied is still once;
 *   - what was paid must match the terms frozen at checkout; a non-pack product grants nothing;
 *   - refunds take back in proportion; two half refunds equal one whole; a
 *     pending or failed refund takes nothing; a refund reported before the
 *     grant is applied by the grant;
 *   - half refunded, then disputed in full, then won: half gone, once;
 *   - spend A, dispute A, buy B, win A: back to B's full grant, each
 *     purchase's unspent count right;
 *   - an open pack dispute holds account deletion; resolving it releases it;
 *   - the webhook routes refund and dispute events for a pack, a redelivery
 *     is a no-op, and a pack event that arrives before its grant is retried.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { and, eq, inArray, like } from "drizzle-orm";
import { db, usersTable, creditLedgerTable, creditMovementCausesTable, creditPurchasesTable } from "@workspace/db";
import { isTerminalDisputeStatus, stripeProcessedEventsTable, stripeWebhookAuditTable } from "@workspace/db/schema";
import type { StripeApi } from "../lib/stripeApi.js";
import { applyPack, isClosedDispute, packCreditsOf, preparePackGrant, preparePackReconcile, releasePackPrepared, readDisputes, readRefunds, PACK_SESSION_KEYS, type PackPrepared } from "../lib/credits/pack.js";
import { causeOfMovement, takebackFor, unspentOfLot, hasDeficit } from "../lib/credits/reversals.js";
import { applyAdminAdjustment, creditBalance, CreditAdjustmentError } from "../lib/credits/ledger.js";
import { settleDeficits } from "../lib/credits/reversals.js";
import { openDispute } from "../lib/accountDeletion.js";
import { processAuthenticEvent } from "../lib/webhookHandlers.js";
import { runBoundedApply } from "../lib/membershipLease.js";

const RUN = randomUUID().slice(0, 8);
const userIds: string[] = [];
const eventIds: string[] = [];

interface Purchase { session: Stripe.Checkout.Session; pi: Stripe.PaymentIntent; line: Stripe.LineItem; extra?: Stripe.LineItem }

/** An in-memory Stripe holding exactly what a pack's verification and reconciliation read. */
class FakeStripe {
  sessions = new Map<string, Purchase>();
  pis = new Map<string, Stripe.PaymentIntent>();
  refunds = new Map<string, Stripe.Refund[]>();
  disputes = new Map<string, Stripe.Dispute[]>();
  private n = 0;

  /** A paid pack session for `customer`, with the terms the checkout route would freeze. */
  buy(customer: string, userId: string, opts: { credits?: number; amount?: number; paid?: number; quantity?: number; linePrice?: string; extraLine?: boolean; productMeta?: Record<string, string>; sessionMeta?: Record<string, string> } = {}): { sessionId: string; pi: string } {
    const id = `${RUN}_${++this.n}_${randomUUID().slice(0, 6)}`;
    const credits = opts.credits ?? 30;
    const amount = opts.amount ?? 499;
    const quantity = opts.quantity ?? 1;
    const terms = {
      userId, [PACK_SESSION_KEYS.pack]: "true", [PACK_SESSION_KEYS.credits]: String(credits),
      [PACK_SESSION_KEYS.price]: `price_pack_${RUN}`, [PACK_SESSION_KEYS.amount]: String(amount), ...opts.sessionMeta,
    };
    const pi = { id: `pi_${id}`, object: "payment_intent", status: "succeeded", amount: opts.paid ?? amount * quantity, currency: "usd", livemode: false, metadata: terms } as unknown as Stripe.PaymentIntent;
    const product = { id: `prod_pack_${RUN}`, object: "product", metadata: opts.productMeta ?? { overhype_credit_pack: "true", overhype_credits: String(credits) } } as unknown as Stripe.Product;
    const line = { id: `li_${id}`, object: "item", quantity, price: { id: opts.linePrice ?? `price_pack_${RUN}`, object: "price", product } } as unknown as Stripe.LineItem;
    const session = { id: `cs_${id}`, object: "checkout.session", mode: "payment", customer, payment_status: "paid", payment_intent: pi.id, metadata: terms } as unknown as Stripe.Checkout.Session;
    this.sessions.set(session.id, { session, pi, line, extra: opts.extraLine ? { ...line, id: `li2_${id}`, quantity: 1 } as Stripe.LineItem : undefined });
    this.pis.set(pi.id, pi);
    return { sessionId: session.id, pi: pi.id };
  }
  refund(pi: string, amount: number, status: Stripe.Refund["status"] = "succeeded"): string {
    const r = { id: `re_${RUN}_${++this.n}`, object: "refund", amount, status, payment_intent: pi } as unknown as Stripe.Refund;
    this.refunds.set(pi, [...(this.refunds.get(pi) ?? []), r]);
    return r.id;
  }
  setRefund(pi: string, id: string, status: Stripe.Refund["status"]): void {
    for (const r of this.refunds.get(pi) ?? []) if (r.id === id) (r as { status: string }).status = status!;
  }
  dispute(pi: string, amount: number, status: Stripe.Dispute.Status): string {
    const d = { id: `dp_${RUN}_${++this.n}`, object: "dispute", amount, status, payment_intent: pi } as unknown as Stripe.Dispute;
    this.disputes.set(pi, [...(this.disputes.get(pi) ?? []), d]);
    return d.id;
  }
  setDispute(pi: string, id: string, status: Stripe.Dispute.Status): void {
    for (const d of this.disputes.get(pi) ?? []) if (d.id === id) (d as { status: string }).status = status;
  }

  api(): StripeApi {
    const page = <T>(data: T[]) => Promise.resolve({ object: "list", data, has_more: false, url: "" } as unknown as Stripe.ApiList<T>);
    const missing = (what: string) => Promise.reject(Object.assign(new Error(`No such ${what}`), { code: "resource_missing", statusCode: 404 }));
    return {
      checkout: { sessions: {
        retrieve: (id: string) => this.sessions.has(id) ? Promise.resolve(this.sessions.get(id)!.session) : missing("session"),
        listLineItems: (id: string) => page(this.sessions.has(id) ? [this.sessions.get(id)!.line, ...(this.sessions.get(id)!.extra ? [this.sessions.get(id)!.extra!] : [])] : []),
      } },
      paymentIntents: { retrieve: (id: string) => this.pis.has(id) ? Promise.resolve(this.pis.get(id)!) : missing("payment_intent") },
      products: { retrieve: (id: string) => missing(`product ${id}`) },
      refunds: { list: (p: { payment_intent?: string }) => page(this.refunds.get(p.payment_intent ?? "") ?? []) },
      disputes: { list: (p: { payment_intent?: string }) => page(this.disputes.get(p.payment_intent ?? "") ?? []) },
    } as unknown as StripeApi;
  }
}

/** An account with no credits and a Stripe customer (no free credit: it is never verified here). */
async function account(): Promise<{ userId: string; customer: string }> {
  const userId = `t-pack-${RUN}-${userIds.length}`;
  const customer = `cus_${RUN}_${userIds.length}`;
  userIds.push(userId);
  await db.insert(usersTable).values({ id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: customer });
  return { userId, customer };
}

async function apply(prepared: PackPrepared | { kind: "not_pack" }) {
  try {
    if (prepared.kind !== "credit_pack") return null;
    return await runBoundedApply((tx) => applyPack(tx, prepared));
  } finally {
    await releasePackPrepared(prepared);
  }
}

const grant = async (stripe: FakeStripe, sessionId: string, opts: { expectedUserId?: string } = {}) => apply(await preparePackGrant(stripe.api(), sessionId, opts));
const reconcile = async (stripe: FakeStripe, pi: string) => apply(await preparePackReconcile(stripe.api(), pi));

async function lotOf(pi: string): Promise<number> {
  const [p] = await db.select({ lotId: creditPurchasesTable.lotId }).from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, pi));
  return p!.lotId;
}

/** A picture spend of `n` credits on a lot, as the picture command writes it. */
async function spend(userId: string, lotId: number, n: number) {
  await db.insert(creditLedgerTable).values({ userId, kind: "picture_spend", credits: -n, ref: `picture:t${RUN}${randomUUID().slice(0, 6)}`, lotId });
}

// One outer describe, so this file's cleanup runs when its own tests finish: a
// file-level hook is a root hook under --test-isolation=none and would leave
// these accounts and Stripe event rows in place for the rest of the shard
// (.agents/memory/node-test-top-level-hook-is-root-hook.md).
describe("Launch Phase 7, increment 4: the credit pack", () => {
after(async () => {
  if (eventIds.length) {
    await db.delete(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, eventIds));
    await db.delete(stripeWebhookAuditTable).where(inArray(stripeWebhookAuditTable.eventId, eventIds));
  }
  // The ledger is append-only except the cascade from the account's own deletion.
  await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  await db.execute(`DELETE FROM membership_leases WHERE scope LIKE 'credit_pack:pi_${RUN}%'`);
});

describe("the credit pack's terms and readings", () => {
  it("a product is a pack only when tagged exactly, with a whole credit count, and never as well as a membership", () => {
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "true", overhype_credits: "30" } }, { isMembership: false }), 30);
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "true", overhype_credits: "30" } }, { isMembership: true }), null);
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "yes", overhype_credits: "30" } }, { isMembership: false }), null);
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "true", overhype_credits: "3.5" } }, { isMembership: false }), null);
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "true", overhype_credits: "0" } }, { isMembership: false }), null);
    assert.equal(packCreditsOf({ metadata: { overhype_credit_pack: "true" } }, { isMembership: false }), null);
  });

  it("one rounding rule on the cumulative amount: two half refunds equal one whole, and never more than the purchase", () => {
    const terms = { credits: 30, amountCents: 499 };
    assert.equal(takebackFor(terms, 499), 30);
    assert.equal(takebackFor(terms, 250) + takebackFor(terms, 499) - takebackFor(terms, 250), 30);
    assert.equal(takebackFor(terms, 998), 30, "refund plus dispute never takes back more than was granted");
    assert.equal(takebackFor({ credits: 30, amountCents: 500 }, 250), 15);
  });

  it("a refund counts once succeeded; a dispute counts while open or lost, not once won, and an open inquiry holds without taking", () => {
    const r = (amount: number, status: string) => ({ amount, status }) as unknown as Stripe.Refund;
    assert.equal(readRefunds([r(100, "succeeded"), r(50, "pending"), r(70, "failed"), r(30, "canceled")]), 100);
    const d = (amount: number, status: string) => ({ amount, status }) as unknown as Stripe.Dispute;
    assert.deepEqual(readDisputes([d(499, "needs_response")]), { disputedCents: 499, disputeOpen: true });
    assert.deepEqual(readDisputes([d(499, "lost")]), { disputedCents: 499, disputeOpen: false });
    assert.deepEqual(readDisputes([d(499, "won")]), { disputedCents: 0, disputeOpen: false });
    assert.deepEqual(readDisputes([d(499, "warning_needs_response")]), { disputedCents: 0, disputeOpen: true });
    // Open exactly when the canonical classification says it is not finished (Codex, PR #1413 round 5: `prevented`).
    for (const status of ["warning_needs_response", "warning_under_review", "warning_closed", "needs_response", "under_review", "won", "lost", "prevented"]) {
      assert.equal(readDisputes([d(499, status)]).disputeOpen, !isTerminalDisputeStatus(status), status);
    }
    assert.equal(readDisputes([d(499, "prevented")]).disputeOpen, false);
  });
});

describe("buying a pack", () => {
  it("grants its credits once, whether confirmed, delivered by the webhook, or both", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    const first = await grant(stripe, sessionId, { expectedUserId: userId });
    assert.equal(first?.granted, true);
    const second = await grant(stripe, sessionId);
    assert.equal(second?.granted, false);
    assert.equal(await creditBalance(userId), 30);
    const [purchase] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, pi));
    assert.deepEqual([purchase!.credits, purchase!.amountCents, purchase!.currency, purchase!.kind], [30, 499, "usd", "pack"]);
  });

  it("a pack retagged after checkout is still granted on its frozen terms, once, with no membership (Codex, PR #1413 round 6)", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    // At fulfilment the product says membership, a different count, and no pack mark.
    const { sessionId } = stripe.buy(customer, userId, { credits: 30, productMeta: { overhype_membership: "true", overhype_credits: "999" } });
    assert.equal((await grant(stripe, sessionId, { expectedUserId: userId }))?.granted, true);
    assert.equal((await grant(stripe, sessionId))?.granted, false, "the webhook after the confirm grants nothing more");
    assert.equal(await creditBalance(userId), 30);
    const [user] = await db.select({ tier: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(user!.tier, "registered", "a pack never touches the tier");
  });

  it("grants nothing for a session of another account, a payment that differs from the frozen terms, or a non-pack session", async () => {
    const stripe = new FakeStripe();
    const a = await account();
    const b = await account();
    const theirs = stripe.buy(a.customer, a.userId);
    const refused = await preparePackGrant(stripe.api(), theirs.sessionId, { expectedUserId: b.userId });
    assert.equal(refused.kind, "noop");
    const short = stripe.buy(a.customer, a.userId, { paid: 99 });
    assert.deepEqual(await preparePackGrant(stripe.api(), short.sessionId), { kind: "noop", reason: "terms_mismatch" });
    const plain = stripe.buy(a.customer, a.userId, { sessionMeta: { [PACK_SESSION_KEYS.pack]: "false" } });
    assert.deepEqual(await preparePackGrant(stripe.api(), plain.sessionId), { kind: "noop", reason: "not_credit_pack" });
    assert.equal(await creditBalance(a.userId), 0);
    assert.equal(await creditBalance(b.userId), 0);
  });
});

describe("refunds and disputes take back in proportion, reconciled not replayed", () => {
  it("a half refund takes half; a second half takes the rest; a redelivery moves nothing", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId, { amount: 500 });
    await grant(stripe, sessionId);
    stripe.refund(pi, 250);
    assert.equal((await reconcile(stripe, pi))?.reconciled, 15);
    assert.equal(await creditBalance(userId), 15);
    assert.equal((await reconcile(stripe, pi))?.reconciled, 0, "the same reading again changes nothing");
    stripe.refund(pi, 250);
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 0);
  });

  it("a pending refund takes nothing until it succeeds; a refund that then fails gives the credits back", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    const pending = stripe.refund(pi, 499, "pending");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 30);
    stripe.setRefund(pi, pending, "succeeded");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 0);
    stripe.setRefund(pi, pending, "failed");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 30);
  });

  it("a refund Stripe reports before the grant is applied by the grant", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    stripe.refund(pi, 499);
    assert.equal((await preparePackReconcile(stripe.api(), pi)).kind, "noop", "a pack's PaymentIntent with no grant yet is retried, not dropped");
    await grant(stripe, sessionId);
    assert.equal(await creditBalance(userId), 0);
  });

  it("half refunded, then disputed in full, then the dispute won: half the pack gone, once", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId, { amount: 500 });
    await grant(stripe, sessionId);
    stripe.refund(pi, 250);
    await reconcile(stripe, pi);
    const dp = stripe.dispute(pi, 500, "needs_response");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 0, "refund and dispute together take back the pack once");
    stripe.setDispute(pi, dp, "won");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 15);
  });

  it("a refund after the credits were spent takes the balance below zero (Q4: 1)", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    await spend(userId, await lotOf(pi), 20);
    stripe.refund(pi, 499);
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), -20);
    assert.equal(await hasDeficit(userId, db, false), true);
  });

  it("spend A, dispute A, buy B, win A: the member is back to B's full grant and each purchase's unspent count is right", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const a = stripe.buy(customer, userId);
    await grant(stripe, a.sessionId);
    const lotA = await lotOf(a.pi);
    await spend(userId, lotA, 30);
    const dp = stripe.dispute(a.pi, 499, "needs_response");
    await reconcile(stripe, a.pi);
    assert.equal(await creditBalance(userId), -30);
    const b = stripe.buy(customer, userId);
    await grant(stripe, b.sessionId);
    const lotB = await lotOf(b.pi);
    assert.equal(await creditBalance(userId), 0, "B's grant repays A's deficit");
    assert.equal(await unspentOfLot(lotB, db), 0, "B's credits that repaid the deficit are not B's unspent");
    stripe.setDispute(a.pi, dp, "won");
    await reconcile(stripe, a.pi);
    assert.equal(await creditBalance(userId), 30);
    assert.equal(await unspentOfLot(lotB, db), 30, "B is whole again");
    assert.equal(await unspentOfLot(lotA, db), 0, "A's credits were all spent");
    assert.equal(await hasDeficit(userId, db, false), false);
  });

  it("a deficit is paid at once from another lot that still holds credits, so no credit is both spendable and owed", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const b = stripe.buy(customer, userId);
    await grant(stripe, b.sessionId);
    const a = stripe.buy(customer, userId);
    await grant(stripe, a.sessionId);
    await spend(userId, await lotOf(b.pi), 30);
    await spend(userId, await lotOf(a.pi), 10);
    stripe.refund(a.pi, 499);
    await reconcile(stripe, a.pi);
    assert.equal(await creditBalance(userId), -10);
    const c = stripe.buy(customer, userId);
    await grant(stripe, c.sessionId);
    assert.equal(await creditBalance(userId), 20);
    assert.equal(await unspentOfLot(await lotOf(c.pi), db), 20);
    const repays = await db.select().from(creditLedgerTable).where(and(eq(creditLedgerTable.userId, userId), like(creditLedgerTable.kind, "deficit_%")));
    assert.equal(repays.reduce((s, r) => s + r.credits, 0), 0, "repayments come in pairs that do not move the balance");
  });
});

describe("deficits settle on every path that adds or frees credits (Codex, PR #1413 round 1)", () => {
  const admin = { id: "t-admin", label: "Test admin" };

  it("an admin grant pays a deficit at once, and an admin removal never takes the balance below zero", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    await spend(userId, await lotOf(pi), 30);
    stripe.refund(pi, 499);
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), -30);
    await applyAdminAdjustment({ userId, credits: 40, note: "goodwill", requestId: `adm-${randomUUID()}`, admin });
    assert.equal(await creditBalance(userId), 10);
    assert.equal(await hasDeficit(userId, db, false), false, "the grant repaid the deficit");
    await assert.rejects(
      applyAdminAdjustment({ userId, credits: -40, note: "oops", requestId: `adm-${randomUUID()}`, admin }),
      (e: unknown) => e instanceof CreditAdjustmentError && e.code === "insufficient_balance",
    );
    await applyAdminAdjustment({ userId, credits: -10, note: "remove", requestId: `adm-${randomUUID()}`, admin });
    assert.equal(await creditBalance(userId), 0);
  });

  it("a won dispute's release travels down a chain of repayments: A=0, B=0, C=10", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const a = stripe.buy(customer, userId, { credits: 10 });
    await grant(stripe, a.sessionId);
    const lotA = await lotOf(a.pi);
    await spend(userId, lotA, 10);
    const dpA = stripe.dispute(a.pi, 499, "needs_response");
    await reconcile(stripe, a.pi);
    const b = stripe.buy(customer, userId, { credits: 10 });
    await grant(stripe, b.sessionId);
    const lotB = await lotOf(b.pi);
    assert.equal(await unspentOfLot(lotB, db), 0, "B repaid A");
    const c = stripe.buy(customer, userId, { credits: 10 });
    await grant(stripe, c.sessionId);
    const lotC = await lotOf(c.pi);
    stripe.dispute(b.pi, 499, "needs_response");
    await reconcile(stripe, b.pi);
    assert.equal(await unspentOfLot(lotC, db), 0, "C repaid B");
    stripe.setDispute(a.pi, dpA, "won");
    await reconcile(stripe, a.pi);
    assert.deepEqual(
      [await unspentOfLot(lotA, db), await unspentOfLot(lotB, db), await unspentOfLot(lotC, db)],
      [0, 0, 10],
      "B is still disputed, so the ten credits are C's",
    );
    assert.equal(await creditBalance(userId), 10);
    assert.equal((await reconcile(stripe, a.pi))?.reconciled, 0, "reconciling again adds nothing");
  });

  it("a picture credit returned to a lot that was repaid is settled at the account's next ledger event", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const a = stripe.buy(customer, userId, { credits: 10 });
    await grant(stripe, a.sessionId);
    const lotA = await lotOf(a.pi);
    const ref = `picture:t${RUN}${randomUUID().slice(0, 6)}`;
    await db.insert(creditLedgerTable).values({ userId, kind: "picture_spend", credits: -10, ref, lotId: lotA });
    stripe.refund(a.pi, 499);
    await reconcile(stripe, a.pi);
    const b = stripe.buy(customer, userId, { credits: 10 });
    await grant(stripe, b.sessionId);
    const lotB = await lotOf(b.pi);
    assert.equal(await unspentOfLot(lotB, db), 0, "B repaid A's deficit");
    // The picture failed: its credit goes back to A, as the render worker writes it.
    await db.insert(creditLedgerTable).values({ userId, kind: "picture_return", credits: 10, ref, lotId: lotA });
    await db.transaction((tx) => settleDeficits(userId, tx, false));
    assert.deepEqual([await unspentOfLot(lotA, db), await unspentOfLot(lotB, db)], [0, 10], "A no longer needs B's repayment");
    assert.equal(await creditBalance(userId), 10);
  });
});

describe("an open pack dispute holds account deletion", () => {
  it("holds while open and releases once the dispute is closed", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    assert.equal(await openDispute(userId), false);
    const dp = stripe.dispute(pi, 499, "needs_response");
    await reconcile(stripe, pi);
    assert.equal(await openDispute(userId), true);
    stripe.setDispute(pi, dp, "lost");
    await reconcile(stripe, pi);
    assert.equal(await openDispute(userId), false);
  });
});

describe("the webhook routes a pack's events", () => {
  const event = (type: string, object: Record<string, unknown>): Stripe.Event => {
    const id = `evt_${RUN}_${randomUUID().slice(0, 8)}`;
    eventIds.push(id);
    return { id, object: "event", type, livemode: false, created: 0, data: { object } } as unknown as Stripe.Event;
  };

  it("checkout.session.completed grants; refund.updated reconciles; a redelivery is already processed", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    const sess = stripe.sessions.get(sessionId)!.session;
    assert.equal(await processAuthenticEvent(stripe.api(), event("checkout.session.completed", { ...sess }), "webhook"), "processed");
    assert.equal(await creditBalance(userId), 30);
    stripe.refund(pi, 499);
    const refunded = event("refund.updated", { id: "re_x", payment_intent: pi });
    assert.equal(await processAuthenticEvent(stripe.api(), refunded, "webhook"), "processed");
    assert.equal(await creditBalance(userId), 0);
    assert.equal(await processAuthenticEvent(stripe.api(), refunded, "webhook"), "already_processed");
  });

  it("a pack's refund event that arrives before its grant is retried, never claimed", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { pi } = stripe.buy(customer, userId);
    stripe.refund(pi, 499);
    const early = event("charge.refunded", { id: "ch_x", payment_intent: pi, amount: 499, amount_refunded: 499, currency: "usd", customer });
    await assert.rejects(processAuthenticEvent(stripe.api(), early, "webhook"), /retryable prepare failure \(Hypium pack\): source_unknown/);
  });

  it("a dispute event for a pack reconciles it", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    const dp = stripe.dispute(pi, 499, "under_review");
    assert.equal(await processAuthenticEvent(stripe.api(), event("charge.dispute.updated", { id: dp, payment_intent: pi, status: "under_review", amount: 499, currency: "usd" }), "webhook"), "processed");
    assert.equal(await creditBalance(userId), 0);
  });
});

// Phase 17, Plan 2, B6: 1 to 99 packs in one checkout, one payment, one purchase and one lot for the totals.
describe("buying several packs in one checkout (Phase 17, Plan 2, B6)", () => {
  // The launch pack: $2.99 for 10 Hy, on a session that froze the 1–99 range.
  const launch = { credits: 10, amount: 299, sessionMeta: { [PACK_SESSION_KEYS.maxQuantity]: "99", [PACK_SESSION_KEYS.currency]: "usd" } };

  it("three packs are one $8.97 payment granting 30 Hy once, across confirm, webhook and replay", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId, { ...launch, quantity: 3 });
    const first = await grant(stripe, sessionId, { expectedUserId: userId });
    assert.equal(first?.granted, true);
    const sess = stripe.sessions.get(sessionId)!.session;
    const evId = `evt_${RUN}_${randomUUID().slice(0, 8)}`;
    eventIds.push(evId);
    const completed = { id: evId, object: "event", type: "checkout.session.completed", livemode: false, created: 0, data: { object: { ...sess } } } as unknown as Stripe.Event;
    assert.equal(await processAuthenticEvent(stripe.api(), completed, "webhook"), "processed");
    assert.equal((await grant(stripe, sessionId))?.granted, false, "a replay grants nothing more");
    assert.equal(await creditBalance(userId), 30);
    const purchases = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, pi));
    assert.equal(purchases.length, 1, "one purchase");
    assert.deepEqual([purchases[0]!.credits, purchases[0]!.amountCents, purchases[0]!.priceId, purchases[0]!.packCount], [30, 897, `price_pack_${RUN}`, 3]);
    const grants = await db.select().from(creditLedgerTable).where(and(eq(creditLedgerTable.userId, userId), eq(creditLedgerTable.kind, "pack_grant")));
    assert.deepEqual(grants.map((g) => [g.credits, g.id === purchases[0]!.lotId]), [[30, true]], "one lot for the totals");
  });

  it("the prepared grant carries this purchase's Hy, also on a replay", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId } = stripe.buy(customer, userId, { ...launch, quantity: 4 });
    const prepared = await preparePackGrant(stripe.api(), sessionId, { expectedUserId: userId });
    try {
      assert.equal(prepared.kind, "credit_pack");
      assert.equal(prepared.kind === "credit_pack" ? prepared.grant?.credits : null, 40);
    } finally { await releasePackPrepared(prepared); }
    const replay = await preparePackGrant(stripe.api(), sessionId, { expectedUserId: userId });
    try {
      assert.equal(replay.kind === "credit_pack" ? replay.grant?.credits : null, 40, "a replay still names this purchase's 40 Hy");
    } finally { await releasePackPrepared(replay); }
  });

  it("99 packs grant; a line outside the range, at another price, with a second line, or a wrong amount grants nothing", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const max = stripe.buy(customer, userId, { ...launch, quantity: 99 });
    assert.equal((await grant(stripe, max.sessionId))?.granted, true);
    assert.equal(await creditBalance(userId), 990);
    const refused = [
      stripe.buy(customer, userId, { ...launch, quantity: 100 }),
      stripe.buy(customer, userId, { ...launch, quantity: 0, paid: 299 }),
      stripe.buy(customer, userId, { ...launch, quantity: 3, linePrice: `price_other_${RUN}` }),
      stripe.buy(customer, userId, { ...launch, quantity: 3, paid: 299 }),
      stripe.buy(customer, userId, { ...launch, quantity: 3, paid: 299 * 3 + 1 }),
      stripe.buy(customer, userId, { ...launch, quantity: 2, extraLine: true }),
      stripe.buy(customer, userId, { ...launch, quantity: 3, sessionMeta: { ...launch.sessionMeta, [PACK_SESSION_KEYS.maxQuantity]: "2" } }),
      stripe.buy(customer, userId, { ...launch, quantity: 3, sessionMeta: { ...launch.sessionMeta, [PACK_SESSION_KEYS.maxQuantity]: "abc" } }),
    ];
    for (const r of refused) {
      const prepared = await preparePackGrant(stripe.api(), r.sessionId);
      assert.deepEqual(prepared, { kind: "noop", reason: "terms_mismatch" }, r.sessionId);
    }
    assert.equal(await creditBalance(userId), 990, "nothing more granted");
  });

  it("a session opened before quantity existed grants one pack, and only one", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const old = { credits: 10, amount: 299 };
    const one = stripe.buy(customer, userId, { ...old, quantity: 1 });
    assert.equal((await grant(stripe, one.sessionId))?.granted, true);
    const three = stripe.buy(customer, userId, { ...old, quantity: 3 });
    assert.deepEqual(await preparePackGrant(stripe.api(), three.sessionId), { kind: "noop", reason: "terms_mismatch" });
    assert.equal(await creditBalance(userId), 10);
  });

  it("a partial refund and a dispute of a multi-pack purchase reverse in proportion", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId, { ...launch, quantity: 3 });
    await grant(stripe, sessionId);
    stripe.refund(pi, 299);
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 20, "one pack's refund takes back one pack's Hy");
    stripe.dispute(pi, 598, "needs_response");
    await reconcile(stripe, pi);
    assert.equal(await creditBalance(userId), 0, "a dispute of the rest takes back the rest");
  });
});

// Issue #1921 (plan PLAN_CREDIT_HISTORY_WORDS.md): the facts a history line names, recorded when they happen.
describe("Issue #1921: a pack records its count, and every take-back and give-back records why it moved", () => {
  /** Each reversal or release of a purchase, oldest first, with its recorded cause. */
  async function causesOf(pi: string): Promise<Array<{ kind: string; cause: string | null }>> {
    const rows = await db.select({ kind: creditLedgerTable.kind, cause: creditMovementCausesTable.cause })
      .from(creditLedgerTable)
      .leftJoin(creditMovementCausesTable, eq(creditMovementCausesTable.ledgerId, creditLedgerTable.id))
      .where(and(inArray(creditLedgerTable.kind, ["reversal", "reversal_release"]), like(creditLedgerTable.ref, `${pi}#%`)))
      .orderBy(creditLedgerTable.id);
    return rows;
  }

  it("the cause is what moved in the movement's direction, and nothing else (unit)", () => {
    const at = (refundedCents: number, disputedCents: number, disputeClosed = false) => ({ refundedCents, disputedCents, disputeClosed });
    assert.equal(causeOfMovement("take", at(0, 0), at(250, 0)), "refund");
    assert.equal(causeOfMovement("take", at(0, 0), at(0, 500)), "dispute");
    assert.equal(causeOfMovement("take", at(0, 0), at(250, 500)), "both");
    assert.equal(causeOfMovement("take", at(0, 500), at(250, 0)), "refund", "a dispute ending while a refund appears: the take-back is the refund's");
    assert.equal(causeOfMovement("give", at(0, 500), at(250, 0, true)), "dispute_closed", "…and a give-back is the closed dispute's");
    assert.equal(causeOfMovement("give", at(250, 0), at(0, 0)), "refund_failed");
    assert.equal(causeOfMovement("give", at(0, 500), at(0, 0, false)), "unknown", "a dispute that stopped counting without closing is not called closed");
    assert.equal(causeOfMovement("give", at(250, 500), at(0, 0, true)), "unknown", "both totals falling is unknown");
    assert.equal(causeOfMovement("take", at(0, 0), at(0, 0)), "unknown");
    assert.equal(isClosedDispute({ status: "won" }), true);
    for (const s of ["lost", "needs_response", "under_review", "warning_closed", "warning_needs_response"] as const) assert.equal(isClosedDispute({ status: s }), false, s);
  });

  it("a pack purchase records one pack, and no membership period", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, pi));
    assert.equal(p!.packCount, 1);
    assert.equal(p!.membershipPeriod, null);
  });

  it("a refund, a dispute, and a refund before the grant each record their cause; a redelivery records nothing twice", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const a = stripe.buy(customer, userId);
    await grant(stripe, a.sessionId);
    stripe.refund(a.pi, 499);
    await reconcile(stripe, a.pi);
    await reconcile(stripe, a.pi);
    assert.deepEqual(await causesOf(a.pi), [{ kind: "reversal", cause: "refund" }]);

    const b = stripe.buy(customer, userId);
    await grant(stripe, b.sessionId);
    stripe.dispute(b.pi, 499, "needs_response");
    await reconcile(stripe, b.pi);
    assert.deepEqual(await causesOf(b.pi), [{ kind: "reversal", cause: "dispute" }]);

    const c = stripe.buy(customer, userId);
    stripe.refund(c.pi, 499);
    await grant(stripe, c.sessionId);
    assert.deepEqual(await causesOf(c.pi), [{ kind: "reversal", cause: "refund" }], "a refund the grant reads is a refund");
  });

  it("a half refund, then a full dispute, then the dispute won: each line names what moved it (Q10)", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId, { amount: 500 });
    await grant(stripe, sessionId);
    stripe.refund(pi, 250);
    await reconcile(stripe, pi);
    const dp = stripe.dispute(pi, 500, "needs_response");
    await reconcile(stripe, pi);
    stripe.setDispute(pi, dp, "won");
    await reconcile(stripe, pi);
    assert.deepEqual(await causesOf(pi), [
      { kind: "reversal", cause: "refund" },
      { kind: "reversal", cause: "dispute" },
      { kind: "reversal_release", cause: "dispute_closed" },
    ]);
  });

  it("a refund that succeeds and then fails gives back as a failed refund (Q7); an inquiry alone records nothing", async () => {
    const stripe = new FakeStripe();
    const { userId, customer } = await account();
    const { sessionId, pi } = stripe.buy(customer, userId);
    await grant(stripe, sessionId);
    stripe.dispute(pi, 499, "warning_needs_response");
    await reconcile(stripe, pi);
    assert.deepEqual(await causesOf(pi), [], "an inquiry moves no Hypium");
    const re = stripe.refund(pi, 499);
    await reconcile(stripe, pi);
    stripe.setRefund(pi, re, "failed");
    await reconcile(stripe, pi);
    assert.deepEqual(await causesOf(pi), [{ kind: "reversal", cause: "refund" }, { kind: "reversal_release", cause: "refund_failed" }]);
  });
});
});
