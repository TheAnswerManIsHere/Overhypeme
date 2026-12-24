/**
 * Launch Phase 10, increment 4b (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * section E, *Repair*, *The check runs itself* steps 2 and 3, *The brake*;
 * Testing Plan, "The automatic run (E)" and "Check (E)"): automatic repair from
 * Stripe, replay, the brake on removals, and Repair from Stripe on the panel,
 * proven on the fake Stripe account with the webhook's real route building our
 * records, and no credential.
 *
 * Proven here:
 *
 *  - a scheduled run with seeded divergences repairs every repairable one, each
 *    in admin History under the automatic actor, leaves nothing open, and a
 *    second run changes nothing (a repair is idempotent);
 *  - the late events, delivered after the repairs, duplicate no grant, history
 *    row or claim;
 *  - a never-recorded lifetime purchase already refunded gains no access, and
 *    its member is told nothing; a never-recorded pack already refunded leaves
 *    no credits;
 *  - one failing repair does not stop the others, and its missed event is not
 *    replayed;
 *  - above the brake no access is removed and every removal is listed as held,
 *    with one push, while restorations in the same run still apply; the
 *    admin's Repair from Stripe then applies a held removal;
 *  - on the combined health address, a withheld cancellation the run repairs
 *    and replays leaves it healthy with nobody acting; a held one leaves it
 *    unhealthy and its event unreplayed;
 *  - an incomplete read repairs nothing, and the next run is due within the hour;
 *  - the repair route refuses a non-admin, an item that is not open, and an
 *    item no repair from Stripe applies to.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import {
  adminActionsTable,
  adminConfigTable,
  activityFeedTable,
  asyncJobsTable,
  creditLedgerTable,
  creditPurchasesTable,
  entitlementSourceDisputesTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  stripeProcessedEventsTable,
  stripeWebhookAuditTable,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import { FAKE_PACK_CREDITS, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __setOperationalHealthDepsForTest, evaluateOperationalHealth } from "../lib/operationalHealth.js";
import { __setStripeCheckDepsForTest, runStripeCheck, scheduledStripeCheck, STRIPE_CHECK_BRAKE_KEY, STRIPE_CHECK_QUEUE } from "../lib/stripeCheck/run.js";
import { __setDisputeNoticeForTest, repairFromStripe } from "../lib/stripeCheck/repair.js";
import { eventObjectIds } from "../lib/stripeEventObjects.js";
import { __setStripeCheckAccountForTest } from "../lib/stripeCheck/state.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { fillFakeCatalogueMirror } from "./helpers/fakeCatalogueMirror.js";

const RUN = randomUUID().slice(0, 6);
const DAY = 86_400;
const userIds: string[] = [];
const accountIds: string[] = [];

describe("Phase 10: repair from Stripe, replay and the brake, on the fake account", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;
  const accounts: FakeStripeAccount[] = [];
  let alerts: Array<{ title: string; extra: Record<string, unknown> }> = [];
  let brakeBefore: string | null = null;

  before(async () => {
    const { runMigrations } = await import("stripe-replit-sync");
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    app = createApp();
    const [row] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    brakeBefore = row?.value ?? null;
  });

  beforeEach(async () => {
    restoreEnv = clearStripeEnv();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    restores.push(__setStrictModeReaderForTests(async () => false));
    restores.push(__setStripeDriverForTests(fakeStripeDriver));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    const acct = `acct_repair_${RUN}_${accountIds.length}`;
    accountIds.push(acct);
    __setStripeCheckAccountForTest(() => acct);
    __setStripeCheckDepsForTest({});
    await fillFakeCatalogueMirror();
    alerts = [];
    __setAlertCaptureForTest((message, context) => {
      alerts.push({ title: message, extra: ((context as { extra?: Record<string, unknown> })?.extra ?? {}) });
      return undefined;
    });
    await setBrake(5);
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    __setStripeCheckAccountForTest(null);
    __setStripeCheckDepsForTest(null);
    __setDisputeNoticeForTest(null);
    __setAlertCaptureForTest(null);
    __setOperationalHealthDepsForTest(null);
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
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
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.action, ["stripe_check_run", "stripe_check_repair", "stripe_event_replayed"]));
    if (brakeBefore === null) await db.delete(adminConfigTable).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    else await db.update(adminConfigTable).set({ value: brakeBefore }).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    bustConfigCache();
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

  let scenarioUsers: string[] = [];
  async function cleanUpRecords(): Promise<void> {
    if (!scenarioUsers.length) return;
    await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, scenarioUsers));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, scenarioUsers));
    await db.delete(usersTable).where(inArray(usersTable.id, scenarioUsers));
    scenarioUsers = [];
  }

  async function setBrake(n: number): Promise<void> {
    await db.insert(adminConfigTable).values({ key: STRIPE_CHECK_BRAKE_KEY, value: String(n), dataType: "integer", label: "brake", minValue: 0, maxValue: 1000 })
      .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: String(n) } });
    bustConfigCache();
  }

  function useAccount(daysAgo = 2): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: Math.floor(Date.now() / 1000) - daysAgo * DAY });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }

  async function member(opts: { admin?: boolean } = {}): Promise<{ userId: string; customer: string }> {
    const userId = `tp10r-${RUN}-${userIds.length}`;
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
  const tier = async (userId: string) => (await db.select({ t: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId)))[0]?.t;
  const balance = async (userId: string) => (await db.select({ n: sql<number>`coalesce(sum(${creditLedgerTable.credits}), 0)::int` }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId)))[0]!.n;
  const history = async (userId: string) => (await db.select({ event: membershipHistoryTable.event }).from(membershipHistoryTable).where(eq(membershipHistoryTable.userId, userId))).map((r) => r.event).sort();
  const openItems = async () => db.select().from(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.accountId, accountIds.at(-1)!), eq(stripeCheckItemsTable.status, "open")));
  const repairRows = async (outcome?: string) => (await db.select().from(adminActionsTable).where(eq(adminActionsTable.action, "stripe_check_repair")))
    .filter((r) => (r.detail as Record<string, unknown>)["phase"] === "outcome" && (outcome === undefined || (r.detail as Record<string, unknown>)["outcome"] === outcome))
    .filter((r) => String((r.detail as Record<string, unknown>)["objectId"] ?? "").includes(`_fk${RUN}`));
  const sourceStatus = async (ref: string) => (await db.select({ s: membershipEntitlementsTable.lifecycleStatus }).from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.providerRef, ref)))[0]?.s;
  const claimed = async (events: Stripe.Event[]) => (await db.select().from(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, events.map((e) => e.id)))).length;

  it("a scheduled run repairs every repairable divergence as the automatic actor, replays the missed events, and a second run changes nothing", async () => {
    useAccount();
    const a = await member();
    const sub = account.subscribe(a.customer, a.userId);
    await deliver(...sub.events);
    account.advance(60);
    const cancel = account.cancel(sub.subscription.id); // withheld: access kept
    const b = await member();
    const bought = account.subscribe(b.customer, b.userId); // withheld: a purchase with no record, and its credits
    const pack = account.buyOnce(b.customer, b.userId, "pack"); // withheld: a pack with no record
    const kept = account.buyOnce(a.customer, a.userId, "pack");
    await deliver(...kept.events);
    const refund = account.refund(kept.paymentIntent.id); // withheld: credits not taken back

    assert.equal(await tier(a.userId), "legendary");
    const before = alerts.length;
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    assert.deepEqual((await openItems()).map((i) => `${i.kind}:${i.objectId}`), [], "everything repairable was repaired");
    assert.equal(summary.repaired, 5, JSON.stringify(summary));
    assert.equal(summary.brake?.engaged, false);
    assert.equal(alerts.length, before, "nothing left: no push");

    assert.equal(await tier(a.userId), "registered", "the cancellation took the access");
    assert.equal(await sourceStatus(sub.subscription.id), "canceled");
    assert.equal(await tier(b.userId), "legendary", "the unrecorded purchase gave its access");
    assert.ok((await balance(b.userId)) >= FAKE_PACK_CREDITS, "the pack's credits and the invoice's were granted");
    const aBalance = await balance(a.userId);

    // Every repair is in History under the automatic actor: an attempt row, then an outcome row.
    const outcomes = await repairRows("repaired");
    assert.ok(outcomes.length >= 5, JSON.stringify(outcomes.map((r) => r.detail)));
    assert.ok(outcomes.every((r) => r.actorId === null), "the automatic actor names no admin");
    const { readStripeCheckDashboard } = await import("../lib/stripeCheck/panel.js");
    const dash = await readStripeCheckDashboard();
    assert.ok(dash.repairedThisWeek.total >= 5, JSON.stringify(dash.repairedThisWeek));
    assert.ok(dash.repairedThisWeek.newest.length > 0 && dash.repairedThisWeek.newest.every((n) => n.sentence.length > 0), "the newest few, in words");

    // The missed events were replayed after the repairs: each is now claimed.
    assert.equal(await claimed([...cancel, ...bought.events, ...pack.events, ...refund.events]), [...cancel, ...bought.events, ...pack.events, ...refund.events].length);
    assert.ok((summary.replayed ?? 0) >= 1, JSON.stringify(summary));

    // Nothing duplicated: the replays found the state right.
    const historyA = await history(a.userId);
    const historyB = await history(b.userId);
    assert.equal(historyA.filter((e) => e === "subscription_cancelled").length, 1, JSON.stringify(historyA));
    assert.equal(historyB.filter((e) => e === "subscription_activated").length, 1, JSON.stringify(historyB));
    assert.equal(historyB.filter((e) => e === "invoice_paid").length, 1, JSON.stringify(historyB));

    // A second run: nothing found, nothing repaired, nothing changed.
    const snapshot = async () => JSON.stringify({
      sources: await db.select().from(membershipEntitlementsTable).where(inArray(membershipEntitlementsTable.userId, [a.userId, b.userId])).orderBy(membershipEntitlementsTable.id),
      ledger: await db.select().from(creditLedgerTable).where(inArray(creditLedgerTable.userId, [a.userId, b.userId])).orderBy(creditLedgerTable.id),
      history: await db.select({ id: membershipHistoryTable.id }).from(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, [a.userId, b.userId])).orderBy(membershipHistoryTable.id),
    });
    const was = await snapshot();
    const again = await check();
    assert.equal(again.repaired ?? 0, 0, JSON.stringify(again));
    assert.equal(again.findings, 0);
    assert.equal(await snapshot(), was, "a second run changes nothing");
    assert.equal(await balance(a.userId), aBalance);
  });

  it("the late events, delivered after a repair, duplicate no grant, history row or notice", async () => {
    useAccount();
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId); // withheld
    const pack = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    __setStripeCheckDepsForTest({ missedEvents: async () => [] }); // no replay: the events arrive late instead
    await check();
    assert.deepEqual(await openItems(), []);
    const ledger = await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId));
    const rows = await history(m.userId);
    await deliver(...bought.events, ...pack.events);
    assert.deepEqual(await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId)), ledger, "no second grant");
    assert.deepEqual(await history(m.userId), rows, "no second history row");
    // Retried by hand: nothing to change.
    const { client } = await (await import("../lib/stripeClient.js")).getVerifiedStripeClient();
    const retry = await repairFromStripe({ objectId: pack.session.id, kind: "payment_unrecorded", missedDisputeCreations: new Set() }, { stripe: client, live: false, allowRemoval: true, actor: { kind: "schedule" } });
    assert.equal(retry.outcome, "nothing_to_change");
  });

  it("a never-recorded lifetime purchase already refunded gains no access and sends no notice; a refunded pack leaves no credits", async () => {
    useAccount();
    const m = await member();
    const life = account.buyOnce(m.customer, m.userId, "lifetime"); // withheld
    account.refund(life.paymentIntent.id); // withheld
    const pack = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    account.refund(pack.paymentIntent.id); // withheld
    const prior = process.env["RESEND_API_KEY_DEV"];
    process.env["RESEND_API_KEY_DEV"] = "re_repair_check";
    try {
      await check();
      await new Promise((r) => setTimeout(r, 300)); // the notice is sent after the commit, unawaited
    } finally {
      if (prior === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = prior;
    }
    const sent = (await db.select().from(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' = ${`${m.userId}@test.local`}`))
      .map((r) => (r.payload as { kind?: string }).kind);
    await db.delete(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' = ${`${m.userId}@test.local`}`);
    assert.deepEqual(await openItems(), []);
    assert.equal(await tier(m.userId), "registered", "never had access");
    assert.equal(await sourceStatus(life.paymentIntent.id), "refunded", "the purchase is recorded, as refunded");
    const packRows = await db.select({ credits: creditLedgerTable.credits, ref: creditLedgerTable.ref }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId));
    const packNet = packRows.filter((r) => r.ref?.startsWith(pack.paymentIntent.id)).reduce((n, r) => n + r.credits, 0);
    assert.equal(packNet, 0, `the pack's credits were granted and taken back in one step: ${JSON.stringify(packRows)}`);
    const rows = await history(m.userId);
    assert.ok(rows.includes("lifetime_purchase") && rows.includes("refund"), JSON.stringify(rows));
    assert.deepEqual(sent.filter((k) => k === "access_revoked"), [], "a member who never had the access is not told they lost it");
  });

  it("disputes: a won dispute's missed close restores the pack's credits and the lifetime access; an unrecorded open one is a removal", async () => {
    useAccount();
    const m = await member();
    const life = account.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const pack = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...pack.events);
    const onLife = account.openDispute(life.paymentIntent.id);
    const onPack = account.openDispute(pack.paymentIntent.id);
    await deliver(...onLife.events, ...onPack.events);
    assert.equal(await tier(m.userId), "registered", "an open dispute holds the access");
    account.closeDispute(onLife.dispute.id, "won"); // withheld
    account.closeDispute(onPack.dispute.id, "won"); // withheld
    const restored = await check();
    assert.equal(restored.complete, true, restored.incomplete.join("; "));
    assert.deepEqual((await openItems()).map((i) => `${i.kind}:${i.objectId}`), []);
    assert.equal(await tier(m.userId), "legendary", "the won dispute gave the access back");
    const packNet = (await db.select({ credits: creditLedgerTable.credits, ref: creditLedgerTable.ref }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId)))
      .filter((r) => r.ref?.startsWith(pack.paymentIntent.id)).reduce((n, r) => n + r.credits, 0);
    assert.equal(packNet, FAKE_PACK_CREDITS, "and the pack's credits");
    const [purchase] = await db.select().from(creditPurchasesTable).where(eq(creditPurchasesTable.providerRef, pack.paymentIntent.id));
    assert.equal(purchase?.disputeOpen, false);

    // A new dispute nobody was told of: holding the access is a removal, so with the brake at 0 it is held.
    await setBrake(0);
    const again = account.openDispute(life.paymentIntent.id); // withheld
    const held = await check();
    assert.deepEqual(held.brake?.held, [again.dispute.id], JSON.stringify(held.brake));
    assert.equal(await tier(m.userId), "legendary", "held: nothing removed");
    await setBrake(5);
    await check();
    assert.equal(await tier(m.userId), "registered", "within the limit, the dispute's hold applies");
    assert.deepEqual(await openItems(), []);
  });

  it("an invoice event names its subscription, as the invoice handlers read it", () => {
    const ids = eventObjectIds({ data: { object: { id: "in_1", object: "invoice", parent: { type: "subscription_details", subscription_details: { subscription: "sub_1" } } } } } as unknown as Stripe.Event);
    assert.deepEqual(ids.sort(), ["in_1", "sub_1"]);
  });

  it("a subscription never recorded, whose payment is disputed, is recorded with the dispute's hold and never gives access, even at a brake of 0", async () => {
    useAccount();
    await setBrake(0);
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId); // withheld
    const dispute = account.openDispute(account.paymentIntentOfInvoice(bought.invoice.id)); // withheld
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    assert.equal(await tier(m.userId), "registered", "the open dispute holds the access from the start");
    assert.equal(await sourceStatus(bought.subscription.id), "active", "the subscription is recorded");
    const [row] = await db.select().from(entitlementSourceDisputesTable).where(eq(entitlementSourceDisputesTable.stripeDisputeId, dispute.dispute.id));
    assert.equal(row?.status, "needs_response", "with its dispute, in the same step");
    assert.equal(summary.brake?.engaged, false, "recording a hold on access never had is no removal");
  });

  it("a credit pack's dispute repaired from Stripe raises the admin alert once, unless its own missed event will on replay", async () => {
    useAccount();
    const sent: string[] = [];
    __setDisputeNoticeForTest(async (o) => { sent.push(o.disputeId); });
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...p.events);
    const d = account.openDispute(p.paymentIntent.id); // withheld, and past the replay window
    __setStripeCheckDepsForTest({ missedEvents: async () => [] });
    await check();
    assert.deepEqual(sent, [d.dispute.id], "the repair raised the alert the webhook would have");
    await check();
    assert.deepEqual(sent, [d.dispute.id], "once: a later run knows the dispute");

    // A second pack whose dispute's own event is still replayable: the replay raises it, not the repair.
    const q = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...q.events);
    const e = account.openDispute(q.paymentIntent.id); // withheld
    __setStripeCheckDepsForTest({ missedEvents: async () => [{ id: e.events[0]!.id, type: e.events[0]!.type, objectIds: eventObjectIds(e.events[0]!) }], replay: async () => ({ outcome: "processed" }) });
    await check();
    assert.deepEqual(sent, [d.dispute.id], "no second alert from the repair");

    // A third whose creation event has left the list, while a later update is still missed: the update's replay brings no
    // new-dispute alert, so the repair sends it (PR #1589 round 4).
    const r = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...r.events);
    const f = account.openDispute(r.paymentIntent.id); // withheld
    const updated = { ...f.events[0]!, id: `${f.events[0]!.id}_upd`, type: "charge.dispute.updated" } as Stripe.Event;
    __setStripeCheckDepsForTest({ missedEvents: async () => [{ id: updated.id, type: updated.type, objectIds: eventObjectIds(updated) }], replay: async () => ({ outcome: "processed" }) });
    await check();
    assert.deepEqual(sent, [d.dispute.id, f.dispute.id], "a missed update does not stand in for the creation alert");
  });

  it("a removal is measured against the account as locked: a concurrent grant from another payment cannot mask it from the brake", async () => {
    useAccount();
    const m = await member();
    const p = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...p.events);
    account.refund(p.paymentIntent.id); // withheld: the repair would take the pack's credits back
    const { client } = await (await import("../lib/stripeClient.js")).getVerifiedStripeClient();
    // Another payment's grant to the same member, holding the account lock until released.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let locked!: () => void;
    const lockedNow = new Promise<void>((r) => { locked = r; });
    const other = db.transaction(async (tx) => {
      await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, m.userId)).for("update");
      await tx.insert(creditLedgerTable).values({ userId: m.userId, kind: "free_grant", credits: FAKE_PACK_CREDITS, ref: `concurrent-${RUN}-${m.userId}` });
      locked();
      await gate;
    });
    await lockedNow;
    const repair = repairFromStripe(
      { objectId: p.paymentIntent.id, kind: "credits_not_taken_back", missedDisputeCreations: new Set() },
      { stripe: client, live: false, allowRemoval: false, actor: { kind: "schedule" } },
    );
    await new Promise((r) => setTimeout(r, 300)); // the repair is now waiting on the account
    release();
    await other;
    const outcome = await repair;
    assert.equal(outcome.outcome, "held", `a removal with removals refused is held, whatever else commits meanwhile: ${JSON.stringify(outcome)}`);
    const rows = await db.select({ credits: creditLedgerTable.credits, ref: creditLedgerTable.ref }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, m.userId));
    assert.ok(rows.some((r) => r.ref === `concurrent-${RUN}-${m.userId}`), "the other payment's grant survives");
    assert.equal(rows.filter((r) => r.ref?.startsWith(`${p.paymentIntent.id}#`)).length, 0, "and nothing was taken back");
  });

  it("a change still being delivered is not applied by replaying an older missed event about the same subscription, even at a brake of 0", async () => {
    useAccount(33);
    await setBrake(0);
    const m = await member();
    const bought = account.subscribe(m.customer, m.userId);
    await deliver(...bought.events);
    const renewal = account.renew(bought.subscription.id, { paid: true }); // about three days ago; its events withheld (missed)
    account.advance(Math.floor(Date.now() / 1000) - 60 - account.now);
    const cancel = account.cancel(bought.subscription.id); // a minute ago: still being delivered
    const summary = await check();
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    assert.equal(await tier(m.userId), "legendary", "the in-flight cancellation was neither repaired nor replayed in");
    assert.equal(await claimed(renewal.events.filter((e) => e.type.startsWith("invoice."))), 0, "the older invoice event about it is not replayed");
    assert.ok((summary.replayWithheld ?? 0) >= 1, JSON.stringify(summary));
    // Delivered as normal, the webhook applies it.
    await deliver(...cancel);
    assert.equal(await tier(m.userId), "registered");
  });

  it("one failing repair does not stop the others, stays listed with why, and its missed event is not replayed", async () => {
    useAccount();
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    account.advance(60);
    const cancel = account.cancel(sub.subscription.id); // withheld
    const pack = account.buyOnce(m.customer, m.userId, "pack"); // withheld
    __setStripeCheckDepsForTest({ 
      repair: async (req, opts) => req.objectId === sub.subscription.id
        ? { outcome: "failed", reason: "Stripe did not answer" }
        : repairFromStripe(req, opts),
    });
    const summary = await check();
    const open = await openItems();
    assert.deepEqual(open.map((i) => `${i.kind}:${i.objectId}`), [`access_kept:${sub.subscription.id}`]);
    assert.deepEqual(summary.notRepaired?.map((n) => n.objectId), [sub.subscription.id]);
    assert.equal(await claimed(pack.events), pack.events.length, "the pack was repaired and its events replayed");
    assert.equal(await claimed(cancel), 0, "the failed repair's event was not replayed");
    assert.equal(await tier(m.userId), "legendary", "nothing removed by a failed repair");
    const view = await (await import("../lib/stripeCheck/panel.js")).readStripeCheckView();
    const row = view.items.find((i) => i.objectId === sub.subscription.id);
    assert.match(row!.why, /automatic repair failed: Stripe did not answer/);
    assert.equal(row!.repairable, true);
  });

  it("above the brake no access is removed and each removal is held, restorations still apply, and health stays red with the events unreplayed", async () => {
    useAccount(33); // the renewal below lands about three days ago: outside the in-flight window, inside the missed-event lookback
    await setBrake(1);
    const a = await member();
    const b = await member();
    const subA = account.subscribe(a.customer, a.userId);
    const subB = account.subscribe(b.customer, b.userId);
    await deliver(...subA.events, ...subB.events);
    account.advance(60);
    // A renewal of A, its events withheld: the invoice names A only under parent.subscription_details.
    const renewA = account.renew(subA.subscription.id, { paid: true });
    const cancelA = account.cancel(subA.subscription.id); // withheld
    const cancelB = account.cancel(subB.subscription.id); // withheld
    const c = await member();
    const pack = account.buyOnce(c.customer, c.userId, "pack"); // withheld: a restoration

    __setOperationalHealthDepsForTest({ lanes: async () => [], tasks: async () => [], jobs: async () => ({ unclaimedQueues: [], held: [] }) });
    const summary = await check();
    assert.equal(summary.brake?.engaged, true, JSON.stringify(summary));
    assert.equal(summary.brake?.members, 2);
    assert.deepEqual([...summary.brake!.held].sort(), [subA.subscription.id, subB.subscription.id].sort());
    assert.equal(await tier(a.userId), "legendary", "no access removed above the brake");
    assert.equal(await tier(b.userId), "legendary");
    assert.ok((await balance(c.userId)) >= FAKE_PACK_CREDITS, "the restoration in the same run applied");
    assert.equal(await claimed(pack.events), pack.events.length);
    assert.equal(await claimed([...cancelA, ...cancelB]), 0, "held removals' events are not replayed");
    assert.equal(await claimed(renewA.events.filter((e) => e.type.startsWith("invoice."))), 0, "nor an invoice event about the held subscription");
    const held = alerts.filter((x) => x.extra["heldByBrake"] !== undefined);
    assert.equal(held.length, 1, "one push for the brake");
    assert.equal((await evaluateOperationalHealth()).healthy, false, "held removals leave the address unhealthy");

    // The next run, still above the brake, pushes nothing more.
    alerts = [];
    await check();
    assert.equal(alerts.filter((x) => x.extra["heldByBrake"] !== undefined).length, 0);

    // The panel says why, and an admin applies one.
    const view = await (await import("../lib/stripeCheck/panel.js")).readStripeCheckView();
    const row = view.items.find((i) => i.objectId === subA.subscription.id)!;
    assert.equal(row.heldByBrake, true);
    assert.match(row.why, /more than its limit of 1/);
    const admin = await member({ admin: true });
    const sid = await createSession({ user: { id: admin.userId } as unknown as SessionData["user"], access_token: "t" }, admin.userId);
    const res = await request(app).post(`/api/admin/stripe/check/items/${row.id}/repair`).set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.outcome, "repaired");
    assert.equal(await tier(a.userId), "registered", "the admin's repair applies with no brake");
    assert.ok(!(await openItems()).some((i) => i.id === row.id), "and the item resolves");
    const byAdmin = (await repairRows("repaired")).filter((r) => r.actorId === admin.userId);
    assert.equal(byAdmin.length, 1, "History names the admin");
  });

  it("on the combined health address, a withheld cancellation the run repairs and replays leaves it healthy with nobody acting", async () => {
    useAccount();
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    account.advance(60);
    account.cancel(sub.subscription.id); // withheld
    __setOperationalHealthDepsForTest({ lanes: async () => [], tasks: async () => [], jobs: async () => ({ unclaimedQueues: [], held: [] }) });
    assert.equal((await evaluateOperationalHealth()).healthy, false, "a missed event: unhealthy before the run");
    await check();
    __setOperationalHealthDepsForTest({ lanes: async () => [], tasks: async () => [], jobs: async () => ({ unclaimedQueues: [], held: [] }) });
    const health = await evaluateOperationalHealth();
    assert.equal(health.healthy, true, JSON.stringify(health));
  });

  it("an incomplete read repairs nothing, and the next run is due within the hour", async () => {
    useAccount();
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    account.advance(60);
    account.cancel(sub.subscription.id); // withheld
    account.failNextReads("subscription_list", 1);
    const summary = await check();
    assert.equal(summary.complete, false);
    assert.equal(summary.repaired, undefined, "no repair step on an incomplete run");
    assert.equal(await tier(m.userId), "legendary", "Stripe not answering is never Stripe saying it ended");
    assert.equal((await repairRows()).filter((r) => (r.detail as Record<string, unknown>)["objectId"] === sub.subscription.id).length, 0);
    const next = await scheduledStripeCheck(new Date());
    assert.ok(next.followUpMs !== undefined && next.followUpMs <= 60 * 60_000 && next.followUpMs > 50 * 60_000, JSON.stringify(next));
    // The scheduler's own sequence: an hour on, it queues the retry and asks to look again within the hour.
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
    const retry = await scheduledStripeCheck(new Date(Date.now() + 61 * 60_000));
    assert.deepEqual(retry, { followUpMs: 60 * 60_000 }, "queued, with a follow-up rather than a whole day");
    assert.equal((await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE))).length, 1);
    assert.deepEqual(await scheduledStripeCheck(new Date(Date.now() + 61 * 60_000)), { followUpMs: 60 * 60_000 }, "pressed again while it waits: still one run queued");
    assert.equal((await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE))).length, 1);
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
    // That run completes: the follow-up then answers with the normal day.
    const done = await check();
    assert.equal(done.complete, true, done.incomplete.join("; "));
    const after = await scheduledStripeCheck(new Date());
    assert.ok(after.followUpMs !== undefined && after.followUpMs > 20 * 60 * 60_000, `back to the daily cadence: ${JSON.stringify(after)}`);
  });

  it("the repair route refuses a non-admin, an item that is not open, and an item no repair from Stripe applies to", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const adminSid = await createSession({ user: { id: admin.userId } as unknown as SessionData["user"], access_token: "t" }, admin.userId);
    const plain = await member();
    await joinBySeedInvite(plain.userId); // Invited, so the refusal below is the admin check's and not the invite gate's.
    const plainSid = await createSession({ user: { id: plain.userId } as unknown as SessionData["user"], access_token: "t" }, plain.userId);
    const first = account.subscribe(plain.customer, plain.userId);
    await deliver(...first.events);
    account.advance(60);
    const second = account.subscribe(plain.customer, plain.userId);
    await deliver(...second.events);
    await check();
    const [item] = await openItems();
    assert.equal(item?.kind, "two_billable_subscriptions");

    const refused = await request(app).post(`/api/admin/stripe/check/items/${item!.id}/repair`).set("authorization", `Bearer ${plainSid}`);
    assert.equal(refused.status, 403);
    const notApplicable = await request(app).post(`/api/admin/stripe/check/items/${item!.id}/repair`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(notApplicable.status, 200);
    assert.equal(notApplicable.body.outcome, "refused");
    const missing = await request(app).post(`/api/admin/stripe/check/items/999999999/repair`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(missing.status, 404);
    const malformed = await request(app).post(`/api/admin/stripe/check/items/abc/repair`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(malformed.status, 400);
  });
});
