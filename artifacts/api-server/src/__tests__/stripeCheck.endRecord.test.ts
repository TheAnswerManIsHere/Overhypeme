/**
 * Issue #1820 (plan docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md, approved
 * 2026-12-11): an admin settles a membership record whose Stripe object this
 * account does not have, proven on the fake Stripe account with the webhook's
 * real route building our records.
 *
 * Proven here:
 *  - ending a subscription record and a lifetime record each removes their
 *    access, recomputes the tier, writes exactly one History entry, resolves
 *    the item and any older superseded one, sends nothing;
 *  - another qualifying record keeps the member Legendary; a record already
 *    giving nothing can be ended;
 *  - refusals change nothing: Stripe has the object, Stripe fails, the item is
 *    not unverifiable, the item is resolved, the item is another mode's; a
 *    second ending is "already ended" with no second History entry;
 *  - after an ending, a full run and a member re-check both complete, raise
 *    nothing about it and still repair an unrelated finding; items about other
 *    objects stay open, and payments health clears only when none remain;
 *  - a reconnected account: two billable subscriptions whose newest record is
 *    ended stay reported and the ended record grants nothing; an ended
 *    lifetime record's checkout is still recognised (no "unrecorded purchase");
 *  - non-reopening under real overlap, in both commit orders;
 *  - the trigger keeps the ending set-once, and a refresh leaves it alone;
 *  - the route: admin only, a reason required, History shows the entry.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import {
  activityFeedTable,
  adminActionsTable,
  entitlementSourceDisputesTable,
  asyncJobsTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  stripeCheckCoverageTable,
  stripeCheckItemsTable,
  stripeProcessedEventsTable,
  stripeWebhookAuditTable,
  type StripeCheckKind,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import { FAKE_MEMBER_ANNUAL_PRICE_ID, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __setOperationalHealthDepsForTest, evaluateOperationalHealth } from "../lib/operationalHealth.js";
import { __setStripeCheckDepsForTest, recordFindings, runStripeCheck, STRIPE_CHECK_QUEUE } from "../lib/stripeCheck/run.js";
import { __setStripeCheckAccountForTest } from "../lib/stripeCheck/state.js";
import { endRecordAsAdmin } from "../lib/stripeCheck/endRecord.js";
import { checkAgainstStripe } from "../lib/stripeCheck/compare.js";
import { getVerifiedStripeClient } from "../lib/stripeClient.js";
import { lockCheckObjects } from "../lib/stripeCheck/endedRecords.js";
import { MEMBER_STRIPE_CHECK_QUEUE, runMemberStripeCheck } from "../lib/stripeCheck/member.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const RUN = randomUUID().slice(0, 6);
const DAY = 86_400;
const userIds: string[] = [];
const accountIds: string[] = [];

describe("Issue #1820: End this record, for a membership record Stripe does not have", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;
  const accounts: FakeStripeAccount[] = [];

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
    const acct = `acct_end_${RUN}_${accountIds.length}`;
    accountIds.push(acct);
    __setStripeCheckAccountForTest(() => acct);
    __setStripeCheckDepsForTest({ repairs: false });
    __setAlertCaptureForTest(() => undefined);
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
    await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.queue, [STRIPE_CHECK_QUEUE, MEMBER_STRIPE_CHECK_QUEUE]));
    await db.delete(adminActionsTable).where(eq(adminActionsTable.action, "stripe_check_run"));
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
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.subjectMemberId, scenarioUsers));
    await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, scenarioUsers));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, scenarioUsers));
    await db.delete(usersTable).where(inArray(usersTable.id, scenarioUsers));
    scenarioUsers = [];
  }

  function useAccount(daysAgo = 2): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: Math.floor(Date.now() / 1000 - daysAgo * DAY) });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }
  function reconnect(a: FakeStripeAccount): void {
    account = a;
    __setFakeStripeAccountForTests(a);
  }

  async function member(opts: { admin?: boolean } = {}): Promise<{ userId: string; customer: string }> {
    const userId = `t1820-${RUN}-${userIds.length}`;
    userIds.push(userId);
    scenarioUsers.push(userId);
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({
      id: userId, email: `${userId}@test.local`, displayName: opts.admin ? `Admin ${userIds.length}` : null,
      membershipTier: "registered", stripeCustomerId: customer, isAdmin: opts.admin ?? false,
      emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
    });
    await acceptCurrentLegal(userId);
    await joinBySeedInvite(userId);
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

  const acct = () => accountIds.at(-1)!;
  const check = () => runStripeCheck({ kind: "schedule" });

  async function items(status: "open" | "resolved" = "open") {
    return db.select().from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, acct()), eq(stripeCheckItemsTable.status, status)));
  }
  async function itemFor(objectId: string, kind: StripeCheckKind = "unverifiable") {
    const [row] = await db.select().from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, acct()), eq(stripeCheckItemsTable.objectId, objectId), eq(stripeCheckItemsTable.kind, kind)));
    return row;
  }
  const tierOf = async (userId: string) => (await db.select({ t: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId)))[0]?.t;
  const sourceOf = async (ref: string) => (await db.select().from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.providerRef, ref)))[0]!;
  const endings = async (userId: string) => (await db.select({ n: count() }).from(adminActionsTable)
    .where(and(eq(adminActionsTable.subjectMemberId, userId), eq(adminActionsTable.action, "member_membership_record_ended"))))[0]!.n;
  const actor = (adminId: string) => ({ adminId, adminLabel: "Ada Admin" });
  /** The comparison's own answer, before anything is recorded: every finding it makes, and whether its read was complete. */
  async function compare() {
    const { client } = await getVerifiedStripeClient();
    return checkAgainstStripe({ stripe: client, live: false, windowFrom: new Date(Date.now() - 3 * DAY * 1000), windowTo: new Date() });
  }

  /** A member whose subscription lives in an old account, and a check run in a new one that does not have it. */
  async function missingSubscription() {
    const old = useAccount();
    const m = await member();
    const admin = await member({ admin: true });
    const sub = old.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    assert.equal(await tierOf(m.userId), "legendary");
    useAccount();
    const first = await check();
    assert.equal(first.complete, true, first.incomplete.join("; "));
    const item = await itemFor(sub.subscription.id);
    assert.ok(item, JSON.stringify(await items()));
    return { old, m, admin, sub, item: item! };
  }

  it("ending a missing subscription removes its access, recomputes the tier, writes one History entry, closes the item and sends nothing", async () => {
    const { m, admin, sub, item } = await missingSubscription();
    // An older "could not be read" item about the same object closes with it.
    await db.insert(stripeCheckItemsTable).values({
      accountId: acct(), livemode: false, objectId: sub.subscription.id, kind: "unreadable", action: "reread",
      userId: m.userId, sentence: "Stripe could not be read.", firstSeenAt: new Date(), lastVerifiedAt: new Date(),
    });
    const jobsBefore = (await db.select({ n: count() }).from(asyncJobsTable))[0]!.n;

    const r = await endRecordAsAdmin(item.id, actor(admin.userId), "Old Stripe account");
    assert.deepEqual(r, { outcome: "ended" });

    const source = await sourceOf(sub.subscription.id);
    assert.ok(source.adminEndedAt);
    assert.equal(source.adminEndedByAdminId, admin.userId);
    assert.equal(source.adminEndedByAdminLabel, "Ada Admin");
    assert.equal(source.adminEndedReason, "Old Stripe account");
    assert.equal(source.lifecycleStatus, "active", "the lifecycle Stripe reported is left as it was");
    assert.equal(await tierOf(m.userId), "registered");
    assert.equal(await endings(m.userId), 1);
    const [entry] = await db.select().from(adminActionsTable)
      .where(and(eq(adminActionsTable.subjectMemberId, m.userId), eq(adminActionsTable.action, "member_membership_record_ended")));
    assert.deepEqual(entry!.detail, { recordKind: "subscription", objectId: sub.subscription.id, reason: "Old Stripe account" });
    assert.equal(entry!.actorId, admin.userId);
    const history = await db.select().from(membershipHistoryTable).where(eq(membershipHistoryTable.userId, m.userId));
    assert.ok(!history.some((h) => h.event.startsWith("admin_")), "no membership_history row for the ending");
    assert.equal((await itemFor(sub.subscription.id))!.status, "resolved");
    assert.equal((await itemFor(sub.subscription.id, "unreadable"))!.status, "resolved");
    assert.equal((await db.select({ n: count() }).from(asyncJobsTable))[0]!.n, jobsBefore, "no email or other job queued");

    // A second click: already ended, no second entry.
    assert.deepEqual(await endRecordAsAdmin(item.id, actor(admin.userId), "again"), { outcome: "already_ended" });
    assert.equal(await endings(m.userId), 1);
  });

  it("ending a missing lifetime payment removes its access; another qualifying record keeps the member Legendary", async () => {
    const old = useAccount();
    const m = await member();
    const admin = await member({ admin: true });
    const life = old.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const fresh = useAccount();
    const sub = fresh.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    const first = await check();
    assert.equal(first.complete, true, first.incomplete.join("; "));
    const item = await itemFor(life.paymentIntent.id);
    assert.ok(item, JSON.stringify(await items()));

    assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Sandbox purchase"), { outcome: "ended" });
    assert.ok((await sourceOf(life.paymentIntent.id)).adminEndedAt);
    // Still missing from this account: the next run completes and says nothing about it.
    const raw = await compare();
    assert.equal(raw.complete, true, raw.incomplete.join("; "));
    assert.deepEqual(raw.findings.filter((f) => f.objectId === life.paymentIntent.id), []);
    assert.equal(await tierOf(m.userId), "legendary", "the subscription in this account still qualifies");
    const [entry] = await db.select().from(adminActionsTable)
      .where(and(eq(adminActionsTable.subjectMemberId, m.userId), eq(adminActionsTable.action, "member_membership_record_ended")));
    assert.equal((entry!.detail as Record<string, unknown>)["recordKind"], "lifetime payment");
  });

  it("a record already giving nothing can be ended", async () => {
    const { m, admin, item, sub } = await missingSubscription();
    await db.update(membershipEntitlementsTable).set({ lifecycleStatus: "canceled" }).where(eq(membershipEntitlementsTable.providerRef, sub.subscription.id));
    await db.transaction((tx) => recomputeMembership(tx, m.userId));
    assert.equal(await tierOf(m.userId), "registered");
    assert.deepEqual(await endRecordAsAdmin(item.id, actor(admin.userId), "Tidy up"), { outcome: "ended" });
    assert.equal(await endings(m.userId), 1);
  });

  it("refusals change nothing: Stripe has it, Stripe fails, wrong kind, resolved, the other mode", async () => {
    const { old, m, admin, sub, item } = await missingSubscription();
    const unchanged = async () => {
      assert.equal((await sourceOf(sub.subscription.id)).adminEndedAt, null);
      assert.equal(await tierOf(m.userId), "legendary");
      assert.equal(await endings(m.userId), 0);
    };

    // Stripe fails with something other than "no such object".
    account.failNextReads("subscription", 1);
    const failed = await endRecordAsAdmin(item.id, actor(admin.userId), "x");
    assert.equal(failed?.outcome, "failed", JSON.stringify(failed));
    assert.equal((await itemFor(sub.subscription.id))!.status, "open");
    await unchanged();

    // Stripe has it (the old account is reconnected), whatever the item says.
    reconnect(old);
    const present = await endRecordAsAdmin(item.id, actor(admin.userId), "x");
    assert.equal(present?.outcome, "refused");
    assert.match((present as { reason: string }).reason, /Stripe has this subscription/);
    await unchanged();
    useAccount();

    // Not an unverifiable item.
    const [other] = await db.insert(stripeCheckItemsTable).values({
      accountId: acct(), livemode: false, objectId: sub.subscription.id, kind: "record_differs", action: "repair",
      userId: m.userId, sentence: "differs", firstSeenAt: new Date(), lastVerifiedAt: new Date(),
    }).returning();
    assert.equal((await endRecordAsAdmin(other!.id, actor(admin.userId), "x"))?.outcome, "refused");
    await unchanged();

    // The other mode's item, and a resolved item.
    const [live] = await db.insert(stripeCheckItemsTable).values({
      accountId: acct(), livemode: true, objectId: sub.subscription.id, kind: "unverifiable", action: "another_action",
      userId: m.userId, sentence: "which this Stripe account does not have", firstSeenAt: new Date(), lastVerifiedAt: new Date(),
    }).returning();
    assert.equal(await endRecordAsAdmin(live!.id, actor(admin.userId), "x"), null, "not an item of the active mode");
    await db.update(stripeCheckItemsTable).set({ status: "resolved", resolvedAt: new Date() }).where(eq(stripeCheckItemsTable.id, item.id));
    assert.equal((await endRecordAsAdmin(item.id, actor(admin.userId), "x"))?.outcome, "refused");
    await unchanged();
  });

  it("after the ending, a full run and a member re-check complete, raise nothing about it, and still repair an unrelated finding", async () => {
    const { m, admin, sub, item } = await missingSubscription();
    // An unrelated withheld purchase in this account: a repairable finding.
    const pack = account.buyOnce(m.customer, m.userId, "pack");
    assert.deepEqual(await endRecordAsAdmin(item.id, actor(admin.userId), "Old account"), { outcome: "ended" });

    const raw = await compare();
    assert.equal(raw.complete, true, raw.incomplete.join("; "));
    assert.deepEqual(raw.findings.filter((f) => f.objectId === sub.subscription.id), [], "the comparison does not reconsider an ended record");

    __setStripeCheckDepsForTest({ repairs: true });
    const after = await check();
    assert.equal(after.complete, true, `the run completes: ${after.incomplete.join("; ")}`);
    const open = await items();
    assert.ok(!open.some((i) => i.objectId === sub.subscription.id), `nothing about the ended record: ${JSON.stringify(open)}`);
    const [cov] = await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, acct()));
    assert.equal(cov?.lastRunComplete, true, "coverage advances");
    const [purchase] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM credit_purchases WHERE provider_ref = ${pack.paymentIntent.id}`).then((r) => r.rows);
    assert.equal(purchase!.n, 1, "the unrelated pack was repaired in the same run");

    const recheck = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(recheck.complete, true, JSON.stringify(recheck));
    assert.ok(!(await items()).some((i) => i.objectId === sub.subscription.id));
    assert.equal(await tierOf(m.userId), "registered");
  });

  it("items about other objects stay open, and payments health clears only when none remain", async () => {
    const old = useAccount();
    const m = await member();
    const admin = await member({ admin: true });
    const sub = old.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    const pack = old.buyOnce(m.customer, m.userId, "pack");
    await deliver(...pack.events);
    useAccount();
    await check();
    const healthy = async () => {
      __setOperationalHealthDepsForTest({ lanes: async () => [], tasks: async () => [], jobs: async () => ({ unclaimedQueues: [], held: [] }), payments: async () => ({ status: "ok", expected: 0, unprocessed: 0, oldestUnprocessedAt: null, missing: [] }) });
      return (await evaluateOperationalHealth()).healthy;
    };
    assert.equal(await healthy(), false);
    const item = await itemFor(sub.subscription.id);
    assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Old account"), { outcome: "ended" });
    const open = await items();
    assert.ok(open.some((i) => i.objectId === pack.paymentIntent.id), "the credit pack's item is not the ending's to close");
    assert.equal(await healthy(), false, "another item is still open");
    await db.update(stripeCheckItemsTable).set({ status: "resolved", resolvedAt: new Date() }).where(and(eq(stripeCheckItemsTable.accountId, acct()), eq(stripeCheckItemsTable.status, "open")));
    const again = await check();
    assert.equal(again.complete, true, again.incomplete.join("; "));
    assert.ok(!(await items()).some((i) => i.objectId === sub.subscription.id), "the ended record is never raised again");
  });

  it("a reconnected account: two billable subscriptions stay reported though the newest record is ended, and it grants nothing", async () => {
    const old = useAccount();
    const m = await member();
    const admin = await member({ admin: true });
    const first = old.subscribe(m.customer, m.userId);
    await deliver(...first.events);
    old.advance(60);
    const second = old.subscribe(m.customer, m.userId);
    await deliver(...second.events);
    useAccount();
    await check();
    const item = await itemFor(second.subscription.id);
    assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Old account"), { outcome: "ended" });

    reconnect(old);
    // Stripe has it again: the comparison still finds nothing about its access to repair, day after day.
    const raw = await compare();
    assert.deepEqual(raw.findings.filter((f) => f.objectId === second.subscription.id).map((f) => f.kind), ["two_billable_subscriptions"]);
    const run = await check();
    assert.equal(run.complete, true, run.incomplete.join("; "));
    const open = await items();
    const dup = open.find((i) => i.kind === "two_billable_subscriptions");
    assert.equal(dup?.objectId, second.subscription.id, JSON.stringify(open));
    assert.ok(!open.some((i) => i.objectId === second.subscription.id && i.kind !== "two_billable_subscriptions"), JSON.stringify(open));
    assert.equal((await sourceOf(second.subscription.id)).adminEndedAt !== null, true, "ended stays ended (Q4: 1)");
    const ended = await db.transaction((tx) => recomputeMembership(tx, m.userId));
    assert.ok(!ended!.qualifyingSourceIds.includes((await sourceOf(second.subscription.id)).id), "the ended record grants nothing");
  });

  it("an ended lifetime record's checkout is still recognised once its account is reconnected", async () => {
    const old = useAccount(0.5); // inside the next run's window
    const m = await member();
    const admin = await member({ admin: true });
    const life = old.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    useAccount();
    await check();
    const item = await itemFor(life.paymentIntent.id);
    assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Old account"), { outcome: "ended" });
    reconnect(old);
    const run = await check();
    assert.equal(run.complete, true, run.incomplete.join("; "));
    const open = await items();
    assert.ok(!open.some((i) => i.kind === "payment_unrecorded"), `no unrecorded purchase: ${JSON.stringify(open)}`);
  });

  it("non-reopening under overlap: a recording batch that read before the ending, in both commit orders", async () => {
    const { m, admin, sub, item } = await missingSubscription();
    const stale = [{ objectId: sub.subscription.id, kind: "unverifiable" as const, action: "another_action" as const, userId: m.userId, sentence: item.sentence, relatedIds: [sub.subscription.id] }];

    // Order 1: the recording commits first; the ending waits on its lock, then closes the item.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let recorded!: () => void;
    const recordedP = new Promise<void>((r) => { recorded = r; });
    const recording = db.transaction(async (tx) => {
      await recordFindings(tx, acct(), false, stale, new Set(), new Date());
      recorded();
      await gate;
    });
    await recordedP;
    let settled = false;
    const ending = endRecordAsAdmin(item.id, actor(admin.userId), "Old account").then((r) => { settled = true; return r; });
    try {
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(settled, false, "the ending waits for the recording's lock");
    } finally {
      release();
      await recording;
    }
    assert.deepEqual(await ending, { outcome: "ended" });
    assert.equal((await itemFor(sub.subscription.id))!.status, "resolved");

    // Order 2: an ending holds the lock; the recording waits, then sees it ended and reopens nothing.
    const life = (await missingLifetime(m.userId, m.customer));
    const source = await sourceOf(life);
    let release2!: () => void;
    const gate2 = new Promise<void>((r) => { release2 = r; });
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => { locked = r; });
    const endingTx = db.transaction(async (tx) => {
      await lockCheckObjects(tx, acct(), false, [life]);
      await tx.update(membershipEntitlementsTable).set({ adminEndedAt: new Date(), adminEndedByAdminLabel: "Ada Admin", adminEndedReason: "x" }).where(eq(membershipEntitlementsTable.id, source.id));
      await tx.update(stripeCheckItemsTable).set({ status: "resolved", resolvedAt: new Date() })
        .where(and(eq(stripeCheckItemsTable.accountId, acct()), eq(stripeCheckItemsTable.objectId, life)));
      locked();
      await gate2;
    });
    await lockedP;
    let done = false;
    const stale2 = [{ ...stale[0]!, objectId: life, relatedIds: [life] }];
    const recording2 = db.transaction((tx) => recordFindings(tx, acct(), false, stale2, new Set(), new Date())).then(() => { done = true; });
    try {
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(done, false, "the recording waits for the ending's lock");
    } finally {
      release2();
      await endingTx;
    }
    await recording2;
    assert.equal((await itemFor(life))!.status, "resolved", "the stale finding did not reopen the item");
  });

  it("an ended lifetime payment's disputes are still reconciled once its account is back; it still grants nothing", async () => {
    const old = useAccount();
    const m = await member();
    const admin = await member({ admin: true });
    const life = old.buyOnce(m.customer, m.userId, "lifetime");
    await deliver(...life.events);
    const opened = old.openDispute(life.paymentIntent.id);
    await deliver(...opened.events); // our record: an open dispute, holding the member's deletion
    useAccount();
    await check();
    const item = await itemFor(life.paymentIntent.id);
    assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Old account"), { outcome: "ended" });
    old.closeDispute(opened.dispute.id, "won"); // withheld: the closure is missed
    reconnect(old);
    const raw = await compare();
    assert.equal(raw.complete, true, raw.incomplete.join("; "));
    assert.deepEqual(raw.findings.filter((f) => f.objectId === opened.dispute.id).map((f) => f.kind), ["dispute_differs"], JSON.stringify(raw.findings));
    assert.deepEqual(raw.findings.filter((f) => f.objectId === life.paymentIntent.id), [], "nothing about the ended payment's access");
    __setStripeCheckDepsForTest({ repairs: true });
    const run = await check();
    assert.equal(run.complete, true, run.incomplete.join("; "));
    const [d] = await db.select().from(entitlementSourceDisputesTable).where(eq(entitlementSourceDisputesTable.stripeDisputeId, opened.dispute.id));
    assert.equal(d?.isTerminal, true, "the missed closure is put right, so it no longer holds deletion");
    assert.equal(await tierOf(m.userId), "registered", "ended stays ended (Q4: 1)");
  });

  it("an ended lifetime payment Stripe fails to return makes the run incomplete but records nothing about it", async () => {
    const { m, admin } = await (async () => {
      const old = useAccount();
      const m = await member();
      const admin = await member({ admin: true });
      const life = old.buyOnce(m.customer, m.userId, "lifetime");
      await deliver(...life.events);
      useAccount();
      await check();
      const item = await itemFor(life.paymentIntent.id);
      assert.deepEqual(await endRecordAsAdmin(item!.id, actor(admin.userId), "Old account"), { outcome: "ended" });
      return { m, admin, life };
    })();
    void m; void admin;
    account.failNextReads("payment_intent", 1);
    const raw = await compare();
    assert.equal(raw.complete, false);
    assert.deepEqual(raw.findings.filter((f) => f.userId === m.userId), []);
  });

  it("recording a new item while the real ending runs completes both, whichever waits", async () => {
    const { m, admin, sub, item } = await missingSubscription();
    // A brand-new item about the ended-to-be object (the insert's foreign key reaches the member row).
    const fresh = [{ objectId: sub.subscription.id, kind: "unreadable" as const, action: "reread" as const, userId: m.userId, sentence: "Stripe could not be read.", relatedIds: [sub.subscription.id] }];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let recorded!: () => void;
    const recordedP = new Promise<void>((r) => { recorded = r; });
    const recording = db.transaction(async (tx) => {
      await recordFindings(tx, acct(), false, fresh, new Set(), new Date());
      recorded();
      await gate;
    });
    await recordedP;
    let settled = false;
    const ending = endRecordAsAdmin(item.id, actor(admin.userId), "Old account").then((r) => { settled = true; return r; });
    try {
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(settled, false, "the ending waits for the recording, at the member row");
    } finally {
      release();
      await recording;
    }
    assert.deepEqual(await ending, { outcome: "ended" });
    assert.equal((await itemFor(sub.subscription.id, "unreadable"))!.status, "resolved");
    // And after it: a new superseded item is dropped; an independent billing item about the member is still recorded.
    await db.transaction((tx) => recordFindings(tx, acct(), false, [
      { ...fresh[0]!, kind: "access_kept", action: "repair", sentence: "stale" },
      { objectId: `${sub.subscription.id}_other`, kind: "two_billable_subscriptions", action: "another_action", userId: m.userId, sentence: "two", relatedIds: [] },
    ], new Set(), new Date()));
    assert.equal(await itemFor(sub.subscription.id, "access_kept"), undefined);
    assert.equal((await itemFor(`${sub.subscription.id}_other`, "two_billable_subscriptions"))?.status, "open");
  });

  it("recording holds the member rows it will reference before it takes any object lock", async () => {
    const { m, sub, admin } = await missingSubscription();
    await endRecordAsAdmin((await itemFor(sub.subscription.id))!.id, actor(admin.userId), "Old account");
    // A stale finding about the ended record: dropped, so nothing is inserted and no foreign key is checked.
    const stale = [{ objectId: sub.subscription.id, kind: "unverifiable" as const, action: "another_action" as const, userId: m.userId, sentence: "stale", relatedIds: [] }];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let recorded!: () => void;
    const recordedP = new Promise<void>((r) => { recorded = r; });
    const recording = db.transaction(async (tx) => {
      await recordFindings(tx, acct(), false, stale, new Set(), new Date(), [admin.userId]);
      recorded();
      await gate;
    });
    await recordedP;
    try {
      for (const id of [m.userId, admin.userId]) {
        await assert.rejects(
          db.transaction((tx) => tx.execute(sql`SELECT id FROM users WHERE id = ${id} FOR UPDATE NOWAIT`)),
          (err: unknown) => /could not obtain lock/.test(String((err as { cause?: { message?: string } }).cause?.message ?? err)),
          `the recording holds ${id}'s row`,
        );
      }
    } finally {
      release();
      await recording;
    }
  });

  /** A lifetime record naming a payment the active account does not have, with its open item. */
  async function missingLifetime(userId: string, customer: string): Promise<string> {
    const current = account;
    const old = useAccount();
    old.createCustomer(userId);
    const life = old.buyOnce(customer, userId, "lifetime");
    await deliver(...life.events);
    reconnect(current);
    await check();
    assert.ok(await itemFor(life.paymentIntent.id), JSON.stringify(await items()));
    return life.paymentIntent.id;
  }

  it("the ending is set-once: the trigger refuses clearing or changing it, and a refresh leaves it alone", async () => {
    const { old, admin, sub, item } = await missingSubscription();
    await endRecordAsAdmin(item.id, actor(admin.userId), "Old account");
    const s = await sourceOf(sub.subscription.id);
    // The database's refusal is the query error's cause.
    const setOnce = (err: unknown) => /admin ending is set-once/.test(String((err as { cause?: { message?: string } }).cause?.message ?? err));
    await assert.rejects(db.update(membershipEntitlementsTable).set({ adminEndedAt: null, adminEndedByAdminLabel: null, adminEndedReason: null, adminEndedByAdminId: null }).where(eq(membershipEntitlementsTable.id, s.id)), setOnce);
    await assert.rejects(db.update(membershipEntitlementsTable).set({ adminEndedReason: "changed" }).where(eq(membershipEntitlementsTable.id, s.id)), setOnce);
    await assert.rejects(db.update(membershipEntitlementsTable).set({ adminEndedAt: new Date(0) }).where(eq(membershipEntitlementsTable.id, s.id)), setOnce);
    // Purging the admin still nulls the convenience id (ON DELETE SET NULL); the label keeps the attribution.
    await db.update(membershipEntitlementsTable).set({ adminEndedByAdminId: null }).where(eq(membershipEntitlementsTable.id, s.id));
    // A refresh from the reconnected account (the webhook's own path) leaves the ending as it is.
    reconnect(old);
    old.advance(60);
    await deliver(...old.cancel(sub.subscription.id));
    const after = await sourceOf(sub.subscription.id);
    assert.equal(after.lifecycleStatus, "canceled", "the refresh applied");
    assert.equal(after.adminEndedAt?.getTime(), s.adminEndedAt?.getTime());
    assert.equal(after.adminEndedReason, "Old account");
  });

  it("a member's Cancel, Reactivate and Switch plan on a subscription Stripe does not have answer the one sentence, and change nothing", async () => {
    const old = useAccount();
    const m = await member();
    const sub = old.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    useAccount(); // the subscription is not in this account
    const sid = await createSession({ user: { id: m.userId } as unknown as SessionData["user"], access_token: "t" }, m.userId);
    const before = JSON.stringify(await sourceOf(sub.subscription.id));
    const MISSING = "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out.";
    const calls = [
      // Each names the subscription the card showed (Issue #1870), so "missing" is what refuses it.
      () => request(app).post("/api/stripe/subscription/cancel").set("authorization", `Bearer ${sid}`).send({ subscriptionId: sub.subscription.id, lifetimeAssured: false }),
      () => request(app).post("/api/stripe/subscription/reactivate").set("authorization", `Bearer ${sid}`).send({ subscriptionId: sub.subscription.id }),
      () => request(app).get(`/api/stripe/subscription/switch-preview?targetPriceId=${FAKE_MEMBER_ANNUAL_PRICE_ID}&subscriptionId=${sub.subscription.id}`).set("authorization", `Bearer ${sid}`),
      () => request(app).post("/api/stripe/subscription/switch-plan").set("authorization", `Bearer ${sid}`).send({ targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, subscriptionId: sub.subscription.id }),
    ];
    for (const call of calls) {
      const res = await call();
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.deepEqual(res.body, { error: MISSING, code: "missing_at_provider" });
    }
    // Another failure is not "missing": the generic retry message, never the missing sentence or "no subscription".
    const generic = [
      "Unable to cancel subscription. Please try again.",
      "Unable to reactivate subscription. Please try again.",
      "Unable to preview subscription change. Please try again.",
      "Unable to switch subscription plan. Please try again.",
    ];
    for (const [i, call] of calls.entries()) {
      account.failNextReads("subscription", 1);
      const res = await call();
      assert.equal(res.status, 500, JSON.stringify(res.body));
      assert.equal(res.body.error, generic[i]);
    }
    assert.equal(JSON.stringify(await sourceOf(sub.subscription.id)), before, "nothing was changed (the fake refuses any update)");
    assert.equal(await tierOf(m.userId), "legendary");
  });

  it("the route: admin only, a reason required, and History shows the one entry", async () => {
    const { m, admin, item, sub } = await missingSubscription();
    const adminSid = await createSession({ user: { id: admin.userId } as unknown as SessionData["user"], access_token: "t" }, admin.userId);
    const memberSid = await createSession({ user: { id: m.userId } as unknown as SessionData["user"], access_token: "t" }, m.userId);
    const path = `/api/admin/stripe/check/items/${item.id}/end-record`;

    assert.equal((await request(app).post(path).set("authorization", `Bearer ${memberSid}`).send({ reason: "x" })).status, 403);
    const blank = await request(app).post(path).set("authorization", `Bearer ${adminSid}`).send({ reason: "   " });
    assert.equal(blank.status, 400);
    assert.equal(blank.body.code, "reason_required");

    // The Billing tab marks the item endable before, and lists it resolved after.
    const before = await request(app).get(`/api/admin/users/${m.userId}/billing`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(before.body.checkItems.rows.find((i: { id: number }) => i.id === item.id)?.endable, true, JSON.stringify(before.body.checkItems));

    const ok = await request(app).post(path).set("authorization", `Bearer ${adminSid}`).send({ reason: "Old Stripe account" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body, { outcome: "ended" });

    const billing = await request(app).get(`/api/admin/users/${m.userId}/billing`).set("authorization", `Bearer ${adminSid}`);
    const src = billing.body.sources.find((s: { providerRef: string }) => s.providerRef === sub.subscription.id);
    assert.equal(src.givesAccess, false);
    assert.equal(src.notGivingReason, "admin_ended");
    assert.equal(src.adminEndedByAdminLabel, `Admin ${userIds.indexOf(admin.userId) + 1}`);
    assert.equal(billing.body.checkItems.rows.find((i: { id: number }) => i.id === item.id)?.endable, false);

    const history = await request(app).get(`/api/admin/users/${m.userId}/lists/history`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    const entries = history.body.rows.filter((e: { action: string }) => e.action === "member_membership_record_ended");
    assert.equal(entries.length, 1, JSON.stringify(history.body.rows));
    assert.equal(entries[0].detail.reason, "Old Stripe account");
    assert.equal(entries[0].detail.recordKind, "subscription");
    assert.ok(entries[0].actorName, "names the admin");
  });
});
