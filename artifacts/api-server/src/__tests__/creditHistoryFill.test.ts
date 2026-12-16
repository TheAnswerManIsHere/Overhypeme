/**
 * @purpose The recurring fill of older Hypium history facts (Issue #1921, plan PLAN_CREDIT_HISTORY_WORDS.md, *Filling existing data* and the Testing Plan's Pass bullet): the row-state matrix, idempotence, per-mode counts and the coverage report, a failed read retried, an incomplete listing left for retry, a late pack from the old writer filled, the other mode's memberships untouched, and a captured cause never overwritten.
 * @subsystem membership
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { db } from "@workspace/db";
import { creditLedgerTable, creditMovementCausesTable, creditPurchasesTable, usersTable, type CreditMovementCause } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";

import type { StripeApi } from "../lib/stripeApi.js";
import { creditHistoryCoverage, historicalCause, possibleCauses, runCreditHistoryFill } from "../lib/credits/historyFill.js";

const PREFIX = "t-chf-";
const RUN = randomUUID().slice(0, 8);
const priceMonthly = `price_m_${RUN}`;
const priceAnnual = `price_y_${RUN}`;

/** The Stripe reads the fill makes: invoices with their lines, prices, and each PaymentIntent's refunds and disputes. */
class FakeStripe {
  invoices = new Map<string, Stripe.InvoiceLineItem[]>();
  refunds = new Map<string, Array<Pick<Stripe.Refund, "status" | "amount">>>();
  disputes = new Map<string, Array<Pick<Stripe.Dispute, "status" | "amount">>>();
  unreadable = new Set<string>();
  calls = 0;

  invoice(id: string, prices: string[]): void {
    this.invoices.set(id, prices.map((price, i) => ({
      id: `il_${id}_${i}`, object: "line_item", amount: 499, quantity: 1,
      pricing: { price_details: { price } },
      parent: { type: "subscription_item_details", subscription_item_details: { proration: false } },
    }) as unknown as Stripe.InvoiceLineItem));
  }
  api(): StripeApi {
    const page = <T>(data: T[]) => Promise.resolve({ object: "list", data: data.map((d, i) => ({ id: `x${i}`, ...d })), has_more: false } as unknown as Stripe.ApiList<T>);
    const fail = (what: string) => Promise.reject(new Error(`unreadable ${what}`));
    return {
      invoices: {
        retrieve: (id: string) => { this.calls++; return this.unreadable.has(id) ? fail(id) : Promise.resolve({ id, lines: { data: this.invoices.get(id) ?? [], has_more: false } }); },
        listLineItems: (id: string) => page(this.invoices.get(id) ?? []),
      },
      prices: {
        retrieve: (id: string) => Promise.resolve({
          id, object: "price", type: "recurring", active: true,
          recurring: { interval: id === priceAnnual ? "year" : "month", interval_count: 1 },
          product: { id: `prod_${RUN}`, object: "product", metadata: { overhype_membership: "true", overhype_credits_monthly: "40", overhype_credits_annual: "400" } },
        }),
      },
      refunds: { list: (p: { payment_intent: string }) => { this.calls++; return this.unreadable.has(p.payment_intent) ? fail(p.payment_intent) : page(this.refunds.get(p.payment_intent) ?? []); } },
      disputes: { list: (p: { payment_intent: string }) => page(this.disputes.get(p.payment_intent) ?? []) },
    } as unknown as StripeApi;
  }
}

const mine: string[] = [];
async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  mine.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered" });
  return id;
}

/** A purchase as the previous release wrote it: no facts. */
async function purchase(userId: string, kind: "pack" | "membership", live = false, over: { membershipPeriod?: "month" | "year" | "mixed" } = {}) {
  const pi = `pi_${RUN}_${randomUUID().slice(0, 8)}`;
  const invoiceId = kind === "membership" ? `in_${pi}` : null;
  const [lot] = await db.insert(creditLedgerTable).values({ userId, kind: kind === "pack" ? "pack_grant" : "membership_grant", credits: 30, ref: invoiceId ?? pi }).returning({ id: creditLedgerTable.id });
  const [p] = await db.insert(creditPurchasesTable).values({
    userId, kind, providerRef: pi, invoiceId, credits: 30, amountCents: 500, currency: "usd", livemode: live, lotId: lot!.id,
    membershipPeriod: over.membershipPeriod ?? null,
  }).returning({ id: creditPurchasesTable.id });
  return { pi, invoiceId: invoiceId!, lotId: lot!.id, id: p!.id };
}

async function move(userId: string, p: { pi: string; lotId: number }, kind: "reversal" | "reversal_release", credits: number, n: number, cause?: CreditMovementCause): Promise<number> {
  const [row] = await db.insert(creditLedgerTable).values({ userId, kind, credits, ref: `${p.pi}#${n}`, lotId: p.lotId }).returning({ id: creditLedgerTable.id });
  if (cause) await db.insert(creditMovementCausesTable).values({ ledgerId: row!.id, cause });
  return row!.id;
}

const factsOf = async (id: number) => (await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.id, id)))[0]!;
async function causesOf(ids: number[]): Promise<Array<string | null>> {
  const rows = await db.select().from(creditMovementCausesTable).where(inArray(creditMovementCausesTable.ledgerId, ids));
  return ids.map((id) => rows.find((r) => r.ledgerId === id)?.cause ?? null);
}

/** Every run is scoped to this file's accounts, so a shard's other files' rows are never filled here. */
describe("Issue #1921: the credit history fill", () => {
  const cleanup = () => db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  before(cleanup);
  after(cleanup);

  it("which causes a purchase's whole history allows (unit)", () => {
    const refunded = possibleCauses([{ status: "succeeded" }], []);
    assert.equal(historicalCause("reversal", refunded), "refund");
    assert.equal(historicalCause("reversal_release", refunded), "refund_failed");
    assert.equal(historicalCause("reversal", possibleCauses([{ status: "failed" }], [])), "refund", "a refund that later failed still happened");
    const disputed = possibleCauses([], [{ status: "won" }]);
    assert.equal(historicalCause("reversal", disputed), "dispute");
    assert.equal(historicalCause("reversal_release", disputed), "dispute_closed");
    assert.equal(historicalCause("reversal_release", possibleCauses([], [{ status: "lost" }])), "unknown", "no closed dispute on record");
    assert.equal(historicalCause("reversal", possibleCauses([{ status: "succeeded" }], [{ status: "won" }])), "unknown", "both possible: never one named");
    assert.equal(historicalCause("reversal", possibleCauses([{ status: "pending" }], [{ status: "warning_closed" }])), "unknown", "an inquiry and a pending refund moved nothing");
  });

  it("packs get one each in both modes with no Stripe call; memberships get their invoice's period, or mixed; a second run changes nothing", async () => {
    const userId = await member();
    const stripe = new FakeStripe();
    const testPack = await purchase(userId, "pack", false);
    const livePack = await purchase(userId, "pack", true);
    const monthly = await purchase(userId, "membership");
    stripe.invoice(monthly.invoiceId, [priceMonthly]);
    const annual = await purchase(userId, "membership");
    stripe.invoice(annual.invoiceId, [priceAnnual]);
    const mixed = await purchase(userId, "membership");
    stripe.invoice(mixed.invoiceId, [priceMonthly, priceAnnual]);
    const mixedAtGrant = await purchase(userId, "membership", false, { membershipPeriod: "mixed" });
    stripe.invoice(mixedAtGrant.invoiceId, [priceMonthly]);
    const liveMembership = await purchase(userId, "membership", true);
    stripe.invoice(liveMembership.invoiceId, [priceMonthly]);

    const first = await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal((await factsOf(testPack.id)).packCount, 1);
    assert.equal((await factsOf(livePack.id)).packCount, 1, "the inactive mode's packs too, without switching modes");
    assert.equal((await factsOf(monthly.id)).membershipPeriod, "month");
    assert.equal((await factsOf(annual.id)).membershipPeriod, "year");
    assert.equal((await factsOf(mixed.id)).membershipPeriod, "mixed");
    assert.equal((await factsOf(mixedAtGrant.id)).membershipPeriod, "mixed", "a mixed grant is never replaced by a fill");
    assert.equal((await factsOf(liveMembership.id)).membershipPeriod, null, "the other mode's memberships wait until it is active");
    assert.ok(first.packs >= 2 && first.periods.filled >= 2 && first.periods.unknown >= 1, JSON.stringify(first));

    const calls = stripe.calls;
    const second = await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal(stripe.calls, calls, "nothing of this file's is read again");
    assert.equal((await factsOf(monthly.id)).membershipPeriod, "month");
    void second;

    // A pack the previous release writes after the migration is filled by the next run.
    const late = await purchase(userId, "pack", false);
    await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal((await factsOf(late.id)).packCount, 1);
  });

  it("a failed invoice read leaves the purchase awaiting and is retried", async () => {
    const userId = await member();
    const stripe = new FakeStripe();
    const m = await purchase(userId, "membership");
    stripe.invoice(m.invoiceId, [priceAnnual]);
    stripe.unreadable.add(m.invoiceId);
    const r = await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.ok(r.periods.failed >= 1);
    assert.equal((await factsOf(m.id)).membershipPeriod, null);
    stripe.unreadable.delete(m.invoiceId);
    await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal((await factsOf(m.id)).membershipPeriod, "year");
  });

  it("causes: refunds only → refund; a half refund, full dispute and won dispute → unknown; a captured cause survives; an incomplete listing records nothing", async () => {
    const userId = await member();
    const stripe = new FakeStripe();

    const refundedOnly = await purchase(userId, "pack");
    stripe.refunds.set(refundedOnly.pi, [{ status: "succeeded", amount: 500 }]);
    const r1 = await move(userId, refundedOnly, "reversal", -30, 1);

    const round1 = await purchase(userId, "pack");
    stripe.refunds.set(round1.pi, [{ status: "succeeded", amount: 250 }]);
    stripe.disputes.set(round1.pi, [{ status: "won", amount: 500 }]);
    const a = await move(userId, round1, "reversal", -15, 1);
    const b = await move(userId, round1, "reversal", -15, 2);
    const c = await move(userId, round1, "reversal_release", 15, 3);

    const captured = await purchase(userId, "pack");
    stripe.refunds.set(captured.pi, [{ status: "succeeded", amount: 500 }]);
    stripe.disputes.set(captured.pi, [{ status: "lost", amount: 500 }]);
    const kept = await move(userId, captured, "reversal", -30, 1, "dispute");
    const filled = await move(userId, captured, "reversal", -1, 2);

    const unreadable = await purchase(userId, "pack");
    stripe.unreadable.add(unreadable.pi);
    const waiting = await move(userId, unreadable, "reversal", -30, 1);

    await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.deepEqual(await causesOf([r1]), ["refund"]);
    assert.deepEqual(await causesOf([a, b, c]), ["unknown", "unknown", "unknown"], "the latest totals never name an earlier movement's cause");
    assert.deepEqual(await causesOf([kept, filled]), ["dispute", "unknown"], "the captured cause is never overwritten");
    assert.deepEqual(await causesOf([waiting]), [null], "left for the next run");

    stripe.unreadable.delete(unreadable.pi);
    stripe.refunds.set(unreadable.pi, [{ status: "succeeded", amount: 500 }]);
    await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.deepEqual(await causesOf([waiting]), ["refund"]);
  });

  // PR #1929 round 1 (Codex 4937918517): a block of purchases Stripe cannot read never holds back a readable
  // one behind it. 101 is past the cap the first version had, so this fails on a capped head of the queue.
  it("a readable purchase behind 101 unreadable ones is filled in one pass, for periods and for causes; the unreadable stay awaiting and recover", async () => {
    const userId = await member();
    const stripe = new FakeStripe();
    const blocked: Array<{ id: number; invoiceId: string; pi: string; reversal: number }> = [];
    for (let i = 0; i < 101; i++) {
      const m = await purchase(userId, "membership");
      stripe.invoice(m.invoiceId, [priceMonthly]);
      stripe.unreadable.add(m.invoiceId);
      stripe.unreadable.add(m.pi);
      blocked.push({ id: m.id, invoiceId: m.invoiceId, pi: m.pi, reversal: await move(userId, m, "reversal", -1, 1) });
    }
    const readable = await purchase(userId, "membership");
    stripe.invoice(readable.invoiceId, [priceAnnual]);
    stripe.refunds.set(readable.pi, [{ status: "succeeded", amount: 500 }]);
    const readableReversal = await move(userId, readable, "reversal", -30, 1);

    const first = await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal((await factsOf(readable.id)).membershipPeriod, "year", "the readable period is filled past the block");
    assert.deepEqual(await causesOf([readableReversal]), ["refund"], "the readable cause is filled past the block");
    assert.equal((await factsOf(blocked[0]!.id)).membershipPeriod, null, "an unreadable purchase stays awaiting");
    assert.deepEqual(await causesOf([blocked[100]!.reversal]), [null]);
    assert.ok(first.periods.failed >= 101 && first.causes.failed >= 101, JSON.stringify(first));

    for (const b of blocked) { stripe.unreadable.delete(b.invoiceId); stripe.unreadable.delete(b.pi); stripe.refunds.set(b.pi, [{ status: "succeeded", amount: 500 }]); }
    await runCreditHistoryFill({ stripe: stripe.api(), live: false, users: mine });
    assert.equal((await factsOf(blocked[100]!.id)).membershipPeriod, "month", "recovered once Stripe answers");
    assert.deepEqual(await causesOf([blocked[0]!.reversal]), ["refund"]);
  });

  it("the coverage report counts what remains per mode, read-only", async () => {
    const userId = await member();
    await purchase(userId, "membership", true);
    const before = await creditHistoryCoverage();
    const live = before.find((c) => c.live === true);
    assert.ok(live && live.periodsAwaiting >= 1, JSON.stringify(before));
    assert.deepEqual(await creditHistoryCoverage(), before, "reading it changes nothing");
  });
});
