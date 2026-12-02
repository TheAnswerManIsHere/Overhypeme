/**
 * The cost ledger's bills, revenue and Costs page (launch Phase 11, increment
 * 2; plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *Checking against the
 * bill*, *Hidden AI costs*, *Revenue and the unit figure*; Issue #1448).
 *
 * Invariants proved here:
 *  - a recorded fal submission's bill is not looked up, none yet, read failed
 *    or billed, and those stay distinct; a bill of zero is billed; a late bill
 *    is picked up; a final day is never touched;
 *  - a provider's daily bill is dated by the request's day, a day with no bill
 *    reads zero, and a later read corrects a day without adding to it;
 *  - OpenAI's bill is the account's and each project's; another currency is
 *    refused, never summed as dollars; without the admin key nothing is read;
 *  - a configured source unread for two days rings once, a read re-arms it,
 *    and an unconfigured source never rings;
 *  - revenue counts this app's charges only, a refund or dispute on its own
 *    day, Stripe's fees as a cost, and the account's own fees apart;
 *  - the page lists unlabelled and new kinds first, uses the bill where read,
 *    shows fal's remainder outside the service, and the cost per delivered
 *    picture;
 *  - the page builds, and its API answers, once a source has been read, each
 *    source's times given as ISO and a later failure telling it failing
 *    (Issue #1462).
 *
 * Days are in 2001 and endpoints are named "tcl-…", so nothing here meets
 * another test's rows.
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import request from "supertest";
import { db } from "@workspace/db";
import {
  aiCostDailyTotalsTable,
  aiCostDaysTable,
  aiCostRecordsTable,
  costSourceReadsTable,
  providerDailyBillsTable,
  revenueDailyTotalsTable,
  usersTable,
} from "@workspace/db/schema";
import { and, eq, gte, like, lt } from "drizzle-orm";

import {
  alertUnreadSources,
  fillFalRequestBills,
  noteSourceRead,
  parseOpenAiCostsPage,
  readFalDailyBills,
  readOpenAiDailyBills,
  trailingDays,
  readSource,
  ProviderReadError,
} from "../lib/costLedger/bills.js";
import { foldTransactions, readRevenue, categoryOf } from "../lib/costLedger/revenue.js";
import { buildCostsReport, orderKinds, parsePeriod, previousPeriod } from "../lib/costLedger/report.js";
import { recomputeOpenDays } from "../lib/costLedger/upkeep.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import type { StripeApi } from "../lib/stripeApi.js";
import type { BillingEvent } from "../lib/comparison/billedCost.js";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setCostsLimiterForTest } from "../routes/adminCosts.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";

const D = (d: number) => `2001-03-${String(d).padStart(2, "0")}`;
const at = (day: string, hhmm = "12:00") => new Date(`${day}T${hhmm}:00.000Z`);
const USER_PREFIX = "tcl-costs-";

async function clean(): Promise<void> {
  await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "%tcl-%"));
  await db.delete(aiCostDailyTotalsTable).where(and(gte(aiCostDailyTotalsTable.day, "2001-01-01"), lt(aiCostDailyTotalsTable.day, "2002-01-01")));
  await db.delete(aiCostDaysTable).where(and(gte(aiCostDaysTable.day, "2001-01-01"), lt(aiCostDaysTable.day, "2002-01-01")));
  await db.delete(providerDailyBillsTable).where(and(gte(providerDailyBillsTable.day, "2001-01-01"), lt(providerDailyBillsTable.day, "2002-01-01")));
  await db.delete(revenueDailyTotalsTable).where(and(gte(revenueDailyTotalsTable.day, "2001-01-01"), lt(revenueDailyTotalsTable.day, "2002-01-01")));
  await db.delete(costSourceReadsTable);
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}


async function detail(day: string, endpoint: string, usd: number, extra: Partial<typeof aiCostRecordsTable.$inferInsert> = {}): Promise<number> {
  const [row] = await db.insert(aiCostRecordsTable).values({
    occurredAt: at(day), day, provider: "fal", endpoint, kind: "member_picture", initiator: "member",
    funding: "unpaid", outcome: "answered", recordedCostUsd: usd.toFixed(6), costBasis: "estimate", ...extra,
  }).returning({ id: aiCostRecordsTable.id });
  return row!.id;
}

const rowById = async (id: number) => (await db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.id, id)))[0]!;

// One outer block, so these hooks stay inside this file under the sharded runner.
describe("the cost ledger's bills, revenue and page", () => {
before(clean);
afterEach(clean);
after(() => __setAlertCaptureForTest(null));

describe("fal's bill for each recorded submission", () => {
  it("keeps none yet, read failed and billed distinct, bills a zero, and picks up a late bill", async () => {
    const ep = `tcl-${randomUUID()}`;
    const billed = await detail(D(1), ep, 0.05, { providerRequestId: "tcl-r-billed" });
    const zero = await detail(D(1), ep, 0.05, { providerRequestId: "tcl-r-zero" });
    const late = await detail(D(1), ep, 0.05, { providerRequestId: "tcl-r-late" });
    const untouched = await detail(D(1), ep, 0.05); // no request id: nothing to match
    const now = at(D(2));

    const events: BillingEvent[] = [{ request_id: "tcl-r-billed", cost_total: 0.04 }, { request_id: "tcl-r-zero", cost_total: 0 }];
    await fillFalRequestBills({ fetchEvents: async () => events, now });
    assert.deepEqual([(await rowById(billed)).billState, Number((await rowById(billed)).billedUsd)], ["billed", 0.04]);
    assert.deepEqual([(await rowById(zero)).billState, Number((await rowById(zero)).billedUsd)], ["billed", 0]);
    assert.equal((await rowById(late)).billState, "none_yet");
    assert.equal((await rowById(untouched)).billState, "not_looked_up");

    await assert.rejects(fillFalRequestBills({ fetchEvents: async () => { throw new Error("HTTP 503"); }, now }), /failed/);
    assert.equal((await rowById(late)).billState, "read_failed", "a failed lookup is not 'no bill'");
    assert.equal((await rowById(billed)).billState, "billed", "a failed lookup never unbills");

    await fillFalRequestBills({ fetchEvents: async () => [{ request_id: "tcl-r-late", cost_total: 0.06 }], now });
    assert.deepEqual([(await rowById(late)).billState, Number((await rowById(late)).billedUsd)], ["billed", 0.06]);
  });

  it("never touches a final day", async () => {
    const ep = `tcl-${randomUUID()}`;
    const id = await detail(D(3), ep, 0.05, { providerRequestId: "tcl-r-final" });
    await db.insert(aiCostDaysTable).values({ day: D(3), finalizedAt: at(D(4)), coverage: "unknown" });
    await fillFalRequestBills({ fetchEvents: async () => [{ request_id: "tcl-r-final", cost_total: 1 }], now: at(D(5)) });
    assert.equal((await rowById(id)).billState, "not_looked_up");
  });

  it("feeds the day's totals once, however often it is recomputed", async () => {
    const ep = `tcl-${randomUUID()}`;
    await detail(D(6), ep, 0.05, { providerRequestId: "tcl-r-t" });
    await fillFalRequestBills({ fetchEvents: async () => [{ request_id: "tcl-r-t", cost_total: 0.07 }], now: at(D(7)) });
    await recomputeOpenDays(at(D(7)));
    await recomputeOpenDays(at(D(7)));
    const [t] = await db.select().from(aiCostDailyTotalsTable).where(eq(aiCostDailyTotalsTable.endpoint, ep));
    assert.deepEqual([Number(t!.billedUsd), Number(t!.unmatchedRecordedUsd)], [0.07, 0]);
  });
});

describe("each provider's daily bill", () => {
  const billsFor = async (provider: "fal" | "openai", scope = "account") =>
    new Map((await db.select().from(providerDailyBillsTable).where(and(eq(providerDailyBillsTable.provider, provider), eq(providerDailyBillsTable.scope, scope), gte(providerDailyBillsTable.day, "2001-01-01"), lt(providerDailyBillsTable.day, "2002-01-01")))).map((r) => [r.day, Number(r.billedUsd)]));

  it("dates fal's bill by the request's day, writes zero for a quiet day, and corrects a day on a later read", async () => {
    const now = at(D(10), "06:00");
    await readFalDailyBills({ now, fetchEvents: async () => [
      { request_id: "a", cost_total: 0.1, timestamp: `${D(8)}T23:59:59Z` },
      { request_id: "b", cost_total: 0.2, timestamp: `${D(9)}T00:00:01Z` },
    ] });
    let bills = await billsFor("fal");
    assert.equal(bills.get(D(8)), 0.1);
    assert.equal(bills.get(D(9)), 0.2);
    assert.equal(bills.get(D(7)), 0, "a day in the window with no bill reads zero, not 'not read'");
    assert.equal(bills.size, trailingDays(now).length);

    await readFalDailyBills({ now, fetchEvents: async () => [
      { request_id: "a", cost_total: 0.1, timestamp: `${D(8)}T23:59:59Z` },
      { request_id: "b", cost_total: 0.2, timestamp: `${D(9)}T00:00:01Z` },
      { request_id: "c", cost_total: 0.3, timestamp: `${D(9)}T08:00:00Z` }, // billed late
    ] });
    bills = await billsFor("fal");
    assert.ok(Math.abs(bills.get(D(9))! - 0.5) < 1e-9, "replaced, not added to");
  });

  it("refuses a fal event it cannot date, and notes the source as failing", async () => {
    await assert.rejects(readFalDailyBills({ now: at(D(10)), fetchEvents: async () => [{ request_id: "a", cost_total: 0.1 }] }), /timestamp/);
    assert.equal(await readSource("fal_account", at(D(10)), () => readFalDailyBills({ now: at(D(10)), fetchEvents: async () => [{ request_id: "a", cost_total: 0.1 }] })), false);
    const [src] = await db.select().from(costSourceReadsTable).where(eq(costSourceReadsTable.source, "fal_account"));
    assert.ok(src?.lastFailureAt && !src.lastSuccessAt);
  });

  it("reads OpenAI's bill for the account and each project, and refuses another currency", async () => {
    const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;
    await readOpenAiDailyBills({ now: at(D(12)), fetchCosts: async () => [
      { start_time: day(D(11)), results: [
        { amount: { value: 0.3, currency: "usd" }, project_id: "proj_live" },
        { amount: { value: 0.2, currency: "usd" }, project_id: "proj_dev" },
      ] },
    ] });
    assert.equal((await billsFor("openai")).get(D(11)), 0.5);
    assert.equal((await billsFor("openai", "project:proj_live")).get(D(11)), 0.3);
    await assert.rejects(readOpenAiDailyBills({ now: at(D(12)), fetchCosts: async () => [
      { start_time: day(D(11)), results: [{ amount: { value: 1, currency: "eur" } }] },
    ] }), /eur/);
    assert.equal((await billsFor("openai")).get(D(11)), 0.5, "a refused read leaves the last good one");
  });

  it("parses the Costs API's pages and refuses a shape it does not know", () => {
    const page = parseOpenAiCostsPage({ data: [{ start_time: 1, results: [] }], has_more: true, next_page: "p2" });
    assert.equal(page.nextPage, "p2");
    assert.throws(() => parseOpenAiCostsPage({ error: { message: "no" } }), /no data array/);
  });

  it("reads nothing for OpenAI without the admin key", async () => {
    const saved = process.env.OPENAI_ADMIN_KEY;
    delete process.env.OPENAI_ADMIN_KEY;
    try {
      assert.equal(await readOpenAiDailyBills({ now: at(D(12)) }), 0);
    } finally {
      if (saved !== undefined) process.env.OPENAI_ADMIN_KEY = saved;
    }
  });

  it("swallows and notes only a provider's failure; our database's failure propagates", async () => {
    const now = at(D(13));
    assert.equal(await readSource("openai_account", now, async () => { throw new ProviderReadError("HTTP 500"); }), false);
    const [src] = await db.select().from(costSourceReadsTable).where(eq(costSourceReadsTable.source, "openai_account"));
    assert.equal(src!.lastError, "HTTP 500");
    await assert.rejects(readSource("openai_account", now, async () => { throw Object.assign(new Error("terminating connection"), { code: "57P01" }); }), /terminating/);
    assert.equal(await readSource("openai_account", new Date(now.getTime() + 1000), async () => undefined), true);
  });
});

describe("a bill unread for two days", () => {
  it("rings once, re-arms on a read, and never rings for a source that is not set up", async () => {
    const rang: string[] = [];
    __setAlertCaptureForTest((_m, c) => rang.push(String((c as { extra?: { source?: string } }).extra?.source)));
    const t0 = at(D(14));
    await noteSourceRead("fal_account", false, "HTTP 503", t0);
    await noteSourceRead("openai_account", false, "HTTP 401", t0);
    const configured = { fal_requests: true, fal_account: true, openai_account: false, stripe: true };
    const later = new Date(t0.getTime() + 49 * 3600_000);
    assert.deepEqual(await alertUnreadSources(new Date(t0.getTime() + 47 * 3600_000), configured), [], "not yet two days");
    assert.deepEqual(await alertUnreadSources(later, configured), ["fal_account"]);
    assert.deepEqual(await alertUnreadSources(later, configured), [], "once");
    await noteSourceRead("fal_account", true, null, later);
    await noteSourceRead("fal_account", false, "HTTP 503", later);
    assert.deepEqual(await alertUnreadSources(new Date(later.getTime() + 49 * 3600_000), configured), ["fal_account"], "a new outage rings again");
    assert.deepEqual(rang, ["fal_account", "fal_account"]);
  });
});

// ── Revenue ──────────────────────────────────────────────────────────

const ts = (day: string, hhmm = "12:00") => Math.floor(at(day, hhmm).getTime() / 1000);

function bt(over: Partial<Stripe.BalanceTransaction> & Pick<Stripe.BalanceTransaction, "reporting_category" | "amount" | "created">): Stripe.BalanceTransaction {
  return { id: `txn_${randomUUID()}`, object: "balance_transaction", currency: "usd", fee: 0, type: "charge", source: null, ...over } as Stripe.BalanceTransaction;
}

function fakeStripe(charges: Record<string, Partial<Stripe.Charge>>, customers: Record<string, { metadata: Record<string, string> }>): StripeApi {
  return {
    charges: { retrieve: async (id: string) => ({ id, object: "charge", metadata: {}, customer: null, ...charges[id] }) },
    customers: { retrieve: async (id: string) => customers[id] ?? { id, deleted: true } },
  } as unknown as StripeApi;
}

describe("revenue and Stripe's fees", () => {
  const ours = { id: "ch_ours", object: "charge", metadata: { app: "overhype" }, customer: null } as unknown as Stripe.Charge;
  const oursByCustomer = { id: "ch_cust", object: "charge", metadata: {}, customer: "cus_ours" } as unknown as Stripe.Charge;
  const theirs = { id: "ch_theirs", object: "charge", metadata: {}, customer: "cus_other" } as unknown as Stripe.Charge;
  const stripe = fakeStripe({ ch_ours: ours, ch_cust: oursByCustomer, ch_theirs: theirs }, { cus_ours: { metadata: { userId: "u1" } }, cus_other: { metadata: {} } });

  it("counts this app's charges, refunds and disputes on their own days, its fees, and the account's fees apart", async () => {
    const rows = await foldTransactions(stripe, [
      bt({ reporting_category: "charge", amount: 999, fee: 59, created: ts(D(1)), source: ours }),
      bt({ reporting_category: "charge", amount: 1999, fee: 88, created: ts(D(1)), source: oursByCustomer }),
      bt({ reporting_category: "charge", amount: 5000, fee: 175, created: ts(D(1)), source: theirs }), // another business
      bt({ reporting_category: "refund", amount: -999, fee: 0, created: ts(D(20)), source: { id: "re_1", object: "refund", charge: "ch_ours" } as unknown as Stripe.Refund }),
      bt({ reporting_category: "dispute", amount: -1999, fee: 1500, created: ts(D(21)), source: { id: "dp_1", object: "dispute", charge: "ch_cust" } as unknown as Stripe.Dispute }),
      bt({ reporting_category: "fee", amount: -200, created: ts(D(1)), type: "stripe_fee" }), // Billing / Radar: the account's
      bt({ reporting_category: "payout", amount: -2000, created: ts(D(1)), type: "payout" }), // moves money; not revenue or cost
    ], true);
    const by = (day: string) => rows.find((r) => r.day === day)!;
    assert.deepEqual([by(D(1)).charges, by(D(1)).grossMinor, by(D(1)).appFeesMinor, by(D(1)).accountFeesMinor], [2, 2998, 147, 200]);
    assert.deepEqual([by(D(20)).refundsMinor, by(D(20)).grossMinor], [999, 0], "a refund lowers its own day, never the charge's");
    assert.deepEqual([by(D(21)).disputesMinor, by(D(21)).appFeesMinor], [1999, 1500]);
  });

  it("folds Stripe's reporting categories, leaving money movements out", () => {
    assert.equal(categoryOf({ reporting_category: "payout", type: "payout" }), null);
    assert.equal(categoryOf({ reporting_category: "dispute_reversal", type: "adjustment" }), "dispute");
  });

  it("fails the read, keeping the stored days, when a customer cannot be looked up (PR #1451 round 1)", async () => {
    const now = at(D(27));
    const ok = { ...stripe, balanceTransactions: { list: () => (async function* () {
      yield bt({ reporting_category: "charge", amount: 999, fee: 59, created: ts(D(26)), source: ours });
    })() } } as unknown as StripeApi;
    assert.equal(await readSource("stripe", now, () => readRevenue({ now, client: async () => ({ liveMode: true, client: ok }) })), true);
    // A later read meets a membership charge whose customer Stripe cannot return.
    const flaky = {
      ...stripe,
      customers: { retrieve: async () => { throw Object.assign(new Error("Request timed out"), { type: "StripeConnectionError" }); } },
      balanceTransactions: { list: () => (async function* () {
        yield bt({ reporting_category: "charge", amount: 999, fee: 59, created: ts(D(26)), source: ours });
        yield bt({ reporting_category: "charge", amount: 1999, fee: 88, created: ts(D(26)), source: oursByCustomer });
      })() },
    } as unknown as StripeApi;
    const later = new Date(now.getTime() + 60_000);
    assert.equal(await readSource("stripe", later, () => readRevenue({ now: later, client: async () => ({ liveMode: true, client: flaky }) })), false);
    const [day] = await db.select().from(revenueDailyTotalsTable).where(and(eq(revenueDailyTotalsTable.day, D(26)), eq(revenueDailyTotalsTable.livemode, true)));
    assert.equal(day!.grossMinor, 999, "the earlier, complete read stands; nothing is replaced with a partial one");
    const [src] = await db.select().from(costSourceReadsTable).where(eq(costSourceReadsTable.source, "stripe"));
    assert.ok(src!.lastFailureAt! > src!.lastSuccessAt!);
  });

  it("stores each day once per mode, replaces the window on a later read, and leaves a failed read's days as they were", async () => {
    const now = at(D(25));
    const client = (txns: Stripe.BalanceTransaction[], liveMode: boolean) => async () => ({
      liveMode,
      client: { ...stripe, balanceTransactions: { list: () => (async function* () { yield* txns; })() } } as unknown as StripeApi,
    });
    const charge = bt({ reporting_category: "charge", amount: 999, fee: 59, created: ts(D(24)), source: ours });
    await readRevenue({ now, client: client([charge], true) });
    await readRevenue({ now, client: client([charge], true) });
    await readRevenue({ now, client: client([bt({ reporting_category: "charge", amount: 100, fee: 1, created: ts(D(24)), source: ours })], false) });
    const live = await db.select().from(revenueDailyTotalsTable).where(and(eq(revenueDailyTotalsTable.day, D(24)), eq(revenueDailyTotalsTable.livemode, true)));
    const test = await db.select().from(revenueDailyTotalsTable).where(and(eq(revenueDailyTotalsTable.day, D(24)), eq(revenueDailyTotalsTable.livemode, false)));
    assert.deepEqual([live.length, live[0]!.grossMinor, test[0]!.grossMinor], [1, 999, 100]);
    assert.equal(await readSource("stripe", now, () => readRevenue({ now, client: client([charge], true) })), true);
    assert.equal(await readSource("stripe", new Date(now.getTime() + 60_000), () => readRevenue({ now, client: async () => { throw new Error("Stripe is down"); } })), false);
    const after = await db.select().from(revenueDailyTotalsTable).where(and(eq(revenueDailyTotalsTable.day, D(24)), eq(revenueDailyTotalsTable.livemode, true)));
    assert.equal(after[0]!.grossMinor, 999);
    const [src] = await db.select().from(costSourceReadsTable).where(eq(costSourceReadsTable.source, "stripe"));
    assert.ok(src!.lastFailureAt! > src!.lastSuccessAt!);
  });
});

// ── The page ─────────────────────────────────────────────────────────

describe("the Costs page's figures", () => {
  it("lists an unlabelled kind and a kind new in the period first, then by share", () => {
    const kinds = orderKinds(
      new Map([["member_picture", 10], ["unlabelled", 0.01], ["gag_writing", 2], ["reading", 0.5]]),
      new Map([["member_picture", 8], ["gag_writing", 1]]),
    );
    assert.deepEqual(kinds.map((k) => [k.kind, k.flag]), [["unlabelled", "unlabelled"], ["reading", "new"], ["member_picture", null], ["gag_writing", null]]);
  });

  it("parses a period and finds the one before it", () => {
    assert.deepEqual(parsePeriod(undefined, undefined, at("2001-03-15")), { from: "2001-03-01", to: "2001-03-15" });
    assert.ok("error" in parsePeriod("2001-03-10", "2001-03-01"));
    assert.ok("error" in parsePeriod("2001-3-1", "2001-03-02"));
    assert.deepEqual(previousPeriod({ from: "2001-03-01", to: "2001-03-31" }), { from: "2001-01-29", to: "2001-02-28" });
  });

  it("uses the bill where read, shows fal's remainder outside the service, and the cost per delivered picture", async () => {
    const ep = `tcl-${randomUUID()}`;
    // Day 1: two member-picture renders, one billed at 0.04 (recorded 0.05), one unmatched; a photo check.
    await detail(D(1), ep, 0.05, { providerRequestId: "tcl-p1", billState: "billed", billedUsd: "0.040000" });
    await detail(D(1), ep, 0.05);
    await detail(D(1), ep, 0.01, { kind: "photo_check" });
    // Day 2: nothing billed yet for fal; OpenAI recorded only.
    await detail(D(2), `tcl-${randomUUID()}`, 0.02, { provider: "openai", kind: "gag_writing", funding: "unpaid" });
    await recomputeOpenDays(at(D(2)));
    await db.update(aiCostDaysTable).set({ picturesDelivered: 2 }).where(eq(aiCostDaysTable.day, D(1)));
    // fal's whole account billed 0.50 on day 1: development shares the account.
    await db.insert(providerDailyBillsTable).values({ provider: "fal", day: D(1), scope: "account", billedUsd: "0.500000" });

    const report = await buildCostsReport({ from: D(1), to: D(2) }, at(D(2), "18:00"));
    const fal = report.ai.providers.find((p) => p.provider === "fal")!;
    assert.ok(Math.abs(fal.recordedUsd - 0.11) < 1e-9, `recorded ${fal.recordedUsd}`);
    assert.deepEqual([fal.matchedRecordedUsd, fal.matchedBilledUsd].map((n) => Math.round(n! * 1e6) / 1e6), [0.05, 0.04]);
    assert.equal(fal.accountBilledUsd, 0.5);
    assert.ok(Math.abs(fal.outsideServiceUsd! - 0.46) < 1e-9, "the account's bill less the part matched to this service");
    assert.equal(fal.billedDays, 1);
    assert.ok(Math.abs(fal.topLineUsd - 0.5) < 1e-9, "day 1 at the bill; day 2 had no fal spend");
    const openai = report.ai.providers.find((p) => p.provider === "openai")!;
    assert.deepEqual([openai.accountBilledUsd, Math.round(openai.topLineUsd * 1e6) / 1e6], [null, 0.02], "no bill read: the recorded figure");
    assert.equal(report.unit.picturesDelivered, 2);
    assert.ok(Math.abs(report.unit.costPerPictureUsd! - 0.055) < 1e-9, "(0.05 + 0.05 + 0.01) / 2");
    assert.equal(report.ai.kinds[0]!.flag, "new");
  });

  // Issue #1462: the page could not load once any source had been read. A raw
  // query hands a timestamptz back as text, not a Date (drizzle's node-postgres
  // driver keeps it raw), so the report must not trust the row's declared type.
  it("builds with sources already read, giving each time as ISO and telling read from failing (Issue #1462)", async () => {
    const saved = { fal: process.env.FAL_BILLING_API_KEY, openai: process.env.OPENAI_ADMIN_KEY };
    process.env.FAL_BILLING_API_KEY = "tcl-test-fal-key";
    process.env.OPENAI_ADMIN_KEY = "tcl-test-openai-key";
    try {
      const t1 = new Date("2001-03-02T17:49:42.450Z");
      const t2 = new Date("2001-03-02T17:49:42.500Z");
      await noteSourceRead("fal_account", true, null, t1);
      // Read, then refused later: failing, with its reason.
      await noteSourceRead("fal_requests", true, null, t1);
      await noteSourceRead("fal_requests", false, "HTTP 503", t2);
      // Refused, then read later: read, and the old reason is not shown.
      await noteSourceRead("openai_account", false, "HTTP 401", t1);
      await noteSourceRead("openai_account", true, null, t2);

      const report = await buildCostsReport({ from: D(1), to: D(2) }, at(D(2), "18:00"));
      const by = new Map(report.sources.map((s) => [s.source, s]));
      assert.deepEqual(by.get("fal_account"), { source: "fal_account", state: "read", lastSuccessAt: t1.toISOString(), lastFailureAt: null, lastError: null });
      assert.deepEqual(by.get("fal_requests"), { source: "fal_requests", state: "failing", lastSuccessAt: t1.toISOString(), lastFailureAt: t2.toISOString(), lastError: "HTTP 503" });
      assert.deepEqual(by.get("openai_account"), { source: "openai_account", state: "read", lastSuccessAt: t2.toISOString(), lastFailureAt: t1.toISOString(), lastError: null });
    } finally {
      for (const [k, v] of [["FAL_BILLING_API_KEY", saved.fal], ["OPENAI_ADMIN_KEY", saved.openai]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("the Costs page's API", () => {
  async function sid(isAdmin: boolean): Promise<string> {
    const id = `${USER_PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values({ id, email: `${id}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), isAdmin, dateOfBirth: "1990-01-01" });
    await acceptCurrentLegal(id);
    return createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  }

  it("answers an admin, refuses a member, and refuses a malformed period", async () => {
    const app = createApp();
    const admin = await sid(true);
    const member = await sid(false);
    const ok = await request(app).get(`/api/admin/costs?from=${D(1)}&to=${D(2)}`).set("authorization", `Bearer ${admin}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.period.from, D(1));
    assert.ok(Array.isArray(ok.body.sources) && ok.body.sources.length === 4);
    const refused = await request(app).get("/api/admin/costs").set("authorization", `Bearer ${member}`);
    assert.equal(refused.status, 403);
    const bad = await request(app).get("/api/admin/costs?from=yesterday").set("authorization", `Bearer ${admin}`);
    assert.equal(bad.status, 400);
  });

  it("answers once a source has been read (Issue #1462)", async () => {
    const readAt = new Date("2001-03-02T17:49:42.000Z");
    await noteSourceRead("stripe", true, null, readAt);
    const res = await request(createApp()).get(`/api/admin/costs?from=${D(1)}&to=${D(2)}`).set("authorization", `Bearer ${await sid(true)}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const stripe = (res.body.sources as Array<{ source: string; lastSuccessAt: string | null }>).find((s) => s.source === "stripe");
    assert.equal(stripe?.lastSuccessAt, readAt.toISOString());
  });

  it("limits reading the bills on demand", async () => {
    __setCostsLimiterForTest(async () => ({ allowed: false, count: 3, limit: 2, resetAt: 0, nearLimit: false }));
    try {
      const res = await request(createApp()).post("/api/admin/costs/read-now").set("authorization", `Bearer ${await sid(true)}`);
      assert.equal(res.status, 429);
    } finally {
      __setCostsLimiterForTest(null);
    }
  });
});
});
