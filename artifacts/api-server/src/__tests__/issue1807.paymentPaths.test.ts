/**
 * Issue #1807: the payment paths PR #287's UAT (and PR #600's and #602's)
 * promised and nothing checked, driven through the REAL routes — webhook,
 * checkout, cancel, reactivate, switch preview and switch, payment history and
 * the admin Refunds & Disputes list — on the fake Stripe account, with no
 * credential. Each `describe` names the UAT step it settles.
 *
 * The fake answers Stripe's reads and records the events Stripe would create;
 * it refuses the payment mutations the application makes (`subscriptions.update`,
 * `invoices.createPreview`). This file lays a small double over it for those two
 * calls only (`withMutations`, below), applying each change to the fake
 * account's subscription as Stripe would, so the route's own re-retrieve and
 * local refresh run unchanged. The double computes a plan switch's proration
 * from the parameters it is SENT, so a route that previewed one change and
 * charged another would disagree with itself here.
 *
 * Emails: the test runner sets a `re_test_` Resend key, so `sendEmail` logs
 * "[email] test key detected" with its recipient and subject instead of
 * enqueueing. That log line is the send, counted per recipient.
 */
import { describe, it, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import {
  activityFeedTable,
  adminConfigTable,
  membershipHistoryTable,
  stripeCheckoutRequestLedgerTable,
  stripeProcessedEventsTable,
  stripeWebhookAuditTable,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { logger } from "../lib/logger.js";
import { CODE_SETTINGS } from "../lib/codeSettings.js";
import type { StripeApi } from "../lib/stripeApi.js";
import type { StripeDriver } from "../lib/stripeDriverTypes.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeLiveModeForTests, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import {
  FAKE_MEMBER_ANNUAL_PRICE_ID,
  FAKE_MEMBER_MONTHLY_PRICE_ID,
  FakeStripeAccount,
} from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests, invalidateStripeSync } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { clearStripeEnv, setStoredMode } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { applyAdminGrant, recomputeMembership, writeAdminRevocation } from "../lib/membershipSources.js";
import { authorizeAdminGrant } from "../lib/entitlementVerification.js";

const RUN = randomUUID().slice(0, 6);
const userIds: string[] = [];
const accounts: FakeStripeAccount[] = [];

// ── The mutation double ─────────────────────────────────────────────────────

/** What the application sent to each mutation, in order. */
interface Sent { call: "subscriptions.update" | "invoices.createPreview"; params: Record<string, unknown> }

/** The price a subscription item is moved to, product expanded as the fake's own subscriptions carry it. */
function expandedPrice(account: FakeStripeAccount, priceId: string): Stripe.Price {
  const price = account.prices.get(priceId);
  if (!price) throw new Error(`the double has no price ${priceId}`);
  const productId = typeof price.product === "string" ? price.product : price.product.id;
  return { ...price, product: account.products.get(productId) ?? price.product } as Stripe.Price;
}

/**
 * Stripe's proration for moving `item` to `targetPriceId` now: the target's
 * full price, less the unused share of what the current period paid. Computed
 * from the request, so a preview and a switch agree only when they were sent
 * the same change.
 */
function prorate(account: FakeStripeAccount, item: Stripe.SubscriptionItem, targetPriceId: string, behavior: unknown) {
  const target = expandedPrice(account, targetPriceId);
  const unitNow = item.price.unit_amount ?? 0;
  const period = item.current_period_end - item.current_period_start;
  const unused = Math.round((unitNow * Math.max(0, item.current_period_end - account.now)) / period);
  const lines = behavior === "create_prorations"
    ? [
        { description: "Unused time on Legendary monthly", amount: -unused },
        { description: "Remaining time on Legendary annual", amount: target.unit_amount ?? 0 },
      ]
    : [{ description: "Legendary annual", amount: target.unit_amount ?? 0 }];
  return { lines, amountDue: lines.reduce((sum, l) => sum + l.amount, 0) };
}

/** The sub-item a request names, refusing anything else so a test cannot pass on a request it did not mean. */
function itemNamed(sub: Stripe.Subscription, items: unknown): { item: Stripe.SubscriptionItem; price: string } {
  const [only, ...rest] = (items ?? []) as Array<{ id?: string; price?: string }>;
  if (!only || rest.length || !only.price) throw new Error(`the double expects one item with a price: ${JSON.stringify(items)}`);
  const item = sub.items.data.find((i) => i.id === only.id);
  if (!item) throw new Error(`no item ${only.id} on ${sub.id}`);
  return { item, price: only.price };
}

/** What the double records beside the account: what each switch charged, the events Stripe emitted, a test's hook. */
interface DoubleState {
  sent: Sent[];
  /** The proration each subscription's switch charged, by subscription id. */
  charged: Map<string, number>;
  /** `customer.subscription.updated` for each change, as Stripe emits it; delivery is the test's. */
  events: Stripe.Event[];
  /** Runs once Stripe has accepted an update, before the route's own re-read. */
  afterUpdate?: () => void;
}

/** The fake's client, with the two mutations the routes make answered against `account`. */
function withMutations(base: StripeApi, account: () => FakeStripeAccount, state: DoubleState): StripeApi {
  const { sent, charged } = state;
  const overrides: Record<string, Record<string, unknown>> = {
    subscriptions: {
      update: async (id: string, params: Record<string, unknown>) => {
        sent.push({ call: "subscriptions.update", params });
        const a = account();
        const sub = a.subscriptions.get(id);
        if (!sub) throw Object.assign(new Error(`No such subscription: '${id}'`), { type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 });
        if ("cancel_at_period_end" in params) {
          const on = params.cancel_at_period_end === true;
          Object.assign(sub, { cancel_at_period_end: on, cancel_at: on ? sub.items.data[0]!.current_period_end : null, canceled_at: on ? a.now : null });
        }
        if (params.items) {
          const { item, price } = itemNamed(sub, params.items);
          charged.set(id, prorate(a, item, price, params.proration_behavior).amountDue);
          const target = expandedPrice(a, price);
          const length = target.recurring?.interval === "year" ? 365 * 86_400 : 30 * 86_400;
          Object.assign(item, { price: target, current_period_start: a.now, current_period_end: a.now + length });
        }
        if (params.metadata) sub.metadata = { ...sub.metadata, ...(params.metadata as Record<string, string>) };
        const emit = (a as unknown as { emit(type: string, object: unknown): Stripe.Event }).emit.bind(a);
        state.events.push(emit("customer.subscription.updated", sub));
        state.afterUpdate?.();
        return structuredClone(sub);
      },
    },
    invoices: {
      createPreview: async (params: Record<string, unknown>) => {
        sent.push({ call: "invoices.createPreview", params });
        const a = account();
        const sub = a.subscriptions.get(String(params.subscription));
        if (!sub) throw new Error(`no subscription ${String(params.subscription)}`);
        const details = params.subscription_details as { items?: unknown; proration_behavior?: unknown } | undefined;
        const { item, price } = itemNamed(sub, details?.items);
        const { lines, amountDue } = prorate(a, item, price, details?.proration_behavior);
        return { amount_due: amountDue, currency: "usd", lines: { data: lines } };
      },
    },
  };
  return new Proxy(base, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      const own = typeof prop === "string" ? overrides[prop] : undefined;
      if (!own) return value;
      return new Proxy(value as object, {
        get: (inner, p, r) => (typeof p === "string" && p in own ? own[p] : Reflect.get(inner, p, r)),
      });
    },
  }) as StripeApi;
}

// ── The suite ───────────────────────────────────────────────────────────────

describe("Issue #1807: payment paths UAT promised, through the real routes on the fake Stripe account", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let storedMode: string | undefined;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;
  let double: DoubleState;
  let sent: Sent[] = [];
  let charged = new Map<string, number>();

  before(async () => {
    const { runMigrations } = await import("stripe-replit-sync");
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    app = createApp();
    const [row] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, "stripe_live_mode"));
    storedMode = row?.value ?? undefined;
  });

  beforeEach(async () => {
    restoreEnv = clearStripeEnv();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    double = { sent: [], charged: new Map(), events: [] };
    ({ sent, charged } = double);
    const driver: StripeDriver = {
      ...fakeStripeDriver,
      createClient: (key) => withMutations(fakeStripeDriver.createClient(key), () => account, double),
    };
    restores.push(__setStrictModeReaderForTests(async () => false));
    restores.push(__setStripeDriverForTests(driver));
    restores.push(__setFakeLiveModeForTests(true));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    await setStoredMode(false);
  });

  afterEach(async () => {
    mock.restoreAll();
    __setFakeStripeAccountForTests(null);
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    await setStoredMode(storedMode === "true");
    invalidateStripeSync();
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
      await db.delete(stripeCheckoutRequestLedgerTable).where(inArray(stripeCheckoutRequestLedgerTable.userId, userIds));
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
  });

  function useAccount(opts: { now?: number } = {}): FakeStripeAccount {
    account = new FakeStripeAccount({ run: RUN + String(accounts.length), now: opts.now });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
    return account;
  }

  /** An account of ours with its Stripe customer linked and a session, as checkout leaves it. */
  async function member(opts: { admin?: boolean; buyer?: boolean } = {}): Promise<{ userId: string; customer: string; email: string; sid: string }> {
    const userId = `t1807-${RUN}-${userIds.length}`;
    userIds.push(userId);
    const email = `${userId}@test.local`;
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({
      id: userId, email, membershipTier: "registered", stripeCustomerId: customer,
      ...(opts.admin ? { isAdmin: true, disputeNotifications: true } : {}),
      ...(opts.buyer ? { emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", mayTestPurchase: true } : {}),
    });
    if (opts.buyer) {
      // A buyer who may pay: verified, onboarded, terms accepted, an allowed tester (Issue #1604).
      await acceptCurrentLegal(userId);
      await joinBySeedInvite(userId);
    }
    const sid = await createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t", isAdmin: opts.admin ?? false }, userId);
    return { userId, customer, email, sid };
  }

  async function deliver(...events: Stripe.Event[]): Promise<number[]> {
    const statuses: number[] = [];
    for (const event of events) {
      const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
      const res = await request(app).post("/api/stripe/webhook").set("Content-Type", "application/json").set("Stripe-Signature", d.signature).send(d.payload);
      statuses.push(res.status);
    }
    return statuses;
  }

  async function tier(userId: string): Promise<string> {
    const [u] = await db.select({ tier: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId));
    return u!.tier;
  }

  /** A Legendary monthly member, subscribed through the webhook as a real purchase lands. */
  async function monthlyMember(opts: { now?: number } = {}) {
    useAccount(opts);
    // A paying member has passed the account checks a purchase needs.
    const m = await member({ buyer: true });
    const bought = account.subscribe(m.customer, m.userId, FAKE_MEMBER_MONTHLY_PRICE_ID);
    assert.deepEqual(await deliver(...bought.events), bought.events.map(() => 200), "the purchase lands");
    assert.equal(await tier(m.userId), "legendary");
    return { ...m, subscriptionId: bought.subscription.id };
  }

  const get = (path: string, sid: string) => request(app).get(`/api${path}`).set("authorization", `Bearer ${sid}`);
  const post = (path: string, sid: string, body: object = {}) => request(app).post(`/api${path}`).set("authorization", `Bearer ${sid}`).send(body);

  /** Every email `sendEmail` was asked to send, as the test runner's suppressed-send log records it. */
  function emailsSent(): () => Array<{ to: string; subject: string }> {
    const info = mock.method(logger, "info");
    return () => info.mock.calls
      .filter((c) => typeof c.arguments[1] === "string" && (c.arguments[1] as string).startsWith("[email] test key detected"))
      .map((c) => c.arguments[0] as { to: string; subject: string });
  }

  /** Fire-and-forget sends settle after the response; wait until the count stops being short. */
  async function settled<T>(read: () => T[], atLeast: number): Promise<T[]> {
    for (let i = 0; i < 50 && read().length < atLeast; i++) await new Promise((r) => setTimeout(r, 20));
    // And a further beat, so a duplicate sent just after the first is counted too.
    await new Promise((r) => setTimeout(r, 150));
    return read();
  }

  describe("PR287 T13: a full refund that ends access emails the member once", () => {
    it("sends the access-revoked email to the member exactly once, and a redelivery sends no second", async () => {
      useAccount();
      const m = await member();
      const lifetime = account.buyOnce(m.customer, m.userId, "lifetime");
      await deliver(...lifetime.events);
      assert.equal(await tier(m.userId), "legendary");

      const sends = emailsSent();
      const toMember = () => sends().filter((e) => e.to === m.email);
      const refund = account.refund(lifetime.paymentIntent.id);
      assert.deepEqual(await deliver(...refund.events), refund.events.map(() => 200));
      assert.equal(await tier(m.userId), "registered", "the full refund ends access");

      const first = await settled(toMember, 1);
      assert.equal(first.length, 1, `one email to the member: ${JSON.stringify(first)}`);
      assert.equal(first[0]!.subject, "Your Overhype.me Legendary access has ended");

      await deliver(...refund.events);
      assert.equal((await settled(toMember, 2)).length, 1, "a redelivered refund sends no second email");
    });

    it("a partial refund, which keeps access, sends the member nothing", async () => {
      useAccount();
      const m = await member();
      const lifetime = account.buyOnce(m.customer, m.userId, "lifetime");
      await deliver(...lifetime.events);
      const sends = emailsSent();
      await deliver(...account.refund(lifetime.paymentIntent.id, 100).events);
      assert.equal(await tier(m.userId), "legendary");
      assert.deepEqual(await settled(() => sends().filter((e) => e.to === m.email), 1), []);
    });
  });

  describe("PR287 T19: a dispute webhook raises the admin alert once", () => {
    it("emails an admin who takes dispute alerts exactly once, and a redelivery does not re-alert", async () => {
      // Test-mode alerts are off in production's settings; this account is test
      // mode, so the setting is turned on for the test, as an operator would.
      const settings = CODE_SETTINGS as { stripeNotifyTestModeAlerts: boolean };
      const was = settings.stripeNotifyTestModeAlerts;
      settings.stripeNotifyTestModeAlerts = true;
      restores.push(() => { settings.stripeNotifyTestModeAlerts = was; });

      useAccount();
      const admin = await member({ admin: true });
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId);
      await deliver(...bought.events);

      const sends = emailsSent();
      const toAdmin = () => sends().filter((e) => e.to === admin.email);
      const opened = account.openDispute(account.paymentIntentOfInvoice(bought.invoice.id));
      assert.deepEqual(await deliver(...opened.events), [200]);

      const alerts = await settled(toAdmin, 1);
      assert.equal(alerts.length, 1, `one alert to the admin: ${JSON.stringify(alerts)}`);
      assert.match(alerts[0]!.subject, /URGENT: Stripe dispute opened/);
      assert.equal(sends().filter((e) => e.to === m.email && /dispute/i.test(e.subject)).length, 0, "the alert goes to admins, not the member");

      await deliver(...opened.events);
      assert.equal((await settled(toAdmin, 2)).length, 1, "a redelivered dispute does not alert again");
    });
  });

  describe("PR287 T35: a partial refund is listed as its own kind in Refunds & Disputes, and keeps access", () => {
    it("lists the partial refund as `partial_refund` under its own filter, while the member stays Legendary", async () => {
      useAccount();
      const admin = await member({ admin: true });
      const m = await member();
      const lifetime = account.buyOnce(m.customer, m.userId, "lifetime");
      await deliver(...lifetime.events);
      await deliver(...account.refund(lifetime.paymentIntent.id, 100).events);
      assert.equal(await tier(m.userId), "legendary", "a partial refund does not end access");

      const all = await get(`/admin/refunds-disputes?search=${m.userId}`, admin.sid);
      assert.equal(all.status, 200, JSON.stringify(all.body));
      const rows = (all.body.rows as Array<{ userId: string; event: string; amount: number | null }>).filter((r) => r.userId === m.userId);
      assert.deepEqual(rows.map((r) => r.event), ["partial_refund"], "one row, labelled partial, not a full refund");
      assert.equal(rows[0]!.amount, 100);

      const filtered = await get(`/admin/refunds-disputes?event=partial_refund&search=${m.userId}`, admin.sid);
      assert.deepEqual((filtered.body.rows as Array<{ userId: string }>).map((r) => r.userId), [m.userId]);
      const refundsOnly = await get(`/admin/refunds-disputes?event=refund&search=${m.userId}`, admin.sid);
      assert.deepEqual(refundsOnly.body.rows, [], "the Refunds filter does not count it as a full refund");
    });
  });

  describe("PR287 R2: a checkout for a price that is not a membership plan is refused", () => {
    it("refuses with 'Invalid price: not a membership plan' and creates no Checkout Session, customer or ledger row", async () => {
      useAccount();
      // A recurring price on a product without the membership tag: the shared
      // account's other subscriptions look like this.
      const productId = `prod_fk${RUN}_other`;
      const priceId = `price_fk${RUN}_other_monthly`;
      account.products.set(productId, { id: productId, object: "product", active: true, metadata: {}, name: "Something else" } as unknown as Stripe.Product);
      account.prices.set(priceId, {
        ...account.prices.get(FAKE_MEMBER_MONTHLY_PRICE_ID)!, id: priceId, product: productId,
      } as Stripe.Price);
      const buyer = await member({ buyer: true });
      await db.update(usersTable).set({ stripeCustomerId: null }).where(eq(usersTable.id, buyer.userId));
      const sessionsBefore = account.sessions.size;
      const customersBefore = account.customers.size;

      const res = await post("/stripe/checkout", buyer.sid, { priceId, clientRequestId: randomUUID() });
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.deepEqual(res.body, { error: "Invalid price: not a membership plan" });
      assert.equal(account.sessions.size, sessionsBefore, "no Checkout Session");
      assert.equal(account.customers.size, customersBefore, "no Stripe customer");
      const ledger = await db.select().from(stripeCheckoutRequestLedgerTable).where(eq(stripeCheckoutRequestLedgerTable.userId, buyer.userId));
      assert.deepEqual(ledger, [], "no ledger row");

      // The control: the membership price from the same buyer gets past this
      // refusal, to session creation, which hands out a form.
      const ok = await post("/stripe/checkout", buyer.sid, { priceId: FAKE_MEMBER_MONTHLY_PRICE_ID, clientRequestId: randomUUID() });
      assert.equal(ok.status, 200, `the membership price passes the gate: ${ok.status} ${JSON.stringify(ok.body)}`);
      assert.equal(ok.body.state, "open");
    });
  });

  describe("PR287 R3, R4 and PR600 R3: cancel sets cancel-at-period-end, and reactivate clears it", () => {
    it("cancel asks Stripe for cancel-at-period-end, the member's subscription reads it, access stays; reactivate clears it", async () => {
      const m = await monthlyMember();

      const cancelled = await post("/stripe/subscription/cancel", m.sid, { subscriptionId: m.subscriptionId, lifetimeAssured: false });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
      assert.deepEqual(sent.map((s) => [s.call, s.params]), [["subscriptions.update", { cancel_at_period_end: true }]]);
      assert.equal(cancelled.body.subscription.cancel_at_period_end, true);
      assert.equal(cancelled.body.localStateStale, undefined, "the local row caught up in the request");
      assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, true, "Stripe holds the change");

      const read = await get("/stripe/subscription", m.sid);
      assert.equal(read.body.appSubscription.cancelAtPeriodEnd, true, "what the Membership card reads to show the cancellation");
      assert.equal(read.body.appSubscription.stripeSubscriptionId, m.subscriptionId);
      assert.equal(await tier(m.userId), "legendary", "access runs to the period end");

      const reactivated = await post("/stripe/subscription/reactivate", m.sid, { subscriptionId: m.subscriptionId });
      assert.equal(reactivated.status, 200, JSON.stringify(reactivated.body));
      assert.deepEqual(sent[1], { call: "subscriptions.update", params: { cancel_at_period_end: false } });
      assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, false);
      assert.equal((await get("/stripe/subscription", m.sid)).body.appSubscription.cancelAtPeriodEnd, false);

      const again = await post("/stripe/subscription/reactivate", m.sid, { subscriptionId: m.subscriptionId });
      assert.equal(again.status, 400, "a subscription not set to cancel has nothing to reactivate");
      assert.deepEqual(again.body, { error: "Subscription is not set to cancel" });
      assert.equal(sent.length, 2, "and nothing more was sent to Stripe");
    });
  });

  describe("Phase 17 increment 6c: membership history and the Activity it tells", () => {
    it("records set to end and ending undone once each, and the pass tells started, renewed, set to end, ending undone and ended once", async () => {
      const startedAt = new Date(Date.now() - 1000);
      const m = await monthlyMember();
      assert.equal((await post("/stripe/subscription/cancel", m.sid, { subscriptionId: m.subscriptionId, lifetimeAssured: false })).status, 200);
      assert.equal((await post("/stripe/subscription/reactivate", m.sid, { subscriptionId: m.subscriptionId })).status, 200);
      // Stripe's own echoes of the two changes arrive later: the flag they carry is already stored, so nothing more.
      await deliver(...double.events);
      const renewal = account.renew(m.subscriptionId, { paid: true });
      await deliver(...renewal.events);
      await deliver(...account.cancel(m.subscriptionId));

      const history = (await db.select({ event: membershipHistoryTable.event }).from(membershipHistoryTable)
        .where(eq(membershipHistoryTable.userId, m.userId)).orderBy(membershipHistoryTable.id)).map((h) => h.event);
      const count = (e: string) => history.filter((h) => h === e).length;
      assert.equal(count("subscription_set_to_end"), 1, JSON.stringify(history));
      assert.equal(count("subscription_end_undone"), 1, JSON.stringify(history));
      assert.ok(history.indexOf("subscription_set_to_end") < history.indexOf("subscription_end_undone"));
      assert.equal(count("invoice_paid"), 2, "the first invoice and the renewal");
      assert.equal(count("subscription_cancelled"), 1);
      assert.deepEqual(await db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, m.userId)), [],
        "no payment transaction wrote an entry");

      const { recordSpan } = await import("../lib/activityPass.js");
      // This member's rows only: other suites run beside this one in the same database.
      const span = { from: startedAt, to: new Date(Date.now() + 1000), users: [m.userId] };
      await recordSpan(span);
      await recordSpan(span);
      const told = (await db.select({ kind: activityFeedTable.actionType }).from(activityFeedTable)
        .where(eq(activityFeedTable.userId, m.userId))).map((e) => e.kind).filter((k) => k.startsWith("membership_")).sort();
      assert.deepEqual(told, ["membership_ended", "membership_ending_undone", "membership_renewed", "membership_set_to_end", "membership_started"],
        "each once: the first invoice is the start, not a renewal, and a second run writes nothing");
    });
  });

  describe("PR287 T29: a member whose payment is failing can cancel", () => {
    it("a past-due member inside the grace window cancels at period end", async () => {
      const now = Math.floor(Date.now() / 1000);
      const m = await monthlyMember({ now: now - 35 * 86_400 });
      const failed = account.renew(m.subscriptionId, { paid: false });
      await deliver(...failed.events);
      account.now = now;
      assert.equal(account.subscriptions.get(m.subscriptionId)!.status, "past_due");
      assert.equal(await tier(m.userId), "legendary", "still inside the 14-day grace");

      const res = await post("/stripe/subscription/cancel", m.sid, { subscriptionId: m.subscriptionId, lifetimeAssured: false });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(sent.map((s) => s.params), [{ cancel_at_period_end: true }]);
      assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, true);
      assert.equal((await get("/stripe/subscription", m.sid)).body.appSubscription.cancelAtPeriodEnd, true);
    });
  });

  describe("PR600 T3 and T4: the Switch to Annual preview reconciles with the switch, which completes", () => {
    it("previews the proration, switches with the same change, charges what was previewed, and the plan reads annual", async () => {
      const m = await monthlyMember();
      account.now += 10 * 86_400; // ten days into the month

      const preview = await get(`/stripe/subscription/switch-preview?targetPriceId=${FAKE_MEMBER_ANNUAL_PRICE_ID}&subscriptionId=${m.subscriptionId}`, m.sid);
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      const lines = preview.body.lines as Array<{ description: string; amount: number }>;
      assert.ok(lines.some((l) => l.amount < 0), "the unused monthly time is credited");
      assert.equal(preview.body.amountDue, lines.reduce((s, l) => s + l.amount, 0), "the lines add up to what is due");
      assert.equal(preview.body.currency, "usd");

      const switched = await post("/stripe/subscription/switch-plan", m.sid, { targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, subscriptionId: m.subscriptionId });
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      assert.equal(charged.get(m.subscriptionId), preview.body.amountDue, "the switch charges what the preview showed");

      const [previewSent, updateSent] = sent;
      const previewed = previewSent!.params.subscription_details as { items: unknown; proration_behavior: unknown };
      assert.deepEqual(updateSent!.params.items, previewed.items, "the switch moves the item the preview priced");
      assert.equal(updateSent!.params.proration_behavior, previewed.proration_behavior);

      // Completed: the switch landed locally in the request, so no "not yet synced" notice is owed.
      assert.equal(switched.body.localStateStale, undefined);
      const read = await get("/stripe/subscription", m.sid);
      assert.equal(read.body.appSubscription.plan, "annual", "the Membership card's settled state");
      assert.equal(await tier(m.userId), "legendary");
    });

    it("when our records cannot catch up in the request, the switch succeeds, says so, and Stripe's event settles it", async () => {
      const m = await monthlyMember();
      // Stripe accepts the switch; every re-read our refresh then makes fails.
      double.afterUpdate = () => account.failNextReads("subscription", 20);

      const switched = await post("/stripe/subscription/switch-plan", m.sid, { targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, subscriptionId: m.subscriptionId });
      while (account.takeFault("subscription")) { /* clear what the refresh did not consume */ }
      assert.equal(switched.status, 200, JSON.stringify(switched.body));
      assert.equal(switched.body.localStateStale, true, "the signal the Membership card shows its amber notice on");
      assert.equal(switched.body.subscription.items.data[0].price.id, FAKE_MEMBER_ANNUAL_PRICE_ID, "Stripe's half is the switched plan");
      assert.equal((await get("/stripe/subscription", m.sid)).body.appSubscription.plan, "monthly", "our records lag");

      // The webhook Stripe sends for the change brings them level, with no action by the member.
      assert.deepEqual(await deliver(...double.events), double.events.map(() => 200));
      assert.equal((await get("/stripe/subscription", m.sid)).body.appSubscription.plan, "annual", "the notice's settled state");
    });
  });

  describe("PR600 T6: an annual subscription's charge is in the member's payment history", () => {
    it("lists the annual purchase with its plan and amount", async () => {
      useAccount();
      const m = await member();
      const bought = account.subscribe(m.customer, m.userId, FAKE_MEMBER_ANNUAL_PRICE_ID);
      await deliver(...bought.events);

      const res = await get("/stripe/payment-history", m.sid);
      assert.equal(res.status, 200);
      const history = res.body.history as Array<{ event: string; plan: string | null; amount: number | null }>;
      const charges = history.filter((h) => h.amount != null && h.amount > 0);
      assert.ok(charges.length >= 1, `an annual charge is listed: ${JSON.stringify(history)}`);
      assert.ok(charges.every((h) => h.plan === "annual"), `as annual: ${JSON.stringify(charges)}`);
      assert.ok(charges.some((h) => h.amount === bought.invoice.amount_paid), "for what was paid");
      // The charge is the `invoice_paid` row (the card's "Payment Received"); the
      // activation row beside it carries no amount.
      assert.deepEqual(charges.map((h) => h.event), ["invoice_paid"], `the charge row: ${JSON.stringify(history)}`);
      assert.ok(history.some((h) => h.event === "subscription_activated" && h.plan === "annual"), "and the activation, as annual");
    });
  });

  describe("Issue #1870: a lifetime member who also subscribes manages that subscription", () => {
    const LIFETIME = (verb: string) => ({ error: `Legendary for Life members do not have a recurring subscription to ${verb}` });

    /** A monthly subscriber who then also holds a lifetime source of the given kind. */
    async function lifetimeSubscriber(kind: "admin_grant" | "purchase") {
      const m = await monthlyMember();
      await giveLifetime(m, kind);
      return m;
    }

    async function giveLifetime(m: { userId: string; customer: string }, kind: "admin_grant" | "purchase"): Promise<void> {
      if (kind === "purchase") {
        await deliver(...account.buyOnce(m.customer, m.userId, "lifetime").events);
      } else {
        // The grant the admin route writes, through its one constructor (the route's own admin gates are not this test's).
        const admin = await member({ admin: true });
        const outcome = await applyAdminGrant(authorizeAdminGrant({
          userId: m.userId, grantedByAdminId: admin.userId, grantedByAdminLabel: "Test admin", grantReason: "Issue 1870 test",
        }));
        assert.equal(outcome.created, true);
      }
    }

    /** The four member actions, each naming `subscriptionId` (cancel also states its lifetime assurance, or "omit" leaves it out). */
    function actions(m: { sid: string }, subscriptionId: string | undefined, lifetimeAssured: boolean | "omit" = true) {
      const named = subscriptionId === undefined ? {} : { subscriptionId };
      const query = subscriptionId === undefined ? "" : `&subscriptionId=${subscriptionId}`;
      return {
        cancel: () => post("/stripe/subscription/cancel", m.sid, { ...named, ...(lifetimeAssured === "omit" ? {} : { lifetimeAssured }) }),
        reactivate: () => post("/stripe/subscription/reactivate", m.sid, named),
        preview: () => get(`/stripe/subscription/switch-preview?targetPriceId=${FAKE_MEMBER_ANNUAL_PRICE_ID}${query}`, m.sid),
        switch: () => post("/stripe/subscription/switch-plan", m.sid, { targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, ...named }),
      };
    }

    for (const kind of ["admin_grant", "purchase"] as const) {
      it(`with a ${kind === "admin_grant" ? "granted" : "bought"} lifetime: the read says the subscription qualifies, and cancel, reactivate, preview and switch all act on it`, async () => {
        const m = await lifetimeSubscriber(kind);
        const read = await get("/stripe/subscription", m.sid);
        assert.equal(read.body.isLifetime, true);
        assert.equal(read.body.subscriptionQualifies, true, "the card is told this subscription is live");
        assert.equal(read.body.appSubscription.stripeSubscriptionId, m.subscriptionId);

        const act = actions(m, m.subscriptionId);
        const cancelled = await act.cancel();
        assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
        assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, true);
        const reactivated = await act.reactivate();
        assert.equal(reactivated.status, 200, JSON.stringify(reactivated.body));
        assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, false);

        account.now += 10 * 86_400;
        const preview = await act.preview();
        assert.equal(preview.status, 200, JSON.stringify(preview.body));
        const switched = await act.switch();
        assert.equal(switched.status, 200, JSON.stringify(switched.body));
        assert.equal(charged.get(m.subscriptionId), preview.body.amountDue, "the switch charges what the preview showed");
        assert.equal((await get("/stripe/subscription", m.sid)).body.appSubscription.plan, "annual");
        assert.equal(await tier(m.userId), "legendary");
      });
    }

    it("once the subscription has ended: the read says it does not qualify, all four are refused with the lifetime wording, nothing reaches Stripe, and the member stays Legendary", async () => {
      const m = await lifetimeSubscriber("admin_grant");
      await deliver(...account.cancel(m.subscriptionId));
      assert.equal(await tier(m.userId), "legendary", "the lifetime holds access when the subscription ends");
      const read = await get("/stripe/subscription", m.sid);
      assert.equal(read.body.isLifetime, true);
      assert.equal(read.body.subscriptionQualifies, false, "a retained, ended subscription is history, not a live one");
      assert.equal(read.body.appSubscription.stripeSubscriptionId, m.subscriptionId, "still shown for history");

      const act = actions(m, m.subscriptionId);
      for (const [verb, call] of [["cancel", act.cancel], ["reactivate", act.reactivate], ["switch", act.preview], ["switch", act.switch]] as const) {
        const res = await call();
        assert.equal(res.status, 400, JSON.stringify(res.body));
        assert.deepEqual(res.body, LIFETIME(verb));
      }
      assert.deepEqual(sent, [], "no Stripe mutation or preview was sent");
    });

    it("a lifetime member who never subscribed is refused exactly as before, and a plain non-member gets 'No active subscription found'", async () => {
      useAccount();
      const m = await member({ buyer: true });
      await giveLifetime(m, "admin_grant");
      const read = await get("/stripe/subscription", m.sid);
      assert.equal(read.body.subscriptionQualifies, false);
      const act = actions(m, undefined, "omit");
      for (const [verb, call] of [["cancel", act.cancel], ["reactivate", act.reactivate], ["switch", act.preview], ["switch", act.switch]] as const) {
        assert.deepEqual((await call()).body, LIFETIME(verb));
      }
      const plain = await member({ buyer: true });
      assert.deepEqual((await actions(plain, undefined, "omit").cancel()).body, { error: "No active subscription found" });
      assert.deepEqual(sent, []);
    });

    it("an action naming another subscription, or none, is refused as changed and changes nothing", async () => {
      const m = await lifetimeSubscriber("admin_grant");
      for (const id of ["sub_not_this_one", undefined]) {
        const act = actions(m, id);
        for (const call of [act.cancel, act.reactivate, act.preview, act.switch]) {
          const res = await call();
          assert.equal(res.status, 409, JSON.stringify(res.body));
          assert.equal(res.body.code, "target_changed");
        }
      }
      assert.deepEqual(sent, [], "no Stripe mutation or preview was sent");
      assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, false);
    });

    it("a cancel whose lifetime assurance is no longer true, either way, is refused as changed", async () => {
      const m = await lifetimeSubscriber("admin_grant");
      // The dialog showed the plain wording, but a lifetime now qualifies; and an assurance left out.
      for (const assured of [false, "omit"] as const) {
        const res = await actions(m, m.subscriptionId, assured).cancel();
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body.code, "target_changed");
      }
      // The dialog promised lifetime, and an admin revoked it before the click.
      const admin = await member({ admin: true });
      await db.transaction(async (tx) => {
        const { revoked } = await writeAdminRevocation(tx, m.userId, {
          revokedByAdminId: admin.userId, revokedByAdminLabel: "Test admin", revokedReason: "Issue 1870 test", revokedAt: new Date(),
        });
        assert.equal(revoked, true);
        await recomputeMembership(tx, m.userId);
      });
      const res = await actions(m, m.subscriptionId, true).cancel();
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "target_changed");
      assert.deepEqual(sent, [], "nothing was cancelled");
      assert.equal(account.subscriptions.get(m.subscriptionId)!.cancel_at_period_end, false);
    });
  });

});
