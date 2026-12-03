/**
 * Launch Phase 10, increment 1 (Issue #695; plan
 * `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`, section A): the adverse-event
 * matrix, driven through the REAL webhook route — signature check, the sync
 * library's mirror, and the domain processing — on the fake Stripe account,
 * with no Stripe credential.
 *
 * Provider state and delivery are separate: a scenario changes the fake
 * account at once and returns the events Stripe would create; each test
 * decides which of them reach the route, when, and in what order. Each case
 * states the outcome `membership-entitlements.md` specifies:
 *
 *   - a membership bought at checkout: Legendary, and its month's credits;
 *   - the same delivery twice, and the events in reverse order: the same result;
 *   - a failed renewal: still Legendary inside the 14-day grace, with its
 *     deadline; registered once the grace has passed; Legendary again when paid;
 *   - cancel at period end keeps access; cancel now ends it;
 *   - refunds, by purchase (they follow different rules): a credit pack, half
 *     then the rest, takes back exactly that share of its credits; a
 *     membership invoice's refund takes back its share of that invoice's
 *     credits and leaves access to the subscription; a legacy lifetime
 *     purchase keeps access on a partial refund and loses it on a full one,
 *     also when the refund arrives before the purchase event; each refund
 *     writes membership history once, and a redelivery changes nothing;
 *   - a dispute on a membership payment: access held while open; restored when
 *     won; ended for good when lost;
 *   - processing interrupted, two ways: a Stripe failure while preparing (before
 *     any claim exists), and a failure inside the claim's own transaction after
 *     the claim and the credit grant were written — both leave no claim and no
 *     partial write, are refused for Stripe to retry, and the redelivery
 *     applies the result once;
 *   - a forged signature is refused before anything is written;
 *   - an event that never arrives leaves the stale state, and the payments
 *     health check counts it as missed (the gap increment 4 repairs).
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { eq, inArray, like, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import { membershipHistoryTable, stripeProcessedEventsTable, stripeWebhookAuditTable, activityFeedTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import {
  FAKE_ANNUAL_CREDITS, FAKE_MEMBER_ANNUAL_PRICE_ID, FAKE_MONTHLY_CREDITS, FAKE_PACK_CREDITS, FakeStripeAccount,
} from "../lib/stripeFakeAccount.js";
import { FAKE_ACCOUNT_ID } from "../lib/stripeFakeFixture.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { creditBalance } from "../lib/credits/ledger.js";
import { compareStripeEvents } from "../lib/operationalHealth.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";

const RUN = randomUUID().slice(0, 6);
const DAY = 86_400;
const userIds: string[] = [];

describe("Phase 10: adverse Stripe events through the real webhook route, on the fake account", () => {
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
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
  });

  after(async () => {
    const eventIds = accounts.flatMap((a) => a.events.map((e) => e.id));
    if (eventIds.length) {
      await db.delete(stripeProcessedEventsTable).where(inArray(stripeProcessedEventsTable.eventId, eventIds));
      await db.delete(stripeWebhookAuditTable).where(inArray(stripeWebhookAuditTable.eventId, eventIds));
    }
    if (userIds.length) {
      await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, userIds));
      await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
    // The mirror rows the library wrote for this run's objects (ids carry `_fk<run>`).
    const tables = await db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'stripe' AND column_name = 'id' AND table_name NOT LIKE '\\_%'`);
    for (const { table_name } of tables.rows) {
      try {
        await db.execute(sql.raw(`DELETE FROM stripe."${table_name}" WHERE id LIKE '%\\_fk${RUN}%'`));
      } catch { /* a generated or view column */ }
    }
    await db.execute(sql`DELETE FROM membership_leases WHERE scope LIKE ${`%_fk${RUN}%`}`);
    void like; void FAKE_ACCOUNT_ID;
  });

  function useAccount(opts: { now?: number } = {}): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: opts.now });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }

  /** A signed-up account of ours, its Stripe customer linked, as checkout leaves it. */
  async function member(): Promise<{ userId: string; customer: string }> {
    const userId = `tp10-${RUN}-${userIds.length}`;
    userIds.push(userId);
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({ id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: customer });
    return { userId, customer };
  }

  /** Deliver events to the real route, in the order given; returns each response status. */
  async function deliver(...events: Stripe.Event[]): Promise<number[]> {
    const statuses: number[] = [];
    for (const event of events) {
      const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
      const res = await request(app)
        .post("/api/stripe/webhook")
        .set("Content-Type", "application/json")
        .set("Stripe-Signature", d.signature)
        .send(d.payload);
      statuses.push(res.status);
    }
    return statuses;
  }

  async function state(userId: string) {
    const [u] = await db.select({ tier: usersTable.membershipTier, until: usersTable.membershipValidUntil }).from(usersTable).where(eq(usersTable.id, userId));
    return { tier: u!.tier, until: u!.until, credits: await creditBalance(userId) };
  }

  async function history(userId: string): Promise<string[]> {
    const rows = await db.select({ event: membershipHistoryTable.event }).from(membershipHistoryTable)
      .where(eq(membershipHistoryTable.userId, userId)).orderBy(membershipHistoryTable.id);
    return rows.map((r) => r.event);
  }

  async function claimed(event: Stripe.Event): Promise<boolean> {
    const rows = await db.select().from(stripeProcessedEventsTable).where(eq(stripeProcessedEventsTable.eventId, event.id));
    return rows.length === 1;
  }

  describe("a membership bought at checkout", () => {
    it("grants Legendary and the month's credits, once, whatever the delivery order or repetition", async () => {
      useAccount();
      const a = await member();
      const b = await member();
      const first = account.subscribe(a.customer, a.userId);
      const second = account.subscribe(b.customer, b.userId);

      assert.deepEqual(await deliver(...first.events), first.events.map(() => 200));
      assert.deepEqual(await deliver(...[...second.events].reverse()), second.events.map(() => 200));
      for (const who of [a, b]) {
        const s = await state(who.userId);
        assert.equal(s.tier, "legendary", who.userId);
        assert.equal(s.credits, FAKE_MONTHLY_CREDITS, who.userId);
      }

      // Every delivery again: still 200, nothing moves.
      assert.deepEqual(await deliver(...first.events), first.events.map(() => 200));
      assert.equal((await state(a.userId)).credits, FAKE_MONTHLY_CREDITS);
      for (const e of first.events) assert.ok(await claimed(e), e.type);
    });

    it("an annual membership grants the year's credits at purchase", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId, FAKE_MEMBER_ANNUAL_PRICE_ID);
      await deliver(...bought.events);
      assert.equal((await state(m.userId)).credits, FAKE_ANNUAL_CREDITS);
    });
  });

  describe("a renewal that fails", () => {
    it("keeps access inside the 14-day grace with its deadline, and restores it fully when paid", async () => {
      const now = Math.floor(Date.now() / 1000);
      useAccount({ now: now - 35 * DAY });
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);
      const failed = account.renew(bought.subscription.id, { paid: false }); // at now - 5 days
      assert.deepEqual(await deliver(...failed.events), failed.events.map(() => 200));
      const during = await state(m.userId);
      assert.equal(during.tier, "legendary");
      assert.ok(during.until, "a grace deadline is set");
      const expected = (now - 5 * DAY + 14 * DAY) * 1000;
      assert.ok(Math.abs(during.until!.getTime() - expected) < 2 * DAY * 1000, `deadline ${during.until!.toISOString()}`);
      assert.equal(during.credits, FAKE_MONTHLY_CREDITS, "a failed renewal grants nothing");

      account.now = now;
      const paid = account.payOpenInvoice(failed.invoice.id);
      await deliver(...paid);
      const after = await state(m.userId);
      assert.equal(after.tier, "legendary");
      assert.equal(after.until, null, "an active subscription is indefinite again");
      assert.equal(after.credits, 2 * FAKE_MONTHLY_CREDITS, "the paid renewal grants its month");
    });

    it("ends access once the grace has passed", async () => {
      const now = Math.floor(Date.now() / 1000);
      useAccount({ now: now - 45 * DAY });
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);
      const failed = account.renew(bought.subscription.id, { paid: false }); // at now - 15 days
      await deliver(...failed.events);
      assert.equal((await state(m.userId)).tier, "registered");
    });
  });

  describe("cancellation", () => {
    it("at period end keeps access; immediately ends it", async () => {
      useAccount();
      const a = await member();
      const b = await member();
      const subA = account.subscribe(a.customer, a.userId);
      const subB = account.subscribe(b.customer, b.userId);
      await deliver(...subA.events, ...subB.events);
      await deliver(...account.cancel(subA.subscription.id, { atPeriodEnd: true }));
      await deliver(...account.cancel(subB.subscription.id));
      assert.equal((await state(a.userId)).tier, "legendary");
      assert.equal((await state(b.userId)).tier, "registered");
      assert.equal((await state(b.userId)).credits, FAKE_MONTHLY_CREDITS, "a cancellation takes no credits back");
    });

    it("a cancellation delivered before the purchase events ends in the same place", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      const cancelled = account.cancel(bought.subscription.id);
      await deliver(...cancelled, ...bought.events);
      assert.equal((await state(m.userId)).tier, "registered");
    });
  });

  describe("refunds, by kind of purchase", () => {
    it("a credit pack: half refunded takes exactly half its credits; the rest takes the rest; a redelivery moves nothing", async () => {
      useAccount();
      const m = await member();
      const pack = account.buyOnce(m.customer, m.userId, "pack");
      await deliver(...pack.events);
      assert.equal((await state(m.userId)).credits, FAKE_PACK_CREDITS);

      const halfCents = Math.floor(pack.paymentIntent.amount / 2);
      const half = account.refund(pack.paymentIntent.id, halfCents);
      await deliver(...half.events);
      const takenBack = Math.round((FAKE_PACK_CREDITS * halfCents) / pack.paymentIntent.amount);
      assert.equal((await state(m.userId)).credits, FAKE_PACK_CREDITS - takenBack);

      const rest = account.refund(pack.paymentIntent.id);
      await deliver(...rest.events);
      assert.equal((await state(m.userId)).credits, 0);
      await deliver(...rest.events);
      assert.equal((await state(m.userId)).credits, 0);
      assert.equal((await state(m.userId)).tier, "registered", "a pack never touches membership");
    });

    it("a membership invoice: its share of that invoice's credits comes back, access stays with the subscription, history is written once", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);
      const before = await history(m.userId);
      const pi = account.paymentIntentOfInvoice(bought.invoice.id);
      const amount = bought.invoice.amount_paid;

      const halfCents = Math.floor(amount / 2);
      const half = account.refund(pi, halfCents);
      await deliver(...half.events);
      const afterHalf = await state(m.userId);
      assert.equal(afterHalf.credits, FAKE_MONTHLY_CREDITS - Math.round((FAKE_MONTHLY_CREDITS * halfCents) / amount));
      assert.equal(afterHalf.tier, "legendary", "a refund on an invoice does not end the subscription");
      assert.equal(afterHalf.until, null);
      const afterHalfHistory = await history(m.userId);
      assert.deepEqual(afterHalfHistory.slice(before.length), ["refund"]);

      await deliver(...half.events);
      assert.equal((await state(m.userId)).credits, afterHalf.credits, "a redelivery takes nothing more");
      assert.equal((await history(m.userId)).length, afterHalfHistory.length, "a redelivery writes no history");

      const rest = account.refund(pi);
      await deliver(...rest.events);
      const afterAll = await state(m.userId);
      assert.equal(afterAll.credits, 0);
      assert.equal(afterAll.tier, "legendary", "access follows the subscription, which Stripe still reports active");
    });

    it("a legacy lifetime purchase: a partial refund keeps access; a full refund ends it; history once each", async () => {
      useAccount();
      const m = await member();
      const lifetime = account.buyOnce(m.customer, m.userId, "lifetime");
      await deliver(...lifetime.events);
      const bought = await state(m.userId);
      assert.equal(bought.tier, "legendary");
      assert.equal(bought.until, null, "lifetime is indefinite");
      assert.equal(bought.credits, 0, "lifetime grants no credits");
      const before = (await history(m.userId)).length;

      const partial = account.refund(lifetime.paymentIntent.id, 100);
      await deliver(...partial.events);
      assert.equal((await state(m.userId)).tier, "legendary", "a partial refund does not revoke");
      const afterPartial = (await history(m.userId)).length;
      assert.ok(afterPartial > before, "the partial refund is recorded");

      const rest = account.refund(lifetime.paymentIntent.id);
      await deliver(...rest.events);
      assert.equal((await state(m.userId)).tier, "registered", "a full refund revokes");
      const afterFull = (await history(m.userId)).length;
      assert.ok(afterFull > afterPartial, "the full refund is recorded");

      await deliver(...rest.events);
      assert.equal((await state(m.userId)).tier, "registered");
      assert.equal((await history(m.userId)).length, afterFull, "a redelivery writes no history");
    });

    it("a lifetime refund that overtakes its checkout is refused for Stripe's retry, and the retry ends the access", async () => {
      // Stripe does not order deliveries. A refund arriving before the purchase
      // it refunds cannot be settled yet (`hasOneTimeCheckoutOrigin`), so it is
      // refused unclaimed; the checkout then grants; Stripe's retry of the
      // refund revokes. The window between the two is the existing design.
      useAccount();
      const m = await member();
      const lifetime = account.buyOnce(m.customer, m.userId, "lifetime");
      const refunded = account.refund(lifetime.paymentIntent.id);
      const chargeRefunded = refunded.events.find((e) => e.type === "charge.refunded")!;
      assert.deepEqual(await deliver(chargeRefunded), [400], "the early refund is refused, not settled");
      assert.equal(await claimed(chargeRefunded), false);
      await deliver(...lifetime.events);
      assert.equal((await state(m.userId)).tier, "legendary", "the checkout grants");
      assert.deepEqual(await deliver(chargeRefunded), [200], "Stripe's retry");
      assert.equal((await state(m.userId)).tier, "registered", "and revokes");
    });
  });

  describe("a dispute on a membership payment", () => {
    for (const outcome of ["won", "lost"] as const) {
      it(`holds access while open, and when ${outcome} ${outcome === "won" ? "restores it" : "ends it for good"}`, async () => {
        useAccount();
        const m = await member();
        const bought = account.subscribe(m.customer, m.userId);
        await deliver(...bought.events);
        const pi = account.paymentIntentOfInvoice(bought.invoice.id);
        const opened = account.openDispute(pi);
        await deliver(...opened.events);
        assert.equal((await state(m.userId)).tier, "registered", "an open dispute holds access");

        await deliver(...account.closeDispute(opened.dispute.id, outcome));
        assert.equal((await state(m.userId)).tier, outcome === "won" ? "legendary" : "registered");

        if (outcome === "lost") {
          // A later event reporting the subscription active cannot undo a lost dispute.
          const renewed = account.renew(bought.subscription.id, { paid: true });
          await deliver(...renewed.events);
          assert.equal((await state(m.userId)).tier, "registered");
        }
      });
    }
  });

  describe("interrupted processing", () => {
    it("a failure inside the claim's transaction, after the claim and the credit grant are written, rolls all of it back; the redelivery applies once", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);
      const renewal = account.renew(bought.subscription.id, { paid: true });
      const paid = renewal.events.find((e) => e.type === "invoice.paid")!;
      const marker = `phase10 injected failure ${RUN}`;

      // History is the last write in the claim's transaction (applyDomainEvent:
      // the entitlement, then the credits, then history), so failing it fails
      // the transaction after the claim and the grant were written. Scoped to
      // this test's member, and removed before the redelivery.
      const fn = `p10_fail_${RUN}`;
      await db.execute(sql.raw(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.user_id = '${m.userId}' THEN RAISE EXCEPTION '${marker}'; END IF; RETURN NEW; END $$`));
      await db.execute(sql.raw(`CREATE TRIGGER ${fn} BEFORE INSERT ON membership_history FOR EACH ROW EXECUTE FUNCTION ${fn}()`));
      try {
        assert.deepEqual(await deliver(paid), [400]);
      } finally {
        await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${fn} ON membership_history`));
        await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${fn}()`));
      }
      const audit = await db.execute<{ state: string; detail: string | null }>(sql`
        SELECT state, detail FROM stripe_webhook_audit WHERE event_id = ${paid.id} ORDER BY id`);
      // The audit keeps the failing statement (cut at 400 characters): this
      // member's `invoice_paid` history insert, the last write inside the claim's transaction.
      assert.ok(audit.rows.some((r) => r.state === "failed"
        && (r.detail ?? "").includes('insert into "membership_history"') && (r.detail ?? "").includes(`${m.userId},invoice_paid`)),
        `the failure was the injected one, inside the transaction: ${JSON.stringify(audit.rows)}`);
      assert.equal(await claimed(paid), false, "the claim rolled back with the failure");
      assert.equal((await state(m.userId)).credits, FAKE_MONTHLY_CREDITS, "the renewal's credits rolled back");

      assert.deepEqual(await deliver(paid), [200]);
      assert.equal((await state(m.userId)).credits, 2 * FAKE_MONTHLY_CREDITS);
      assert.deepEqual(await deliver(paid), [200]);
      assert.equal((await state(m.userId)).credits, 2 * FAKE_MONTHLY_CREDITS, "applied once");
    });

    it("a Stripe failure mid-processing claims nothing and is refused for retry; the redelivery succeeds", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      const subscriptionCreated = bought.events.find((e) => e.type === "customer.subscription.created")!;
      account.failNextReads("subscription");
      assert.deepEqual(await deliver(subscriptionCreated), [400]);
      assert.equal(await claimed(subscriptionCreated), false, "no claim survives a failed processing");
      assert.equal((await state(m.userId)).tier, "registered");

      assert.deepEqual(await deliver(subscriptionCreated), [200]);
      assert.equal(await claimed(subscriptionCreated), true);
      assert.equal((await state(m.userId)).tier, "legendary");
    });
  });

  describe("authenticity", () => {
    it("a delivery signed with another secret is refused before anything is written", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      const forged = account.deliver(bought.events[0]!, "whsec_not_ours");
      const res = await request(app).post("/api/stripe/webhook").set("Content-Type", "application/json")
        .set("Stripe-Signature", forged.signature).send(forged.payload);
      assert.equal(res.status, 400);
      assert.equal(await claimed(bought.events[0]!), false);
      assert.equal((await state(m.userId)).tier, "registered");
    });
  });

  describe("an event that never arrives", () => {
    it("leaves the stale state, and the payments health check counts it as missed", async () => {
      const now = Math.floor(Date.now() / 1000);
      useAccount({ now: now - 2 * DAY });
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);
      const cancelled = account.cancel(bought.subscription.id); // never delivered
      assert.equal((await state(m.userId)).tier, "legendary", "nothing told us");

      const comparison = await compareStripeEvents({
        stripe: async () => (await import("../lib/stripeClient.js")).getUncachableStripeClient(),
        supportedTypes: async () => [...new Set(account.events.map((e) => e.type))],
        db,
        now: new Date(now * 1000),
      });
      assert.equal(comparison.status === "unjudgeable" ? comparison.reason : "judged", "judged");
      if (comparison.status !== "unjudgeable") {
        assert.ok(comparison.missing.some((e) => e.id === cancelled[0]!.id), JSON.stringify(comparison));
      }
    });
  });
});
