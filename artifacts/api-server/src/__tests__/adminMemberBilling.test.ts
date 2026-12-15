/**
 * Admin → Users as a support desk, increment 2 (plan
 * docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, *Re-check this member against
 * Stripe*, *History recording*, *The response boundary*; Testing Plan): a
 * member's Billing and Credits in full, and the re-check of one member against
 * Stripe, proven on the fake Stripe account with the webhook's real route
 * building our records.
 *
 * Proven here:
 *
 *  - the Billing read lists every source with its dispute and whether it gives
 *    access today, every credit purchase with its open dispute, and the
 *    member's check items; the Overview's flags read the same records; no
 *    response carries a forbidden key;
 *  - the payment history and the credit ledger page so every row appears
 *    exactly once, with the total;
 *  - a member re-check finds a purchase with no local record and a missed
 *    invoice credit, and grants both, each with exactly one History row naming
 *    the admin; it touches no other member's records and no coverage mark;
 *  - it refuses an object on the member's customer that belongs to a different
 *    member, and reports it instead;
 *  - an incomplete read repairs nothing and resolves nothing;
 *  - a repair whose History row cannot be written does not commit;
 *  - the routes: start once however often pressed, the status in words at
 *    each state, and a non-admin refused.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import {
  activityFeedTable,
  adminActionsTable,
  adminConfigTable,
  asyncJobsTable,
  creditLedgerTable,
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
import { __endCachedSyncForTests, getVerifiedStripeClient } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __setStripeCheckDepsForTest, STRIPE_CHECK_BRAKE_KEY } from "../lib/stripeCheck/run.js";
import { catalogueInStep } from "./helpers/catalogueInStep.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { __setDisputeNoticeForTest, repairFromStripe } from "../lib/stripeCheck/repair.js";
import { __setStripeCheckAccountForTest } from "../lib/stripeCheck/state.js";
import { MEMBER_STRIPE_CHECK_QUEUE, runMemberStripeCheck } from "../lib/stripeCheck/member.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";

const RUN = randomUUID().slice(0, 6);
const DAY = 86_400;
const userIds: string[] = [];
const accountIds: string[] = [];

/** Keys no admin response may carry, at any depth (adminMemberSupport.test.ts, the response boundary). */
const ADMIN_FORBIDDEN_KEYS = ["passwordHash", "password_hash", "onboardingDraft", "onboarding_draft", "sess", "sid", "tokenHash", "token_hash"];
function forbiddenPaths(body: unknown, path = "$"): string[] {
  if (Array.isArray(body)) return body.flatMap((v, i) => forbiddenPaths(v, `${path}[${i}]`));
  if (body && typeof body === "object") {
    return Object.entries(body as Record<string, unknown>).flatMap(([k, v]) => [
      ...(ADMIN_FORBIDDEN_KEYS.includes(k) ? [`${path}.${k}`] : []),
      ...forbiddenPaths(v, `${path}.${k}`),
    ]);
  }
  return [];
}

describe("Admin → Users, increment 2: Billing, Credits and the member re-check against Stripe", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;
  const accounts: FakeStripeAccount[] = [];

  let brakeBefore: string | null = null;
  before(async () => {
    const { runMigrations } = await import("stripe-replit-sync");
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    app = createApp();
    const [row] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    brakeBefore = row?.value ?? null;
  });

  async function setBrake(n: number): Promise<void> {
    await db.insert(adminConfigTable).values({ key: STRIPE_CHECK_BRAKE_KEY, value: String(n), dataType: "integer", label: "brake", minValue: 0, maxValue: 1000 })
      .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: String(n) } });
    bustConfigCache();
  }

  beforeEach(async () => {
    restoreEnv = clearStripeEnv();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    restores.push(__setStrictModeReaderForTests(async () => false));
    restores.push(__setStripeDriverForTests(fakeStripeDriver));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    const acct = `acct_member_${RUN}_${accountIds.length}`;
    accountIds.push(acct);
    __setStripeCheckAccountForTest(() => acct);
    // No missed events: the member re-check replays nothing, and the health check's comparison is not under test here.
    __setStripeCheckDepsForTest({ catalogue: catalogueInStep, missedEvents: async () => [] });
    __setDisputeNoticeForTest(async () => undefined);
    __setAlertCaptureForTest(() => undefined);
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    __setStripeCheckAccountForTest(null);
    __setStripeCheckDepsForTest(null);
    __setDisputeNoticeForTest(null);
    __setAlertCaptureForTest(null);
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
  });

  after(async () => {
    if (brakeBefore === null) await db.delete(adminConfigTable).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    else await db.update(adminConfigTable).set({ value: brakeBefore }).where(eq(adminConfigTable.key, STRIPE_CHECK_BRAKE_KEY));
    bustConfigCache();
    const eventIds = accounts.flatMap((a) => a.events.map((e) => e.id));
    if (eventIds.length) {
      await db.delete(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, eventIds));
      await db.delete(stripeWebhookAuditTable).where(inArray(stripeWebhookAuditTable.eventId, eventIds));
    }
    if (accountIds.length) {
      await db.delete(stripeCheckItemsTable).where(inArray(stripeCheckItemsTable.accountId, accountIds));
      await db.delete(stripeCheckCoverageTable).where(inArray(stripeCheckCoverageTable.accountId, accountIds));
    }
    await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, MEMBER_STRIPE_CHECK_QUEUE), inArray(asyncJobsTable.dedupeKey, userIds.map((id) => `stripe-check-member:${id}`))));
    if (userIds.length) {
      await db.delete(adminActionsTable).where(inArray(adminActionsTable.subjectMemberId, userIds));
      await db.delete(adminActionsTable).where(inArray(adminActionsTable.actorId, userIds));
      await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, userIds));
      await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
    await db.delete(adminActionsTable).where(and(eq(adminActionsTable.action, "stripe_check_repair"), sql`${adminActionsTable.detail}->>'objectId' LIKE ${`%_fk${RUN}%`}`));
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

  /** A fake account whose objects were made two days ago: no change is still being delivered. */
  function useAccount(daysAgo = 2): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: Math.floor(Date.now() / 1000) - daysAgo * DAY });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }

  async function member(opts: { admin?: boolean } = {}): Promise<{ userId: string; customer: string; sid: string }> {
    const userId = `tamb-${RUN}-${userIds.length}`;
    userIds.push(userId);
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({
      id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: customer, isAdmin: opts.admin ?? false,
      emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
    });
    await acceptCurrentLegal(userId);
    const sid = await createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
    return { userId, customer, sid };
  }

  async function deliver(...events: Stripe.Event[]): Promise<void> {
    for (const event of events) {
      const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
      const res = await request(app).post("/api/stripe/webhook")
        .set("Content-Type", "application/json").set("Stripe-Signature", d.signature).send(d.payload);
      assert.equal(res.status, 200, `delivery of ${event.type}: ${res.status} ${JSON.stringify(res.body)}`);
    }
  }

  const tier = async (userId: string) => (await db.select({ t: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId)))[0]?.t;
  const balance = async (userId: string) => (await db.select({ n: sql<number>`coalesce(sum(${creditLedgerTable.credits}), 0)::int` }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId)))[0]!.n;
  const memberRepairs = (userId: string) => db.select().from(adminActionsTable)
    .where(and(eq(adminActionsTable.subjectMemberId, userId), eq(adminActionsTable.action, "member_stripe_repair")));
  /** Everything a member's money and access rest on, as one comparable value. */
  const recordsOf = async (userId: string) => JSON.stringify({
    sources: await db.select().from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.userId, userId)).orderBy(membershipEntitlementsTable.id),
    ledger: await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId)).orderBy(creditLedgerTable.id),
    history: await db.select({ id: membershipHistoryTable.id }).from(membershipHistoryTable).where(eq(membershipHistoryTable.userId, userId)).orderBy(membershipHistoryTable.id),
    items: await db.select({ id: stripeCheckItemsTable.id, status: stripeCheckItemsTable.status }).from(stripeCheckItemsTable).where(eq(stripeCheckItemsTable.userId, userId)).orderBy(stripeCheckItemsTable.id),
  });

  it("the Billing read lists every source, its dispute and whether it gives access, every purchase and its dispute; the Overview flags agree; nothing forbidden", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const sub = await (async () => { const s = account.subscribe(m.customer, m.userId); await deliver(...s.events); return s; })();
    const pack = account.buyOnce(m.customer, m.userId, "pack");
    await deliver(...pack.events);
    const dispute = account.openDispute(pack.paymentIntent.id);
    await deliver(...dispute.events);

    const res = await request(app).get(`/api/admin/users/${m.userId}/billing`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(forbiddenPaths(res.body), []);
    const source = (res.body.sources as Array<Record<string, unknown>>).find((s) => s["providerRef"] === sub.subscription.id);
    assert.ok(source, JSON.stringify(res.body.sources));
    assert.equal(source!["givesAccess"], true);
    assert.equal(res.body.liveMode, false);
    const purchase = (res.body.purchases.rows as Array<Record<string, unknown>>).find((p) => p["stripePaymentIntentId"] === pack.paymentIntent.id);
    assert.ok(purchase, JSON.stringify(res.body.purchases));
    assert.equal(purchase!["disputeOpen"], true, "the pack's open dispute is shown");

    const one = await request(app).get(`/api/admin/users/${m.userId}`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(one.body.user.disputeOpen, true, "the Overview flags the open dispute");
    assert.equal(one.body.user.inGrace, false);
    assert.equal(one.body.user.stripeCheckOpen, false);

    const missing = await request(app).get(`/api/admin/users/no-such-${RUN}/billing`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(missing.status, 404);
  });

  it("a source recorded in the other Stripe mode is listed and gives no access, as the membership derivation reads it", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    const read = async () => ((await request(app).get(`/api/admin/users/${m.userId}/billing`).set("authorization", `Bearer ${admin.sid}`)).body.sources as Array<Record<string, unknown>>)
      .find((s) => s["providerRef"] === sub.subscription.id)!;
    assert.deepEqual([(await read())["givesAccess"], (await read())["notGivingReason"]], [true, null]);
    // The same subscription, as if recorded in live mode while payments run in test mode.
    await db.update(membershipEntitlementsTable).set({ livemode: true }).where(eq(membershipEntitlementsTable.providerRef, sub.subscription.id));
    const other = await read();
    assert.equal(other["givesAccess"], false, "a source of the other mode gives nothing");
    assert.equal(other["notGivingReason"], "other_mode");
  });

  it("the credit purchases and the check's items page so every record is reachable, each once", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    for (let i = 0; i < 3; i++) { const p = account.buyOnce(m.customer, m.userId, "pack"); await deliver(...p.events); }
    await db.insert(stripeCheckItemsTable).values(Array.from({ length: 5 }, (_, i) => ({
      accountId: accountIds.at(-1)!, livemode: false, objectId: `cs_page_${RUN}_${i}`, kind: "unverifiable" as const, action: "another_action" as const,
      userId: m.userId, sentence: `item ${i}`, status: (i % 2 ? "resolved" : "open") as "open" | "resolved",
    })));
    const all = async (path: string) => {
      const ids: number[] = [];
      let total = -1;
      for (let offset = 0; ; offset += 2) {
        const page = await request(app).get(`/api/admin/users/${m.userId}/billing/${path}?offset=${offset}&limit=2`).set("authorization", `Bearer ${admin.sid}`);
        assert.equal(page.status, 200, JSON.stringify(page.body));
        assert.deepEqual(forbiddenPaths(page.body), []);
        total = page.body.total;
        if (page.body.rows.length === 0) break;
        ids.push(...(page.body.rows as Array<{ id: number }>).map((r) => r.id));
      }
      return { ids, total };
    };
    const purchases = await all("purchases");
    assert.equal(purchases.total, 3);
    assert.equal(new Set(purchases.ids).size, 3, "every purchase once");
    const items = await all("check-items");
    assert.equal(items.total, 5);
    assert.equal(new Set(items.ids).size, 5, "every item once");
    const first = await request(app).get(`/api/admin/users/${m.userId}/billing`).set("authorization", `Bearer ${admin.sid}`);
    assert.deepEqual([first.body.purchases.total, first.body.checkItems.total], [3, 5], "the billing read carries each list's total");
  });

  it("the payment history and the credit ledger page so every row appears exactly once, with the total", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    await db.insert(membershipHistoryTable).values(Array.from({ length: 30 }, (_, i) => ({ userId: m.userId, event: "invoice_paid", amount: i, currency: "usd" })));
    const seen: number[] = [];
    for (let offset = 0; ; offset += 25) {
      const page = await request(app).get(`/api/admin/users/${m.userId}/billing/history?offset=${offset}`).set("authorization", `Bearer ${admin.sid}`);
      assert.equal(page.status, 200);
      assert.equal(page.body.total, 30);
      if (page.body.rows.length === 0) break;
      seen.push(...(page.body.rows as Array<{ id: number }>).map((r) => r.id));
    }
    assert.equal(seen.length, 30);
    assert.equal(new Set(seen).size, 30, "no row twice");

    for (let i = 0; i < 3; i++) {
      const r = await request(app).post(`/api/admin/users/${m.userId}/credits`).set("authorization", `Bearer ${admin.sid}`)
        .send({ credits: i + 1, note: `adjustment ${i}`, requestId: randomUUID() });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    // The verified account's free credit, then the three adjustments: paged two at a time.
    const entries: Array<{ id: number; note: string | null; actorLabel: string | null }> = [];
    let total = -1;
    for (let offset = 0; ; offset += 2) {
      const page = await request(app).get(`/api/admin/users/${m.userId}/credits?limit=2&offset=${offset}`).set("authorization", `Bearer ${admin.sid}`);
      assert.equal(page.status, 200);
      total = page.body.total;
      if (page.body.entries.length === 0) break;
      entries.push(...page.body.entries);
    }
    assert.equal(total, 4, JSON.stringify(entries));
    assert.equal(entries.length, total);
    assert.equal(new Set(entries.map((e) => e.id)).size, total, "no entry twice");
    const adjustments = entries.filter((e) => e.note?.startsWith("adjustment "));
    assert.equal(adjustments.length, 3);
    assert.ok(adjustments.every((e) => e.actorLabel), "who made each adjustment is shown");
  });

  it("a member re-check finds a purchase with no record and a missed invoice credit, grants both with one History row each, and touches no other member and no coverage", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const other = await member();
    const bought = account.subscribe(m.customer, m.userId); // withheld: a membership with no record here, and its invoice's credits
    const pack = account.buyOnce(m.customer, m.userId, "pack"); // withheld: "Stripe charged me and I got nothing"
    const kept = account.buyOnce(other.customer, other.userId, "pack");
    await deliver(...kept.events);
    account.refund(kept.paymentIntent.id); // withheld: the other member's divergence, which this re-check must not touch
    const otherBefore = await recordsOf(other.userId);

    const summary = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    assert.equal(await tier(m.userId), "legendary", "the unrecorded membership gives its access");
    assert.ok((await balance(m.userId)) > FAKE_PACK_CREDITS, `the pack's credits and the invoice's: ${await balance(m.userId)}`);
    assert.ok(summary.repaired.length >= 3, JSON.stringify(summary));
    assert.deepEqual(summary.remaining, [], JSON.stringify(summary));

    const rows = await memberRepairs(m.userId);
    assert.equal(rows.length, summary.repaired.length, "one History row per change");
    assert.ok(rows.every((r) => r.actorId === admin.userId), "each names the admin who started the re-check");
    assert.ok(rows.some((r) => (r.detail as Record<string, unknown>)["objectId"] === pack.session.id), JSON.stringify(rows.map((r) => r.detail)));
    assert.ok(rows.some((r) => (r.detail as Record<string, unknown>)["objectId"] === bought.invoice.id), "the missed invoice credit");

    assert.equal(await recordsOf(other.userId), otherBefore, "the other member's records are untouched");
    assert.deepEqual(await db.select().from(stripeCheckCoverageTable).where(eq(stripeCheckCoverageTable.accountId, accountIds.at(-1)!)), [], "no coverage mark moved");

    // Again: nothing more to do, and nothing written.
    const was = await recordsOf(m.userId);
    const again = await runMemberStripeCheck(m.userId, admin.userId);
    assert.deepEqual(again.repaired, []);
    assert.equal(await recordsOf(m.userId), was);
    assert.equal((await memberRepairs(m.userId)).length, rows.length);
  });

  it("an object on the member's customer that belongs to a different member is reported, never repaired", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const other = await member();
    const theirs = account.subscribe(m.customer, other.userId); // withheld; on m's customer, but written for the other member
    const summary = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    assert.ok(summary.foreign.includes(theirs.subscription.id), JSON.stringify(summary));
    assert.deepEqual(summary.repaired, []);
    assert.equal(await tier(m.userId), "registered");
    assert.equal(await tier(other.userId), "registered");
    assert.deepEqual(await memberRepairs(m.userId), []);

    // The repair itself refuses it for this member, before anything is applied.
    const { client } = await getVerifiedStripeClient();
    const refused = await repairFromStripe(
      { objectId: theirs.subscription.id, kind: "payment_unrecorded", missedDisputeCreations: new Set() },
      { stripe: client, live: false, allowRemoval: true, actor: { kind: "admin", adminId: admin.userId }, expectedUserId: m.userId },
    );
    assert.equal(refused.outcome, "refused", JSON.stringify(refused));
    assert.equal(await tier(other.userId), "registered", "nothing applied");
  });

  it("a removal follows the brake: a limit of 0 holds it for a person; within the limit it applies, recorded as a removal", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    account.advance(60);
    account.cancel(sub.subscription.id); // withheld: our record still gives access
    assert.equal(await tier(m.userId), "legendary");

    await setBrake(0);
    const held = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(held.complete, true, held.incomplete.join("; "));
    assert.equal(held.held.length, 1, JSON.stringify(held));
    assert.deepEqual(held.repaired, []);
    assert.equal(await tier(m.userId), "legendary", "a limit of 0 holds every removal for a person");
    assert.deepEqual(await memberRepairs(m.userId), []);

    await setBrake(5);
    const applied = await runMemberStripeCheck(m.userId, admin.userId);
    assert.deepEqual(applied.repaired.map((r) => r.removed), [true], JSON.stringify(applied));
    assert.equal(await tier(m.userId), "registered", "within the limit the removal applies");
    const rows = await memberRepairs(m.userId);
    assert.equal(rows.length, 1);
    assert.equal((rows[0]!.detail as Record<string, unknown>)["removed"], true, "its History row says it removed access");
  });

  it("an item judged across several objects is never resolved by one member's read", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    // As the account-wide run would have recorded it, keyed on a subscription this re-check reads.
    const [item] = await db.insert(stripeCheckItemsTable).values({
      accountId: accountIds.at(-1)!, livemode: false, objectId: sub.subscription.id, kind: "two_billable_subscriptions",
      action: "another_action", userId: m.userId, sentence: "two memberships billing",
    }).returning({ id: stripeCheckItemsTable.id });
    const summary = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(summary.complete, true, summary.incomplete.join("; "));
    const [after] = await db.select({ status: stripeCheckItemsTable.status }).from(stripeCheckItemsTable).where(eq(stripeCheckItemsTable.id, item!.id));
    assert.equal(after!.status, "open", "only the account-wide read sees every subscription it rests on");
  });

  it("an incomplete read repairs nothing and resolves nothing", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const sub = account.subscribe(m.customer, m.userId);
    await deliver(...sub.events);
    account.advance(60);
    account.cancel(sub.subscription.id); // withheld
    account.buyOnce(m.customer, m.userId, "pack"); // withheld
    account.failNextReads("subscription_list", 1);
    const before = await recordsOf(m.userId);
    const summary = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(summary.complete, false);
    assert.ok(summary.incomplete.length > 0);
    assert.deepEqual(summary.repaired, []);
    assert.equal(summary.resolved, 0);
    assert.equal(await tier(m.userId), "legendary", "Stripe not answering is never Stripe saying it ended");
    const after = JSON.parse(await recordsOf(m.userId)) as Record<string, unknown>;
    const was = JSON.parse(before) as Record<string, unknown>;
    assert.deepEqual([after["sources"], after["ledger"], after["history"]], [was["sources"], was["ledger"], was["history"]], "no money or access row changed");
    assert.deepEqual(await memberRepairs(m.userId), []);
  });

  it("a repair whose History row cannot be written does not commit", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    account.buyOnce(m.customer, m.userId, "pack"); // withheld
    const before = await balance(m.userId);
    // Only the member's History row fails, inside the repair's transaction; the
    // repair's own attempt and outcome rows, written outside it, still succeed.
    const fn = `tamb_fail_${RUN}`;
    await db.execute(sql.raw(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action = 'member_stripe_repair' AND NEW.subject_member_id = '${m.userId}' THEN RAISE EXCEPTION 'forced'; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER ${fn} BEFORE INSERT ON admin_actions FOR EACH ROW EXECUTE FUNCTION ${fn}()`));
    try {
      const summary = await runMemberStripeCheck(m.userId, admin.userId);
      assert.equal(summary.complete, true, summary.incomplete.join("; "));
      assert.deepEqual(summary.repaired, []);
      assert.ok(summary.notRepaired.some((n) => n.outcome === "failed"), JSON.stringify(summary));
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${fn} ON admin_actions`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${fn}()`));
    }
    assert.equal(await balance(m.userId), before, "no credits without their record");
    assert.deepEqual(await memberRepairs(m.userId), []);
    const attempts = (await db.select().from(adminActionsTable).where(eq(adminActionsTable.action, "stripe_check_repair")))
      .filter((r) => r.actorId === admin.userId && (r.detail as Record<string, unknown>)["phase"] === "attempt");
    assert.ok(attempts.length > 0, "the repair was attempted: its failure is the History row's");
    // With the row writable again, the same re-check grants it.
    const again = await runMemberStripeCheck(m.userId, admin.userId);
    assert.equal(again.repaired.length, 1, JSON.stringify(again));
    assert.ok((await balance(m.userId)) > before);
  });

  it("the routes start one re-check however often pressed, say where it stands in words, and refuse a non-admin", async () => {
    useAccount();
    const admin = await member({ admin: true });
    const m = await member();
    const none = await request(app).get(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`);
    assert.deepEqual(none.body, { state: "none" });

    const first = await request(app).post(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal(first.body.alreadyRunning, false);
    assert.equal(first.body.status.state, "queued");
    const second = await request(app).post(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(second.body.alreadyRunning, true);
    assert.equal(second.body.jobId, first.body.jobId);
    const jobs = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.queue, MEMBER_STRIPE_CHECK_QUEUE)).orderBy(desc(asyncJobsTable.id));
    assert.equal(jobs.filter((j) => (j.payload as { memberId?: string }).memberId === m.userId).length, 1);

    await db.update(asyncJobsTable).set({ status: "processing" }).where(eq(asyncJobsTable.id, first.body.jobId));
    assert.equal((await request(app).get(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`)).body.state, "reading");
    const summary = await runMemberStripeCheck(m.userId, admin.userId);
    await db.update(asyncJobsTable).set({ status: "done", result: summary }).where(eq(asyncJobsTable.id, first.body.jobId));
    const done = await request(app).get(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(done.body.state, "done");
    assert.equal(done.body.summary.complete, true);
    assert.deepEqual(forbiddenPaths(done.body), []);
    await db.update(asyncJobsTable).set({ status: "failed", result: null, lastError: "Stripe went away" }).where(eq(asyncJobsTable.id, first.body.jobId));
    const failed = await request(app).get(`/api/admin/users/${m.userId}/stripe-recheck`).set("authorization", `Bearer ${admin.sid}`);
    assert.deepEqual([failed.body.state, failed.body.error], ["failed", "Stripe went away"]);

    for (const [method, path] of [["get", "billing"], ["get", "billing/history"], ["get", "billing/purchases"], ["get", "billing/check-items"], ["get", "stripe-recheck"], ["post", "stripe-recheck"]] as const) {
      const refused = await request(app)[method](`/api/admin/users/${m.userId}/${path}`).set("authorization", `Bearer ${m.sid}`);
      assert.equal(refused.status, 403, `${method} ${path}`);
      const signedOut = await request(app)[method](`/api/admin/users/${m.userId}/${path}`);
      assert.equal(signedOut.status, 401, `${method} ${path} signed out`);
    }
  });
});
