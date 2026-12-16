/**
 * Launch Phase 7, increment 5: membership credits (plan
 * docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §1 and §5).
 *
 * Driven through `prepareMembershipGrant` / `preparePackReconcile` /
 * `applyPack` and the webhook's `processAuthenticEvent`, against a typed
 * in-memory Stripe (`FakeStripe` below) holding invoices, their lines and
 * payments, prices, subscriptions, refunds and disputes.
 *
 *   - monthly renewals grant each month once; an annual purchase grants its
 *     year; a redelivered invoice grants nothing more;
 *   - a trial invoice of zero, a proration-only invoice and another
 *     product's invoice grant nothing;
 *   - a switch invoice carrying a full annual period and prorations grants
 *     the annual amount once; a late monthly payment after a switch grants
 *     the monthly amount it paid for;
 *   - the credits frozen at checkout win over a later edit of the product;
 *   - a refund or dispute of a granting invoice takes back in proportion;
 *   - the first invoice arriving before the account is linked is granted,
 *     not dropped; another app's invoice is left alone;
 *   - a new one-time (lifetime) membership checkout is refused.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, creditPurchasesTable, creditLedgerTable } from "@workspace/db";
import { activityFeedTable, membershipHistoryTable, stripeProcessedEventsTable, stripeWebhookAuditTable } from "@workspace/db/schema";
import type { StripeApi } from "../lib/stripeApi.js";
import { applyPack, preparePackReconcile, releasePackPrepared, type PackPrepared } from "../lib/credits/pack.js";
import { membershipCheckoutRefusal, MEMBERSHIP_CREDITS_KEYS, MEMBERSHIP_SNAPSHOT_KEYS, creditPeriodOf, membershipCreditsOf, membershipSnapshotFor, periodOfLines, prepareMembershipGrant } from "../lib/credits/membership.js";
import { applyAdminAdjustment, creditBalance } from "../lib/credits/ledger.js";
import { unspentPaidCredits } from "../lib/credits/reversals.js";
import { listCreditPurchases, suggestedRefundCents } from "../lib/credits/purchases.js";
import { processAuthenticEvent } from "../lib/webhookHandlers.js";
import { runBoundedApply } from "../lib/membershipLease.js";

const RUN = randomUUID().slice(0, 8);
const userIds: string[] = [];
const eventIds: string[] = [];

// The launch terms (Phase 17, Plan 2, B8): 20 Hy a month at $4.99, 240 a year at $39.99.
const MONTHLY = 20;
const ANNUAL = 240;
const priceMonthly = `price_m_${RUN}`;
const priceAnnual = `price_y_${RUN}`;
const priceOther = `price_o_${RUN}`;

interface LineSpec { price: string; amount: number; proration?: boolean; quantity?: number }

/** An in-memory Stripe holding exactly what a membership invoice's grant and reconciliation read. */
class FakeStripe {
  invoices = new Map<string, Stripe.Invoice>();
  payments = new Map<string, string>();
  subs = new Map<string, Stripe.Subscription>();
  refunds = new Map<string, Stripe.Refund[]>();
  disputes = new Map<string, Stripe.Dispute[]>();
  products = new Map<string, Stripe.Product>();
  private n = 0;

  constructor() {
    this.products.set("membership", { id: `prod_m_${RUN}`, object: "product", metadata: { overhype_membership: "true", [MEMBERSHIP_CREDITS_KEYS.month]: String(MONTHLY), [MEMBERSHIP_CREDITS_KEYS.year]: String(ANNUAL) } } as unknown as Stripe.Product);
    this.products.set("other", { id: `prod_o_${RUN}`, object: "product", metadata: {} } as unknown as Stripe.Product);
  }

  price(id: string): Stripe.Price {
    const product = id === priceOther ? this.products.get("other")! : this.products.get("membership")!;
    const interval = id === priceAnnual ? "year" : "month";
    return { id, object: "price", type: "recurring", active: true, recurring: { interval, interval_count: 1 }, product } as unknown as Stripe.Price;
  }

  /** A subscription bought at checkout for `userId`, with the server's snapshot of `price`. */
  subscribe(customer: string, userId: string, price = priceMonthly, opts: { appTag?: boolean } = {}): string {
    const id = `sub_${RUN}_${++this.n}_${randomUUID().slice(0, 6)}`;
    const metadata = { ...(opts.appTag === false ? {} : { app: "overhype" }), userId, ...membershipSnapshotFor(this.price(price)) };
    const item = { id: `si_${id}`, object: "subscription_item", price: this.price(price), quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 };
    this.subs.set(id, {
      id, object: "subscription", customer, status: "active", livemode: false, cancel_at_period_end: false, metadata,
      items: { object: "list", data: [item], has_more: false },
    } as unknown as Stripe.Subscription);
    return id;
  }

  /** A paid invoice on `sub` with these lines; the PaymentIntent pays `amount_paid` (the lines' sum, unless given). */
  invoice(customer: string, sub: string, lines: LineSpec[], opts: { paid?: number } = {}): { invoiceId: string; pi: string } {
    const tag = `${RUN}_${++this.n}_${randomUUID().slice(0, 6)}`;
    const id = `in_${tag}`;
    const pi = `pi_${tag}`;
    const data = lines.map((l, i) => ({
      id: `il_${id}_${i}`, object: "line_item", amount: l.amount, quantity: l.quantity ?? 1,
      pricing: { type: "price_details", price_details: { price: l.price, product: "p" } },
      parent: { type: "subscription_item_details", subscription_item_details: { proration: l.proration ?? false, subscription: sub } },
    }));
    const paid = opts.paid ?? Math.max(0, lines.reduce((s, l) => s + l.amount, 0));
    this.invoices.set(id, {
      id, object: "invoice", status: "paid", amount_paid: paid, currency: "usd", livemode: false, customer,
      parent: { type: "subscription_details", subscription_details: { subscription: sub } },
      lines: { object: "list", data, has_more: false },
    } as unknown as Stripe.Invoice);
    if (paid > 0) this.payments.set(id, pi);
    return { invoiceId: id, pi };
  }

  /** The plan switch route's metadata write: Stripe merges it into the subscription's. */
  switchTo(sub: string, price: string): void {
    const s = this.subs.get(sub)!;
    (s as { metadata: Record<string, string> }).metadata = { ...s.metadata, ...membershipSnapshotFor(this.price(price)) };
  }

  refund(pi: string, amount: number): void {
    this.refunds.set(pi, [...(this.refunds.get(pi) ?? []), { id: `re_${RUN}_${++this.n}`, amount, status: "succeeded", payment_intent: pi } as unknown as Stripe.Refund]);
  }
  dispute(pi: string, amount: number, status: Stripe.Dispute.Status): void {
    this.disputes.set(pi, [...(this.disputes.get(pi) ?? []), { id: `dp_${RUN}_${++this.n}`, amount, status, payment_intent: pi } as unknown as Stripe.Dispute]);
  }

  api(): StripeApi {
    const page = <T>(data: T[]) => Promise.resolve({ object: "list", data, has_more: false, url: "" } as unknown as Stripe.ApiList<T>);
    const missing = (what: string) => Promise.reject(Object.assign(new Error(`No such ${what}`), { code: "resource_missing", statusCode: 404 }));
    return {
      invoices: {
        retrieve: (id: string) => this.invoices.has(id) ? Promise.resolve(this.invoices.get(id)!) : missing("invoice"),
        listLineItems: (id: string) => page(this.invoices.get(id)?.lines.data ?? []),
      },
      invoicePayments: {
        list: (p: { invoice?: string; payment?: { payment_intent?: string } }) => {
          if (p.invoice) {
            const pi = this.payments.get(p.invoice);
            return page(pi ? [{ id: `inpay_${pi}`, status: "paid", invoice: p.invoice, payment: { type: "payment_intent", payment_intent: pi } }] : []);
          }
          const inv = [...this.payments.entries()].find(([, pi]) => pi === p.payment?.payment_intent)?.[0];
          return page(inv ? [{ id: `inpay_${inv}`, invoice: inv }] : []);
        },
      },
      prices: { retrieve: (id: string) => Promise.resolve(this.price(id)) },
      products: { retrieve: (id: string) => Promise.resolve([...this.products.values()].find((p) => p.id === id) ?? missing("product")) },
      subscriptions: { retrieve: (id: string) => this.subs.has(id) ? Promise.resolve(this.subs.get(id)!) : missing("subscription") },
      subscriptionItems: { list: (p: { subscription: string }) => page(this.subs.get(p.subscription)?.items.data ?? []) },
      paymentIntents: { retrieve: (id: string) => Promise.resolve({ id, object: "payment_intent", metadata: {} } as unknown as Stripe.PaymentIntent) },
      charges: { list: () => page([]) },
      checkout: { sessions: { list: () => page([]) } },
      refunds: { list: (p: { payment_intent?: string }) => page(this.refunds.get(p.payment_intent ?? "") ?? []) },
      disputes: { list: (p: { payment_intent?: string }) => page(this.disputes.get(p.payment_intent ?? "") ?? []) },
    } as unknown as StripeApi;
  }
}

/** An account with no credits (never verified here, so no free credit), linked to a customer unless told otherwise. */
async function account(opts: { linked?: boolean } = {}): Promise<{ userId: string; customer: string }> {
  const userId = `t-mcred-${RUN}-${userIds.length}`;
  const customer = `cus_m_${RUN}_${userIds.length}`;
  userIds.push(userId);
  await db.insert(usersTable).values({ id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: opts.linked === false ? null : customer });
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

async function grant(stripe: FakeStripe, invoiceId: string, sub: string, userId: string) {
  return apply(await prepareMembershipGrant(stripe.api(), invoiceId, stripe.subs.get(sub)!, userId));
}

function event(type: string, object: Record<string, unknown>): Stripe.Event {
  const id = `evt_${RUN}_${randomUUID().slice(0, 8)}`;
  eventIds.push(id);
  return { id, object: "event", type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object } } as unknown as Stripe.Event;
}

describe("Launch Phase 7, increment 5: membership credits", () => {
  after(async () => {
    if (eventIds.length) {
      await db.delete(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, eventIds));
      await db.delete(stripeWebhookAuditTable).where(inArray(stripeWebhookAuditTable.eventId, eventIds));
    }
    await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, userIds));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    await db.execute(`DELETE FROM membership_leases WHERE scope LIKE 'credit_pack:pi_${RUN}%' OR scope LIKE '%sub_${RUN}%'`);
  });

  describe("what a membership price grants", () => {
    it("credits are defined per paid month or year only, as whole numbers, and fail closed", () => {
      assert.equal(creditPeriodOf({ recurring: { interval: "month", interval_count: 1 } } as Stripe.Price), "month");
      assert.equal(creditPeriodOf({ recurring: { interval: "month", interval_count: 3 } } as Stripe.Price), null);
      assert.equal(creditPeriodOf({ recurring: { interval: "week", interval_count: 1 } } as Stripe.Price), null);
      assert.equal(creditPeriodOf({ recurring: null } as Stripe.Price), null);
      assert.equal(membershipCreditsOf({ metadata: { [MEMBERSHIP_CREDITS_KEYS.year]: "400" } }, "year"), 400);
      assert.equal(membershipCreditsOf({ metadata: { [MEMBERSHIP_CREDITS_KEYS.year]: "400" } }, "month"), null);
      assert.equal(membershipCreditsOf({ metadata: { [MEMBERSHIP_CREDITS_KEYS.month]: "4.5" } }, "month"), null);
      assert.equal(membershipCreditsOf({ metadata: { [MEMBERSHIP_CREDITS_KEYS.month]: "0" } }, "month"), null);
    });
  });

  describe("lifetime is no longer sold", () => {
    it("a new one-time membership checkout is refused; monthly and annual are sold; an inactive price is refused", () => {
      assert.match(membershipCheckoutRefusal({ active: true, type: "one_time" })!, /no longer sold/);
      assert.equal(membershipCheckoutRefusal({ active: true, type: "recurring" }), null);
      assert.match(membershipCheckoutRefusal({ active: false, type: "recurring" })!, /not active/);
    });
  });

  describe("a paid invoice grants by its own lines", () => {
    it("monthly renewals grant each month once; a redelivery grants nothing more; the purchase records the Stripe mode", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const may = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      const june = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      assert.equal((await grant(stripe, may.invoiceId, sub, userId))?.granted, true);
      assert.equal((await grant(stripe, may.invoiceId, sub, userId))?.granted, false);
      assert.equal((await grant(stripe, june.invoiceId, sub, userId))?.granted, true);
      assert.equal(await creditBalance(userId), 2 * MONTHLY);
      const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.invoiceId, may.invoiceId));
      assert.deepEqual([p!.kind, p!.providerRef, p!.credits, p!.amountCents, p!.livemode], ["membership", may.pi, MONTHLY, 499, false]);
      assert.deepEqual([p!.membershipPeriod, p!.packCount], ["month", null], "Issue #1921: a monthly invoice records its period, and no pack count");
      const lots = await db.select({ kind: creditLedgerTable.kind, ref: creditLedgerTable.ref }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId));
      assert.deepEqual(lots.map((l) => l.kind), ["membership_grant", "membership_grant"]);
      assert.deepEqual(lots.map((l) => l.ref).sort(), [may.invoiceId, june.invoiceId].sort());
    });

    it("an annual purchase grants its whole year at purchase (Q2: 1)", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId, priceAnnual);
      const inv = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3999 }]);
      await grant(stripe, inv.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), ANNUAL);
      const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.invoiceId, inv.invoiceId));
      assert.equal(p!.membershipPeriod, "year", "Issue #1921: an annual invoice records its period");
    });

    it("Issue #1921: deciding lines that bill different periods record `mixed`; the grant is unchanged", async () => {
      assert.equal(periodOfLines([]), null);
      assert.equal(periodOfLines(["month", "month"]), "month");
      assert.equal(periodOfLines(["year", "month"]), "mixed");
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const both = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }, { price: priceAnnual, amount: 3999 }]);
      await grant(stripe, both.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY + ANNUAL);
      const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.invoiceId, both.invoiceId));
      assert.equal(p!.membershipPeriod, "mixed");
    });

    it("a trial invoice of zero, a proration-only invoice and another product's invoice grant nothing", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const trial = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 0 }]);
      assert.deepEqual(await prepareMembershipGrant(stripe.api(), trial.invoiceId, stripe.subs.get(sub)!, userId), { kind: "noop", reason: "no_paid_amount" });
      const prorations = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3000, proration: true }, { price: priceMonthly, amount: -200, proration: true }]);
      assert.deepEqual(await prepareMembershipGrant(stripe.api(), prorations.invoiceId, stripe.subs.get(sub)!, userId), { kind: "noop", reason: "no_membership_credits" });
      const other = stripe.invoice(customer, sub, [{ price: priceOther, amount: 999 }]);
      assert.deepEqual(await prepareMembershipGrant(stripe.api(), other.invoiceId, stripe.subs.get(sub)!, userId), { kind: "noop", reason: "no_membership_credits" });
      assert.equal(await creditBalance(userId), 0);
    });

    it("a switch invoice carrying a full annual period and prorations grants the annual amount once", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const sw = stripe.invoice(customer, sub, [
        { price: priceAnnual, amount: 3999 },
        { price: priceMonthly, amount: -250, proration: true },
      ]);
      await grant(stripe, sw.invoiceId, sub, userId);
      await grant(stripe, sw.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), ANNUAL);
      const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.invoiceId, sw.invoiceId));
      assert.equal(p!.amountCents, 3749, "the purchase's terms are what was charged");
      assert.equal(p!.membershipPeriod, "year", "Issue #1921: an annual switch with prorations records annual");
    });

    it("a late monthly payment that lands after a switch grants the monthly amount it paid for", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId, priceAnnual);
      const late = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      await grant(stripe, late.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY);
      const [p] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.invoiceId, late.invoiceId));
      assert.equal(p!.membershipPeriod, "month", "Issue #1921: a late monthly invoice after an annual switch records monthly");
    });

    it("the credits frozen at checkout win over a later edit of the product; a price the snapshot does not name reads the product", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      assert.equal(stripe.subs.get(sub)!.metadata[MEMBERSHIP_SNAPSHOT_KEYS.month.credits], String(MONTHLY));
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.month] = "5";
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.year] = "50";
      const monthly = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      await grant(stripe, monthly.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY, "the snapshot's 20, not the product's new 5");
      const annual = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3999 }]);
      await grant(stripe, annual.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY + 50);
    });
  });

  describe("what deleting loses, and the Refunds page's suggested refund (Q7: 1, Q8: 1)", () => {
    it("the suggested refund is the price times the unspent share, never more than is left to return", () => {
      assert.equal(suggestedRefundCents({ credits: 240, amountCents: 3999 }, 180, 0), 2999, "annual at $39.99 with 60 of 240 spent suggests $29.99");
      assert.equal(suggestedRefundCents({ credits: 240, amountCents: 3999 }, 0, 0), 0);
      assert.equal(suggestedRefundCents({ credits: 240, amountCents: 3999 }, 240, 3500), 499, "capped by what is left to return");
    });

    it("counts only paid lots' unspent credits, and lists each purchase with its granted, unspent and suggested refund", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId, priceAnnual);
      const inv = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3999 }]);
      await grant(stripe, inv.invoiceId, sub, userId);
      await applyAdminAdjustment({ userId, credits: -60, note: "spent in test", requestId: `adm-${randomUUID()}`, admin: { id: "admin-test", label: "Test admin" } });
      await applyAdminAdjustment({ userId, credits: 7, note: "goodwill", requestId: `adm-${randomUUID()}`, admin: { id: "admin-test", label: "Test admin" } });
      assert.equal(await unspentPaidCredits(userId, db), 180, "the admin grant is not paid for, so it is not counted");
      const { rows } = await listCreditPurchases({ search: userId, page: 1, limit: 10 });
      assert.equal(rows.length, 1);
      assert.deepEqual(
        [rows[0]!.kind, rows[0]!.stripePaymentIntentId, rows[0]!.stripeInvoiceId, rows[0]!.creditsGranted, rows[0]!.creditsUnspent, rows[0]!.suggestedRefundCents],
        ["membership", inv.pi, inv.invoiceId, 240, 180, 2999],
      );
      // The operator refunds the suggestion in Stripe: the reversal takes exactly the unspent credits.
      stripe.refund(inv.pi, 2999);
      await apply(await preparePackReconcile(stripe.api(), inv.pi));
      assert.equal(await unspentPaidCredits(userId, db), 0);
      assert.equal(await creditBalance(userId), 7, "what was spent stays spent, the goodwill stays, nothing is owed");
    });
  });

  describe("a plan switch keeps each period's frozen terms (Codex, PR #1432 round 1)", () => {
    it("a monthly invoice after a switch still grants the monthly terms sold; the switch freezes the annual terms then; a later edit moves neither", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.month] = "5";
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.year] = "50";
      stripe.switchTo(sub, priceAnnual);
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.year] = "7";
      const late = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      await grant(stripe, late.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY, "the monthly terms sold at checkout, not the product's 5");
      const sw = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3999 }, { price: priceMonthly, amount: -250, proration: true }]);
      await grant(stripe, sw.invoiceId, sub, userId);
      await grant(stripe, sw.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY + 50, "the annual terms frozen at the switch, once");
      const renewal = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 3999 }]);
      await grant(stripe, renewal.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY + 100, "a later product edit does not move the next annual grant");
    });
  });

  describe("a membership sold with no credits keeps none (Codex, PR #1432 round 3)", () => {
    it("a later edit granting credits reaches new sales only; the existing subscription's frozen zero holds", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      delete stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.month];
      const sub = stripe.subscribe(customer, userId);
      assert.equal(stripe.subs.get(sub)!.metadata[MEMBERSHIP_SNAPSHOT_KEYS.month.credits], "0", "the terms sold, no credits, are frozen");
      stripe.products.get("membership")!.metadata[MEMBERSHIP_CREDITS_KEYS.month] = String(MONTHLY);
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      assert.deepEqual(await prepareMembershipGrant(stripe.api(), inv.invoiceId, stripe.subs.get(sub)!, userId), { kind: "noop", reason: "no_membership_credits" });
      const later = await account();
      const laterSub = stripe.subscribe(later.customer, later.userId);
      const laterInv = stripe.invoice(later.customer, laterSub, [{ price: priceMonthly, amount: 499 }]);
      await grant(stripe, laterInv.invoiceId, laterSub, later.userId);
      assert.equal(await creditBalance(later.userId), MONTHLY, "a sale after the edit gets the new terms");
      assert.equal(await creditBalance(userId), 0);
    });
  });

  describe("refunds and disputes of a granting invoice", () => {
    it("a refund takes back in proportion and a lost dispute takes the rest, reconciled once", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId, priceAnnual);
      const inv = stripe.invoice(customer, sub, [{ price: priceAnnual, amount: 4000 }]);
      await grant(stripe, inv.invoiceId, sub, userId);
      stripe.refund(inv.pi, 1000);
      assert.equal((await apply(await preparePackReconcile(stripe.api(), inv.pi)))?.reconciled, 60);
      assert.equal(await creditBalance(userId), 180);
      stripe.dispute(inv.pi, 3000, "lost");
      await apply(await preparePackReconcile(stripe.api(), inv.pi));
      await apply(await preparePackReconcile(stripe.api(), inv.pi));
      assert.equal(await creditBalance(userId), 0);
    });

    it("a refund reported before the grant is applied by the grant", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 500 }]);
      stripe.refund(inv.pi, 250);
      await grant(stripe, inv.invoiceId, sub, userId);
      assert.equal(await creditBalance(userId), MONTHLY / 2);
    });

    it("the webhook reconciles a refunded membership invoice and still records its refund", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 500 }]);
      await grant(stripe, inv.invoiceId, sub, userId);
      stripe.refund(inv.pi, 500);
      const refunded = event("charge.refunded", { id: `ch_${RUN}`, payment_intent: inv.pi, amount: 500, amount_refunded: 500, currency: "usd", customer });
      assert.equal(await processAuthenticEvent(stripe.api(), refunded, "webhook"), "processed");
      assert.equal(await creditBalance(userId), 0);
      const history = await db.execute(`SELECT event FROM membership_history WHERE user_id = '${userId}'`);
      assert.ok((history.rows as Array<{ event: string }>).some((r) => r.event === "refund"), "the refund's audit row is still written");
    });
  });

  describe("invoice.paid through the webhook", () => {
    it("grants a linked account's invoice once, a redelivery is already processed", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account();
      const sub = stripe.subscribe(customer, userId);
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      const paid = event("invoice.paid", { ...stripe.invoices.get(inv.invoiceId)! });
      assert.equal(await processAuthenticEvent(stripe.api(), paid, "webhook"), "processed");
      assert.equal(await processAuthenticEvent(stripe.api(), paid, "webhook"), "already_processed");
      assert.equal(await creditBalance(userId), MONTHLY);
    });

    it("the first invoice arriving before the account is linked is granted, not dropped", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account({ linked: false });
      const sub = stripe.subscribe(customer, userId);
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      assert.equal(await processAuthenticEvent(stripe.api(), event("invoice.paid", { ...stripe.invoices.get(inv.invoiceId)! }), "webhook"), "processed");
      assert.equal(await creditBalance(userId), MONTHLY);
      const [u] = await db.select({ customer: usersTable.stripeCustomerId }).from(usersTable).where(eq(usersTable.id, userId));
      assert.equal(u!.customer, customer, "the customer is linked the way the checkout event would have linked it");
    });

    it("another app's invoice for an unknown customer is left alone, as before", async () => {
      const stripe = new FakeStripe();
      const { userId, customer } = await account({ linked: false });
      const sub = stripe.subscribe(customer, userId, priceMonthly, { appTag: false });
      const inv = stripe.invoice(customer, sub, [{ price: priceMonthly, amount: 499 }]);
      assert.equal(await processAuthenticEvent(stripe.api(), event("invoice.paid", { ...stripe.invoices.get(inv.invoiceId)! }), "webhook"), "processed");
      assert.equal(await creditBalance(userId), 0);
    });
  });
});
