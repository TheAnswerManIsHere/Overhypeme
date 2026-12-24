/**
 * Launch Phase 10, increment 4a (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * section E; Testing Plan, "The automatic run (E)" and "Check (E)"): the
 * automatic check against Stripe, proven on the fake Stripe account with the
 * webhook's real route building our records, and no credential.
 *
 * Each scenario builds our records by delivering the fake's events to the
 * real webhook route, withholds the events a divergence needs, and runs the
 * check as the schedule does. Proven here:
 *
 *  - a matching state is not reported; a withheld cancellation, a withheld
 *    purchase (subscription and its credits), a withheld pack purchase, a
 *    withheld refund, two billable subscriptions and a subscription with no
 *    owner each are, as one object and one sentence;
 *  - a paid subscriber whose account was deleted produces no finding;
 *  - the check writes nothing to entitlements, credits or processed-event claims;
 *  - pushes are exactly one, none, one, none, one across a first run with an
 *    item, a second with the same, a third that finds another, recovery and a
 *    recurrence, and the health component is unhealthy from the first to the
 *    recovery and again at the recurrence;
 *  - an incomplete read resolves nothing and moves no coverage; a pack whose
 *    checkout is older than any later window stays listed until it is put
 *    right, and is then resolved by reading it by its id;
 *  - the admin routes: the panel's read names the mode and lists the items,
 *    Check now queues one run however often it is pressed, and a non-admin is
 *    refused.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import {
  asyncJobsTable,
  creditLedgerTable,
  creditPurchasesTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  stripeProcessedEventsTable,
  stripeWebhookAuditTable,
  activityFeedTable,
  adminActionsTable,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import { FAKE_MEMBER_PRODUCT_ID, FAKE_PACK_CREDITS, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __setOperationalHealthDepsForTest, evaluateOperationalHealth } from "../lib/operationalHealth.js";
import { __setStripeCheckDepsForTest, runStripeCheck, scheduledStripeCheck, STRIPE_CHECK_QUEUE } from "../lib/stripeCheck/run.js";
import { JobInvocation, JobOwnershipLostError, runAsInvocation } from "../lib/jobFence.js";
import { getVerifiedStripeClient } from "../lib/stripeClient.js";
import { __setStripeCheckAccountForTest } from "../lib/stripeCheck/state.js";
import { readStripeCheckView } from "../lib/stripeCheck/panel.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { fillFakeCatalogueMirror } from "./helpers/fakeCatalogueMirror.js";

const RUN = randomUUID().slice(0, 6);
const DAY = 86_400;
const userIds: string[] = [];
const accountIds: string[] = [];

describe("Phase 10: the automatic check against Stripe, on the fake account", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;
  const accounts: FakeStripeAccount[] = [];
  let alerts: Array<{ title: string; extra: Record<string, unknown> }> = [];

  before(async () => {
    const { runMigrations } = await import("stripe-replit-sync");
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    app = createApp();
  });

  beforeEach(async () => {
    restoreEnv = clearStripeEnv();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    restores.push(__setStrictModeReaderForTests(async () => false));
    restores.push(__setStripeDriverForTests(fakeStripeDriver));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    // Each scenario's coverage and items are its own: a declared account id of its own.
    const acct = `acct_check_${RUN}_${accountIds.length}`;
    accountIds.push(acct);
    __setStripeCheckAccountForTest(() => acct);
    // The comparison's own proof: every finding is recorded, none repaired (increment 4b's repairs are proven in phase10.stripeRepair.test.ts).
    __setStripeCheckDepsForTest({ repairs: false });
    await fillFakeCatalogueMirror();
    alerts = [];
    __setAlertCaptureForTest((message, context) => {
      alerts.push({ title: message, extra: ((context as { extra?: Record<string, unknown> })?.extra ?? {}) });
      return undefined;
    });
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    __setStripeCheckAccountForTest(null);
    __setStripeCheckDepsForTest(null);
    __setAlertCaptureForTest(null);
    __setOperationalHealthDepsForTest(null);
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    // Leave nothing for the next scenario's whole-mode read.
    await cleanUpRecords();
  });

  after(async () => {
    const eventIds = accounts.flatMap((a) => a.events.map((e) => e.id));
    if (eventIds.length) {
      await db.delete(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, eventIds));
      await db.delete(stripeWebhookAuditTable).where(inArray(stripeWebhookAuditTable.eventId, eventIds));
    }
    if (accountIds.length) {
      await db.delete(stripeCheckItemsTable).where(inArray(stripeCheckItemsTable.accountId, accountIds));
      await db.delete(stripeCheckCoverageTable).where(inArray(stripeCheckCoverageTable.accountId, accountIds));
    }
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
    await db.delete(adminActionsTable).where(eq(adminActionsTable.action, "stripe_check_run"));
    if (userIds.length) {
      await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, userIds));
      await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
    const tables = await db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'stripe' AND column_name = 'id' AND table_name NOT LIKE '\\_%'`);
    for (const { table_name } of tables.rows) {
      try {
        await db.execute(sql.raw(`DELETE FROM stripe."${table_name}" WHERE id LIKE '%\\_fk${RUN}%'`));
      } catch { /* a generated or view column */ }
    }
    await db.execute(sql`DELETE FROM membership_leases WHERE scope LIKE ${`%_fk${RUN}%`}`);
  });

  /** Every member this scenario made goes with it, and their records by cascade, so the next scenario's whole-mode read is its own. */
  let scenarioUsers: string[] = [];
  async function cleanUpRecords(): Promise<void> {
    if (!scenarioUsers.length) return;
    await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, scenarioUsers));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, scenarioUsers));
    await db.delete(usersTable).where(inArray(usersTable.id, scenarioUsers));
    scenarioUsers = [];
  }

  /** A fake account whose objects were made two days ago: no change is still being delivered. */
  function useAccount(daysAgo = 2): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: Math.floor(Date.now() / 1000) - daysAgo * DAY });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }

  async function member(opts: { admin?: boolean } = {}): Promise<{ userId: string; customer: string }> {
    const userId = `tp10k-${RUN}-${userIds.length}`;
    userIds.push(userId);
    scenarioUsers.push(userId);
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({
      id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: customer, isAdmin: opts.admin ?? false,
      emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
    });
    await acceptCurrentLegal(userId);
    return { userId, customer };
  }

  async function deliver(...events: Stripe.Event[]): Promise<void> {
    for (const event of events) {
      const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
      const res = await request(app).post("/api/stripe/webhook")
        .set("Content-Type", "application/json").set("Stripe-Signature", d.signature).send(d.payload);
      assert.equal(res.status, 200, `delivery of ${event.type}: ${res.status} ${JSON.stringify(res.body)}`);
    }
  }

  const check = () => runStripeCheck({ kind: "schedule" });

  async function openItems(): Promise<Array<{ objectId: string; kind: string; userId: string | null; sentence: string; explained: boolean; episode: number }>> {
    return db.select({
      objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind, userId: stripeCheckItemsTable.userId,
      sentence: stripeCheckItemsTable.sentence, explained: stripeCheckItemsTable.explained, episode: stripeCheckItemsTable.episode,
    }).from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, accountIds[accountIds.length - 1]!), eq(stripeCheckItemsTable.status, "open")));
  }

  const checkAlerts = () => alerts.filter((a) => a.extra["newItems"] !== undefined);

  it("a matching state is not reported, the run is complete and coverage moves", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    const pack = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...pack.events);

    const summary = await check();
    assert.equal(summary.complete, true, `incomplete: ${summary.incomplete.join("; ")}`);
    assert.deepEqual(await openItems(), []);
    assert.ok(summary.examined >= 3, "the subscription, its invoice and the pack were read");
    assert.equal(checkAlerts().length, 0, "nothing found, nothing pushed");
    const [cov] = await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));
    assert.ok(cov?.discoveredThrough, "a complete run moves the discovery mark");
    assert.equal(cov?.lastRunComplete, true);
  });

  it("a withheld cancellation is found as access kept, explained by the missed event, and writes nothing", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    account.advance(60);
    account.cancel(bought.subscription.id); // its events are withheld

    const snapshot = async () => ({
      sources: await db.select().from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.userId, m.userId)),
      ledger: await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId)),
      purchases: await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.userId, m.userId)),
      claims: await db.select().from(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, account.events.map((e) => e.id))),
    });
    const before = JSON.stringify(await snapshot());
    const summary = await check();
    assert.equal(JSON.stringify(await snapshot()), before, "the check writes nothing to entitlements, credits or claims");

    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const items = await openItems();
    assert.equal(items.length, 1, JSON.stringify(items));
    assert.equal(items[0]!.kind, "access_kept");
    assert.equal(items[0]!.objectId, bought.subscription.id);
    assert.equal(items[0]!.userId, m.userId);
    assert.match(items[0]!.sentence, /no longer gives access/);
    assert.equal(items[0]!.explained, true, "the withheld cancellation is in Stripe's list of missed events");
    assert.equal(checkAlerts().length, 1);
  });

  it("a withheld purchase is found: the subscription with no record, and its invoice's credits", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId); // every event withheld
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const kinds = (await openItems()).map((i) => `${i.kind}:${i.objectId}`).sort();
    assert.deepEqual(kinds, [`credits_missing:${bought.invoice.id}`, `payment_unrecorded:${bought.subscription.id}`].sort());
  });

  it("records naming objects this Stripe account does not have are findings, and the run stays complete", async () => {
    // The dev app's first run: a subscription left from an earlier sandbox
    // account made every run incomplete, so nothing could ever resolve.
    useAccount();
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    const life = account.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const pack = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...pack.events);
    const invoicePayment = account.paymentIntentOfInvoice(sub.invoice.id);
    useAccount(); // a new Stripe account: none of those objects is in it
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const items = await openItems();
    const byObject = new Map(items.map((i) => [i.objectId, i]));
    for (const id of [sub.subscription.id, life.paymentIntent.id, pack.paymentIntent.id, invoicePayment]) {
      assert.equal(byObject.get(id)?.kind, "unverifiable", `${id}: ${JSON.stringify(items)}`);
      assert.match(byObject.get(id)!.sentence, /this Stripe account does not have/);
    }
    assert.match(byObject.get(sub.subscription.id)!.sentence, /still gives this member access/);
    assert.equal(items.length, 4, JSON.stringify(items));
    // Issue #1622: the panel never links an object Stripe does not have (its page is "not found"),
    // nor the member's customer from the earlier account: it searches this account for the member.
    const panel = await readStripeCheckView();
    for (const id of [sub.subscription.id, life.paymentIntent.id]) {
      const row = panel.items.find((i) => i.objectId === id);
      assert.deepEqual(row?.links.map((l) => l.href), [`https://dashboard.stripe.com/test/search?query=${encodeURIComponent(`${m.userId}@test.local`)}`], JSON.stringify(row));
    }
    // Found again the next day, the same items stay open, and nothing else is reported.
    const again = await check();
    assert.equal(again.complete, true, again.incomplete.join("; "));
    assert.equal(again.newItems, 0);
    assert.equal((await openItems()).length, 4);
  });

  it("a missing lifetime payment whose chargeback was lost says it gives no access, by the membership policy", async () => {
    useAccount();
    const m = await member();
    const life = account.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const opened = account.openDispute(life.paymentIntent.id);
    await deliver(...opened.events);
    await deliver(...account.closeDispute(opened.dispute.id, "lost"));
    useAccount(); // a new Stripe account without that payment
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const items = await openItems();
    const item = items.find((i) => i.objectId === life.paymentIntent.id);
    assert.equal(item?.kind, "unverifiable", JSON.stringify(items));
    // Its lifecycle is still "active": only the policy knows the lost chargeback took the access.
    assert.match(item!.sentence, /gives no access from it/);
  });

  it("a lifetime payment Stripe fails to return leaves the run incomplete, even when its other reads succeed", async () => {
    useAccount();
    const m = await member();
    const life = account.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    account.failNextReads("payment_intent", 1); // a 500, not "no such object"
    const summary = await check();
    assert.equal(summary.complete, false);
    assert.ok(summary.incomplete.some((r) => r.includes(life.paymentIntent.id)), summary.incomplete.join("; "));
    const items = await openItems();
    assert.deepEqual(items.map((i) => [i.objectId, i.kind]), [[life.paymentIntent.id, "unreadable"]]);
  });

  it("a withheld pack purchase and a withheld pack refund are each found", async () => {
    useAccount();
    const m = await member();
    const unrecorded = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    const recorded = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...recorded.events);
    account.refund(recorded.paymentIntent.id); // withheld
    await check();
    const items = await openItems();
    const byObject = new Map(items.map((i) => [i.objectId, i]));
    assert.equal(byObject.get(unrecorded.session.id)?.kind, "payment_unrecorded", JSON.stringify(items));
    assert.match(byObject.get(unrecorded.session.id)!.sentence, new RegExp(`${FAKE_PACK_CREDITS} Hy`));
    assert.equal(byObject.get(recorded.paymentIntent.id)?.kind, "credits_not_taken_back", JSON.stringify(items));
    assert.equal(items.length, 2);
  });

  it("a withheld dispute on a membership payment is found, and the lifetime purchase it is on is read too", async () => {
    useAccount();
    const m = await member();
    const life = account.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    const onLifetime = account.openDispute(life.paymentIntent.id); // withheld
    const onInvoice = account.openDispute(account.paymentIntentOfInvoice(sub.invoice.id)); // withheld
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const items = await openItems();
    const disputes = items.filter((i) => i.kind === "dispute_unrecorded").map((i) => i.objectId).sort();
    assert.deepEqual(disputes, [onLifetime.dispute.id, onInvoice.dispute.id].sort(), JSON.stringify(items));
  });

  it("a stale grace episode a refresh would replace is found as access missing, judged by the membership policy itself", async () => {
    useAccount(40);
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    const failed = account.renew(bought.subscription.id, { paid: false }); // ten days ago
    await deliver(...failed.events);
    assert.deepEqual(await openItems(), [], "a past-due member inside the grace window that Stripe agrees with is not a finding");
    await check();
    assert.deepEqual(await openItems(), []);
    // A missed recovery and a new delinquency leave an older, expired episode stored: no access here.
    const longAgo = new Date(Date.now() - 30 * DAY * 1000);
    await db.update(membershipEntitlementsTable)
      .set({ graceStartedAt: longAgo, graceExpiresAt: new Date(longAgo.getTime() + 14 * DAY * 1000) })
      .where(eq(membershipEntitlementsTable.providerRef, bought.subscription.id));
    await check();
    const items = await openItems();
    assert.equal(items.length, 1, JSON.stringify(items));
    assert.equal(items[0]!.kind, "access_missing", "a refresh would start the newer episode's own fourteen days");
    assert.match(items[0]!.sentence, /grace period ends .* here, and a refresh from Stripe would end it/);
  });

  it("a pack dispute closed in Stripe with the event missed is found apart from the credits, which are right", async () => {
    useAccount();
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...p.events);
    const opened = account.openDispute(p.paymentIntent.id);
    await deliver(...opened.events);
    account.closeDispute(opened.dispute.id, "lost"); // withheld: the same credits stay taken back
    await check();
    const items = await openItems();
    assert.deepEqual(items.map((i) => `${i.kind}:${i.objectId}`), [`dispute_differs:${p.paymentIntent.id}`], JSON.stringify(items));
    assert.match(items[0]!.sentence, /holds the account's deletion/);
  });

  it("a purchase's stored refund amount out of date is found even when its credits are right", async () => {
    useAccount();
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...p.events);
    const half = account.refund(p.paymentIntent.id, 200);
    await deliver(...half.events);
    await check();
    assert.deepEqual(await openItems(), [], "matching amounts are not a finding");
    await db.update(creditPurchasesTable).set({ refundedCents: 0 }).where(eq(creditPurchasesTable.providerRef, p.paymentIntent.id));
    await check();
    const items = await openItems();
    assert.deepEqual(items.map((i) => `${i.kind}:${i.objectId}`), [`record_differs:${p.paymentIntent.id}`], JSON.stringify(items));
  });

  it("a finding withheld because a related change is still being delivered keeps its item open", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId); // withheld: the subscription and its invoice's credits
    await check();
    assert.equal((await openItems()).length, 2);
    // A minute ago, a change to the subscription that is still on its way.
    account.advance(Math.floor(Date.now() / 1000) - 60 - account.now);
    account.cancel(bought.subscription.id, { atPeriodEnd: true });
    alerts = [];
    const summary = await check();
    assert.equal(summary.resolved, 0, "nothing withheld this run is resolved by it");
    const open = (await openItems()).map((i) => `${i.kind}:${i.objectId}`).sort();
    assert.deepEqual(open, [`credits_missing:${bought.invoice.id}`, `payment_unrecorded:${bought.subscription.id}`].sort());
    assert.equal(checkAlerts().length, 0, "and nothing is announced again");
  });

  it("a run that loses its job writes nothing more: no item, no coverage, no History", async () => {
    useAccount();
    const m = await member();
    account.subscribe(m.customer, m.userId); // withheld: would be two findings
    const token = randomUUID();
    const [job] = await db.insert(asyncJobsTable).values({
      queue: STRIPE_CHECK_QUEUE, payload: { actor: "schedule" }, status: "processing", maxAttempts: 1,
      leaseToken: token, leaseExpiresAt: new Date(Date.now() + 5 * 60_000),
    }).returning({ id: asyncJobsTable.id });
    const invocation = new JobInvocation(job!.id, STRIPE_CHECK_QUEUE, token);
    // Stripe answers; then the job is lost (its time limit passed) before the run records anything.
    __setStripeCheckDepsForTest({ repairs: false, client: async () => { const c = await getVerifiedStripeClient(); invocation.stop("time limit"); return c; } });
    try {
      await assert.rejects(runAsInvocation(invocation, () => runStripeCheck({ kind: "schedule" }, job!.id)), JobOwnershipLostError);
    } finally {
      __setStripeCheckDepsForTest({ repairs: false });
      await db.delete(asyncJobsTable).where(eq(asyncJobsTable.id, job!.id));
    }
    assert.deepEqual(await openItems(), [], "no finding recorded");
    const [cov] = await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));
    assert.equal(cov?.lastRunAt ?? null, null, "no run recorded on the coverage row");
    const history = await db.select().from(adminActionsTable)
      .where(and(eq(adminActionsTable.action, "stripe_check_run"), sql`${adminActionsTable.detail}->>'jobId' = ${String(job!.id)}`));
    assert.equal(history.length, 0, "no History row");
  });

  it("a payment whose disputes could not be read once resolves when they are read, even with no credits behind it", async () => {
    useAccount();
    // A membership that grants no credits: no credit purchase is ever recorded for its payment.
    const product = account.products.get(FAKE_MEMBER_PRODUCT_ID)!;
    product.metadata = Object.fromEntries(Object.entries(product.metadata).filter(([k]) => !k.startsWith("overhype_credits")));
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    const pi = account.paymentIntentOfInvoice(bought.invoice.id);
    account.failNextReads("dispute_list", 1);
    // Stripping the Hy makes the catalogue differ from the launch offers, which the
    // check rightly reports as catalogue items; this test's subject is the payment's.
    const paymentItems = async () => (await openItems()).filter((i) => i.kind !== "catalogue_differs");
    const first = await check();
    assert.equal(first.complete, false);
    assert.deepEqual((await paymentItems()).map((i) => `${i.kind}:${i.objectId}`), [`unreadable:${pi}`]);
    const second = await check();
    assert.equal(second.complete, true, second.incomplete.join("; "));
    assert.deepEqual(await paymentItems(), [], "read in full, the payment's item resolves");
  });

  it("the daily step, skipping a run that happened inside the day, asks to be woken when the next is due", async () => {
    useAccount();
    const acct = accountIds.at(-1)!;
    const now = new Date();
    await db.insert(stripeCheckCoverageTable).values({ accountId: acct, livemode: false, lastRunAt: new Date(now.getTime() - 20 * 3_600_000) });
    const skipped = await scheduledStripeCheck(now);
    assert.ok(skipped.followUpMs !== undefined && Math.abs(skipped.followUpMs - 3 * 3_600_000) < 1000, `wakes when due, about 3 hours on: ${JSON.stringify(skipped)}`);
    assert.equal((await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE))).length, 0, "nothing queued on a skip");
    await db.update(stripeCheckCoverageTable).set({ lastRunAt: new Date(now.getTime() - 24 * 3_600_000) }).where(eq(stripeCheckCoverageTable.accountId, acct));
    assert.deepEqual(await scheduledStripeCheck(now), { followUpMs: 60 * 60_000 }, "due: it queues, and looks again within the hour (an incomplete run is retried then; PR #1589 round 4)");
    assert.equal((await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE))).length, 1);
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
  });

  it("two billable subscriptions are reported, and a subscriber of a deleted account is passed over", async () => {
    useAccount();
    const m = await member();
    const first = account.subscribe(m.customer, m.userId);
    await deliver(...first.events);
    account.advance(60);
    const second = account.subscribe(m.customer, m.userId);
    await deliver(...second.events);
    // An account that paid, and has since been deleted: its objects carry its id; no account has it.
    const ghost = `tp10k-${RUN}-deleted`;
    const ghostCustomer = account.createCustomer(ghost).id;
    account.subscribe(ghostCustomer, ghost);
    account.buyOnce(ghostCustomer, ghost, "pack");

    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const items = await openItems();
    assert.deepEqual(items.map((i) => i.kind), ["two_billable_subscriptions"], JSON.stringify(items));
    assert.equal(items[0]!.objectId, second.subscription.id, "the newer of the two");
    assert.ok(summary.passedOverDeleted >= 2, "the deleted account's subscription and pack are counted, not reported");
  });

  it("pushes one, none, one, none, one across first, same, another, recovery and recurrence; health follows", async () => {
    useAccount();
    const m = await member();
    const a = account.subscribe(m.customer, m.userId);
    await deliver(...a.events);
    account.advance(60);
    const cancelA = account.cancel(a.subscription.id); // withheld for now

    const healthy = async () => {
      __setOperationalHealthDepsForTest({ lanes: async () => [], tasks: async () => [], jobs: async () => ({ unclaimedQueues: [], held: [] }), payments: async () => ({ status: "ok", expected: 0, unprocessed: 0, oldestUnprocessedAt: null, missing: [] }) });
      return (await evaluateOperationalHealth()).healthy;
    };

    await check();
    assert.equal(checkAlerts().length, 1, "first run with an item: one push");
    assert.equal(await healthy(), false);
    await check();
    assert.equal(checkAlerts().length, 1, "the same item again: none");
    assert.equal(await healthy(), false);

    // An hour ago, as a purchase found by the next daily run would be: inside its window.
    account.advance(Math.floor(Date.now() / 1000) - 3600 - account.now);
    const p = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    await check();
    assert.equal(checkAlerts().length, 2, "another item found: one more");

    await deliver(...cancelA, ...p.events);
    const summary = await check();
    assert.equal(summary.resolved, 2, JSON.stringify(summary));
    assert.equal(checkAlerts().length, 2, "recovery: none");
    assert.equal(await healthy(), true, "nothing open: healthy again");

    // The pack is refunded with the refund withheld: credits not taken back, a new item.
    account.refund(p.paymentIntent.id);
    await check();
    assert.equal(checkAlerts().length, 3, "a new kind of mismatch: one push");
    assert.equal(await healthy(), false);
  });

  it("a resolved item found again is a new episode and is pushed again", async () => {
    useAccount();
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...p.events);
    const half = account.refund(p.paymentIntent.id, 200); // withheld
    await check();
    assert.equal(checkAlerts().length, 1);
    await deliver(...half.events);
    await check();
    assert.deepEqual(await openItems(), []);
    // A second refund of the same pack, its event withheld: the same mismatch on the same payment recurs.
    account.refund(p.paymentIntent.id, 100);
    await check();
    const items = await openItems();
    assert.equal(items.length, 1);
    assert.equal(items[0]!.episode, 2, "the same row, a second episode");
    assert.equal(checkAlerts().length, 2, "a recurrence is announced again");
  });

  it("an incomplete read resolves nothing, moves no coverage, and alerts once on the change", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    account.advance(60);
    const cancel = account.cancel(bought.subscription.id);
    await check();
    assert.equal((await openItems()).length, 1);
    const [before] = await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));

    await deliver(...cancel); // now put right — but the next read is truncated
    account.failNextReads("subscription_list", 1);
    alerts = [];
    const summary = await check();
    assert.equal(summary.complete, false);
    assert.equal(summary.resolved, 0);
    assert.equal((await openItems()).length, 1, "an incomplete run resolves nothing");
    const [after] = await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));
    assert.equal(after!.discoveredThrough?.getTime(), before!.discoveredThrough?.getTime(), "and moves no coverage");
    assert.equal(alerts.length, 1, "the change to incomplete is pushed once");

    account.failNextReads("subscription_list", 1);
    alerts = [];
    await check();
    assert.equal(alerts.length, 0, "staying incomplete pushes nothing more (the health check carries it)");

    const done = { summary: await check() };
    assert.equal(done.summary.complete, true);
    assert.deepEqual(await openItems(), [], "the next complete run resolves it");
  });

  it("an unrecorded pack stays listed after its checkout leaves the window, until it is recorded", async () => {
    useAccount();
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    await check();
    assert.equal((await openItems())[0]?.objectId, p.session.id);
    // Push the coverage mark far past the checkout: later windows no longer reach it.
    await db.update(stripeCheckCoverageTable).set({ discoveredThrough: new Date(Date.now() + 30 * DAY * 1000) })
      .where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));
    await check();
    assert.equal((await openItems())[0]?.objectId, p.session.id, "still listed: an item never leaves by getting old");
    await deliver(...p.events);
    await check();
    assert.deepEqual(await openItems(), [], "read again by its id, and resolved");
  });

  it("the admin routes: the panel's read, Check now queued once, and a non-admin refused", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const adminSid = await createSession({ user: { id: admin.userId } as unknown as SessionData["user"], access_token: "t" }, admin.userId);
    const plain = await member();
    await joinBySeedInvite(plain.userId); // Invited, so the refusal below is the admin check's and not the invite gate's.
    const plainSid = await createSession({ user: { id: plain.userId } as unknown as SessionData["user"], access_token: "t" }, plain.userId);
    account.subscribe(plain.customer, plain.userId); // withheld: one item
    await check();

    const view = await request(app).get("/api/admin/stripe/check").set("authorization", `Bearer ${adminSid}`);
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.equal(view.body.mode, "test");
    assert.equal(view.body.lastRun.complete, true);
    assert.ok(view.body.items.length >= 1);
    const item = view.body.items.find((i: { kind: string }) => i.kind === "payment_unrecorded");
    assert.ok(item?.todo && item?.why && item?.member?.label, JSON.stringify(view.body.items));

    const refused = await request(app).get("/api/admin/stripe/check").set("authorization", `Bearer ${plainSid}`);
    assert.equal(refused.status, 403);
    const refusedRun = await request(app).post("/api/admin/stripe/check/run").set("authorization", `Bearer ${plainSid}`);
    assert.equal(refusedRun.status, 403);

    // A run just finished: Check now waits a few minutes.
    const tooSoon = await request(app).post("/api/admin/stripe/check/run").set("authorization", `Bearer ${adminSid}`);
    assert.equal(tooSoon.status, 429, JSON.stringify(tooSoon.body));
    await db.update(stripeCheckCoverageTable)
      .set({ lastRunSummary: sql`jsonb_set(last_run_summary, '{finishedAt}', to_jsonb(${new Date(Date.now() - 60 * 60_000).toISOString()}::text))` })
      .where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!));
    const first = await request(app).post("/api/admin/stripe/check/run").set("authorization", `Bearer ${adminSid}`);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    const second = await request(app).post("/api/admin/stripe/check/run").set("authorization", `Bearer ${adminSid}`);
    assert.equal(second.body.alreadyRunning, true);
    assert.equal(second.body.jobId, first.body.jobId, "the same run, not a second");
    const queued = await db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE), like(asyncJobsTable.dedupeKey, "stripe-check")));
    assert.equal(queued.filter((j) => j.status === "pending").length, 1);
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
  });
});
