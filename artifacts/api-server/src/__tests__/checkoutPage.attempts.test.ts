/**
 * The checkout page's purchase attempts (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2;
 * Testing Plan, "Phase 2, server"), through the real routes on the fake Stripe
 * account, which now creates form sessions instead of refusing.
 *
 * - Both purchase starts answer an open form's client secret, card only, the
 *   membership in classic billing, returning to the checkout page.
 * - The same attempt resumes the same session; a different attempt does not;
 *   concurrent starts of one attempt make one session.
 * - Reading an attempt creates nothing, hands out no secret, and answers
 *   none / open / completed / unknown / expired, through the purchase gates.
 * - A paid attempt is never refused as "already a member" and is never handed
 *   a second form; an unpaid one reopened after buying elsewhere is refused.
 * - Webhook-only completion grants; confirm then a duplicate delivery grants once.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type Stripe from "stripe";
import { eq, inArray, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import {
  activityFeedTable,
  adminConfigTable,
  creditLedgerTable,
  membershipHistoryTable,
  stripeCheckoutRequestLedgerTable,
  stripeProcessedEventsTable,
  stripeWebhookAuditTable,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { FAKE_WEBHOOK_SECRET, __setFakeLiveModeForTests, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import {
  FAKE_ANNUAL_CREDITS,
  FAKE_MEMBER_ANNUAL_PRICE_ID,
  FAKE_MEMBER_MONTHLY_PRICE_ID,
  FAKE_MEMBER_PRODUCT_ID,
  FAKE_MONTHLY_CREDITS,
  FAKE_PACK_AMOUNT,
  FAKE_PACK_CREDITS,
  FAKE_PACK_PRICE_ID,
  FakeStripeAccount,
} from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __resetReadOnlyForTests, __setReadOnlyReaderForTests } from "../lib/readOnlyMode.js";
import { checkoutReturnUrl } from "../lib/checkoutAttempt.js";
import { getSiteBaseUrl } from "../lib/siteUrl.js";
import { clearStripeEnv, setStoredMode } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { fillFakeCatalogueMirror } from "./helpers/fakeCatalogueMirror.js";

const RUN = randomUUID().slice(0, 6);
const userIds: string[] = [];
const accounts: FakeStripeAccount[] = [];

describe("the checkout page's purchase attempts (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2)", () => {
  const restores: Array<() => void> = [];
  let restoreEnv: (() => void) | null = null;
  let storedMode: string | undefined;
  let app: ReturnType<typeof createApp>;
  let account: FakeStripeAccount;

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
    restores.push(__setStrictModeReaderForTests(async () => false));
    restores.push(__setStripeDriverForTests(fakeStripeDriver));
    restores.push(__setFakeLiveModeForTests(true));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    await setStoredMode(false);
    account = new FakeStripeAccount({ run: RUN + String(accounts.length) });
    accounts.push(account);
    __setFakeStripeAccountForTests(account);
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    __setReadOnlyReaderForTests(null);
    __resetReadOnlyForTests();
    while (restores.length > 0) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    await setStoredMode(storedMode === "true");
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

  /** A buyer who may pay: verified, onboarded, terms accepted, an allowed tester (Issue #1604), with a Stripe customer. */
  async function buyer(): Promise<{ userId: string; customer: string; sid: string }> {
    const userId = `tckp-${RUN}-${userIds.length}`;
    userIds.push(userId);
    const customer = account.createCustomer(userId).id;
    await db.insert(usersTable).values({
      id: userId, email: `${userId}@test.local`, membershipTier: "registered", stripeCustomerId: customer,
      emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", mayTestPurchase: true,
    });
    await acceptCurrentLegal(userId);
    await joinBySeedInvite(userId);
    const sid = await createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
    return { userId, customer, sid };
  }

  const startPath = (priceId: string) => (priceId === FAKE_PACK_PRICE_ID ? "/api/stripe/credit-pack/checkout" : "/api/stripe/checkout");
  const start = (sid: string, priceId: string, attempt: string) =>
    request(app).post(startPath(priceId)).set("authorization", `Bearer ${sid}`).send({ priceId, clientRequestId: attempt });
  const read = (sid: string, priceId: string, attempt: string) =>
    request(app).get("/api/stripe/checkout/attempt").query({ price: priceId, attempt }).set("authorization", `Bearer ${sid}`);
  const confirm = (sid: string, sessionId: string) =>
    request(app).post("/api/stripe/checkout/confirm").set("authorization", `Bearer ${sid}`).send({ sessionId });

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

  async function packGrants(userId: string): Promise<number> {
    const rows = await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId));
    return rows.filter((r) => r.kind === "pack_grant").length;
  }

  function assertOpenForm(res: request.Response, why: string): string {
    assert.equal(res.status, 200, `${why}: ${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.state, "open", why);
    assert.match(String(res.body.clientSecret), /_secret_/, `${why}: the form's client secret`);
    assert.equal(res.body.url, undefined, `${why}: no hosted page`);
    return res.body.sessionId as string;
  }

  describe("starting a purchase", () => {
    it("membership: an open form, card only, classic billing, returning to the checkout page, with the frozen summary", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const res = await start(b.sid, FAKE_MEMBER_ANNUAL_PRICE_ID, attempt);
      const sessionId = assertOpenForm(res, "membership start");
      assert.equal(res.headers["cache-control"], "no-store", "the answer that carries the secret is never cached");
      const params = account.sessionParams.get(sessionId)!;
      assert.equal(params.ui_mode, "form");
      assert.deepEqual(params.payment_method_types, ["card"], "card only, in the form the Dahlia version accepts");
      assert.equal(params.wallet_options, undefined, "Link's save-my-information is left on inside the form (David, 2026-12-15)");
      assert.equal(params.subscription_data?.billing_mode?.type, "classic");
      assert.equal(params.success_url, undefined);
      assert.equal(params.cancel_url, undefined);
      assert.equal(params.return_url, checkoutReturnUrl(getSiteBaseUrl(), FAKE_MEMBER_ANNUAL_PRICE_ID, attempt));
      assert.deepEqual(res.body.summary, { kind: "membership", name: "Legendary", interval: "year", credits: FAKE_ANNUAL_CREDITS });
    });

    it("credit pack: an open form, card only, with its terms frozen and summarised", async () => {
      const b = await buyer();
      const res = await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID());
      const sessionId = assertOpenForm(res, "pack start");
      assert.equal(res.headers["cache-control"], "no-store");
      const params = account.sessionParams.get(sessionId)!;
      assert.equal(params.ui_mode, "form");
      assert.deepEqual(params.payment_method_types, ["card"]);
      assert.equal(params.wallet_options, undefined);
      assert.deepEqual(res.body.summary, { kind: "pack", name: "Hypium pack", credits: FAKE_PACK_CREDITS, maxQuantity: 99 });
      // B6: the one line is adjustable from 1 to 99 and the range is frozen beside the per-pack terms.
      assert.deepEqual(params.line_items, [{ price: FAKE_PACK_PRICE_ID, quantity: 1, adjustable_quantity: { enabled: true, minimum: 1, maximum: 99 } }]);
      assert.equal(params.metadata?.overhype_max_quantity, "99");
    });

    it("the same attempt resumes the same session; a different attempt is a second session", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const first = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, attempt), "first");
      const again = await start(b.sid, FAKE_PACK_PRICE_ID, attempt);
      assert.equal(assertOpenForm(again, "resume"), first, "a reload resumes the same session");
      assert.equal(again.body.reused, true);
      const other = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID()), "deliberate second pack");
      assert.notEqual(other, first, "buying another pack is its own purchase");
      assert.equal(account.sessions.size, 2);
    });

    it("concurrent starts of one attempt make one session", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const results = await Promise.all([1, 2, 3].map(() => start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt)));
      const ids = new Set(results.map((r) => assertOpenForm(r, "concurrent start")));
      assert.equal(ids.size, 1, "one session for one attempt");
      assert.equal(account.sessions.size, 1);
    });

    it("an unpaid membership attempt reopened after buying another is refused with Manage billing; the paid one still confirms", async () => {
      const b = await buyer();
      const a = randomUUID();
      const sessionA = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, a), "attempt A");
      const attemptB = randomUUID();
      const sessionB = assertOpenForm(await start(b.sid, FAKE_MEMBER_ANNUAL_PRICE_ID, attemptB), "attempt B");
      account.paySession(sessionB);

      const reopenA = await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, a);
      assert.equal(reopenA.status, 409, JSON.stringify(reopenA.body));
      assert.deepEqual(reopenA.body, { error: "You already have a membership.", code: "membership_already_active" });
      assert.equal((await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, a)).body.state, "open", "A was never paid");
      assert.equal(account.sessions.get(sessionA)!.status, "open");

      const reopenB = await start(b.sid, FAKE_MEMBER_ANNUAL_PRICE_ID, attemptB);
      assert.equal(reopenB.status, 200, JSON.stringify(reopenB.body));
      assert.deepEqual(reopenB.body, { state: "completed", kind: "membership", sessionId: sessionB }, "its own subscription never blocks its recovery");
      const confirmed = await confirm(b.sid, sessionB);
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
      assert.equal(await tier(b.userId), "legendary");
    });
  });

  describe("reading an attempt", () => {
    it("answers none with the purchase kind the server decides, and creates nothing", async () => {
      const b = await buyer();
      const member = await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, randomUUID());
      assert.equal(member.status, 200, JSON.stringify(member.body));
      assert.deepEqual(member.body, { state: "none", kind: "membership" });
      assert.equal(member.headers["cache-control"], "no-store");
      const pack = await read(b.sid, FAKE_PACK_PRICE_ID, randomUUID());
      assert.deepEqual(pack.body, { state: "none", kind: "pack" });
      assert.equal(account.sessions.size, 0, "reading made no session");
      const ledger = await db.select().from(stripeCheckoutRequestLedgerTable).where(eq(stripeCheckoutRequestLedgerTable.userId, b.userId));
      assert.equal(ledger.length, 0);
    });

    it("answers open, completed, unknown and expired as the session stands, never with a secret", async () => {
      const b = await buyer();
      const open = randomUUID();
      const openId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, open), "open");
      const asOpen = await read(b.sid, FAKE_PACK_PRICE_ID, open);
      assert.deepEqual(asOpen.body, { state: "open", kind: "pack" });

      account.paySession(openId);
      assert.deepEqual((await read(b.sid, FAKE_PACK_PRICE_ID, open)).body, { state: "completed", kind: "pack", sessionId: openId });

      const processing = randomUUID();
      const processingId = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, processing), "processing");
      account.processSession(processingId);
      assert.deepEqual((await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, processing)).body, { state: "unknown", kind: "membership" });
      const restart = await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, processing);
      assert.deepEqual(restart.body, { state: "unknown", kind: "membership" }, "no new payment is offered while the outcome is unknown");

      const expiring = randomUUID();
      const expiringId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, expiring), "expiring");
      account.expireSession(expiringId);
      assert.deepEqual((await read(b.sid, FAKE_PACK_PRICE_ID, expiring)).body, { state: "expired", kind: "pack" });
      assert.deepEqual((await start(b.sid, FAKE_PACK_PRICE_ID, expiring)).body, { state: "expired", kind: "pack" }, "an expired attempt is never revived");
    });

    it("is unknown, never none, when Stripe cannot read a session the attempt opened", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, attempt), "open");
      account.failNextReads("checkout.session");
      assert.deepEqual((await read(b.sid, FAKE_PACK_PRICE_ID, attempt)).body, { state: "unknown" });
    });

    it("is keyed to its owner: another account's read of the same attempt id finds nothing", async () => {
      const owner = await buyer();
      const other = await buyer();
      const attempt = randomUUID();
      assertOpenForm(await start(owner.sid, FAKE_PACK_PRICE_ID, attempt), "owner");
      assert.deepEqual((await read(other.sid, FAKE_PACK_PRICE_ID, attempt)).body, { state: "none", kind: "pack" });
    });

    it("refuses a visitor, and a missing or malformed price or attempt", async () => {
      const b = await buyer();
      const anon = await request(app).get("/api/stripe/checkout/attempt").query({ price: FAKE_PACK_PRICE_ID, attempt: randomUUID() });
      assert.equal(anon.status, 401);
      for (const query of [{ price: FAKE_PACK_PRICE_ID }, { attempt: randomUUID() }, { price: "nope", attempt: randomUUID() }, { price: FAKE_PACK_PRICE_ID, attempt: "x".repeat(101) }, { price: FAKE_PACK_PRICE_ID, attempt: "a b" }]) {
        const res = await request(app).get("/api/stripe/checkout/attempt").query(query).set("authorization", `Bearer ${b.sid}`);
        assert.equal(res.status, 400, `${JSON.stringify(query)}: ${res.status}`);
      }
    });

    it("answers a paid attempt while purchases are paused, and confirm still grants", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt), "open");
      account.paySession(sessionId);
      __setReadOnlyReaderForTests(async () => ({ on: true, updatedAt: Date.now(), confirmedAt: Date.now() }));
      __resetReadOnlyForTests();
      const paused = await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, randomUUID());
      assert.equal(paused.status, 503, `a new purchase is paused: ${paused.status} ${JSON.stringify(paused.body)}`);
      assert.deepEqual((await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt)).body, { state: "completed", kind: "membership", sessionId, hypium: "outstanding" });
      const confirmed = await confirm(b.sid, sessionId);
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
      assert.equal(await tier(b.userId), "legendary");
    });
  });

  describe("completing a purchase", () => {
    it("a paid membership reopened with the webhook delayed grants Legendary at once, with no second session or charge, and the late webhook grants nothing more", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt), "open");
      const paid = account.paySession(sessionId);
      const sessionsBefore = account.sessions.size;

      const reread = await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt);
      assert.deepEqual(reread.body, { state: "completed", kind: "membership", sessionId, hypium: "outstanding" }, "its Hypium comes with the invoice, still to arrive");
      const confirmed = await confirm(b.sid, sessionId);
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
      assert.equal(await tier(b.userId), "legendary", "granted on return, before the webhook");
      assert.deepEqual(confirmed.body.celebrate, { kind: "membership", sessionId, hy: FAKE_MONTHLY_CREDITS, period: "month" }, "what the app may celebrate: this purchase, at the terms it was sold on");
      // Another grant meanwhile moves the balance, and is not this purchase's.
      await db.insert(creditLedgerTable).values({ userId: b.userId, kind: "pack_grant", credits: 5, ref: `hypium-meanwhile-${attempt}` });
      assert.equal((await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt)).body.hypium, "outstanding");
      assert.deepEqual((await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt)).body, { state: "completed", kind: "membership", sessionId }, "a reload after paying is never a second form");
      assert.equal(account.sessions.size, sessionsBefore, "no second session");
      assert.equal(account.subscriptions.size, 1, "one subscription");

      assert.deepEqual(await deliver(...paid.events), paid.events.map(() => 200), "the delayed webhook lands");
      assert.equal((await read(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, attempt)).body.hypium, "arrived");
      assert.deepEqual(await deliver(...paid.events), paid.events.map(() => 200), "and a duplicate delivery");
      const credits = await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, b.userId));
      assert.equal(credits.filter((c) => c.credits === FAKE_MONTHLY_CREDITS && c.credits > 0).length, 1, "the paid invoice's credits, once");
      assert.equal(await tier(b.userId), "legendary");
    });

    it("a membership is confirmed but not celebrated when its own subscription is no longer active", async () => {
      const b = await buyer();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, randomUUID()), "open");
      account.paySession(sessionId);
      assert.ok((await confirm(b.sid, sessionId)).body.celebrate, "active: celebrated");
      const [id, sold] = [...account.subscriptions][0]!;
      for (const status of ["past_due", "canceled", "incomplete"] as const) {
        account.subscriptions.set(id, { ...sold, status });
        const res = await confirm(b.sid, sessionId);
        assert.equal(res.body.celebrate, undefined, `${status}: ${JSON.stringify(res.body)}`);
      }
    });

    it("a pack: confirm then a duplicate delivery grants once; a buyer who never returns is completed by the webhook", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, attempt), "pack");
      const paid = account.paySession(sessionId);
      const first = await confirm(b.sid, sessionId);
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.result, "granted");
      const second = await confirm(b.sid, sessionId);
      assert.equal(second.body.result, "already_recorded", "a reload's confirm grants nothing more");
      await deliver(...paid.events);
      await deliver(...paid.events);
      assert.equal(await packGrants(b.userId), 1, "one pack grant");

      const away = randomUUID();
      const awayId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, away), "second pack");
      const awayPaid = account.paySession(awayId);
      assert.deepEqual(await deliver(...awayPaid.events), awayPaid.events.map(() => 200));
      assert.equal(await packGrants(b.userId), 2, "the webhook alone grants the buyer who never came back");
    });

    it("three packs bought in one checkout: one payment, 30 Hy once, and the confirmation says this purchase's Hy beside the balance (B6)", async () => {
      const b = await buyer();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID()), "pack");
      assert.throws(() => account.setSessionQuantity(sessionId, 100), /not allowed/, "Stripe holds the line to the range");
      assert.throws(() => account.setSessionQuantity(sessionId, 0), /not allowed/);
      account.setSessionQuantity(sessionId, 3);
      const paid = account.paySession(sessionId);
      assert.equal(paid.session.amount_total, 3 * FAKE_PACK_AMOUNT);
      const first = await confirm(b.sid, sessionId);
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.deepEqual([first.body.result, first.body.added], ["granted", 3 * FAKE_PACK_CREDITS]);
      await deliver(...paid.events);
      const again = await confirm(b.sid, sessionId);
      assert.deepEqual([again.body.result, again.body.added], ["already_recorded", 3 * FAKE_PACK_CREDITS], "a replay still reports this purchase's Hy");
      assert.deepEqual(first.body.celebrate, { kind: "pack", sessionId, hy: 3 * FAKE_PACK_CREDITS });
      assert.equal(again.body.credits, first.body.credits, "the balance moved once");
      assert.equal(await packGrants(b.userId), 1, "one grant for the three packs");
      const rows = await db.select().from(creditLedgerTable).where(eq(creditLedgerTable.userId, b.userId));
      assert.equal(rows.find((r) => r.kind === "pack_grant")!.credits, 3 * FAKE_PACK_CREDITS);
    });

    it("a hosted session still open from before the page is closed, and the attempt must start again", async () => {
      const b = await buyer();
      const attempt = randomUUID();
      const { resolveCheckoutRequestKey } = await import("../lib/checkoutIdempotency.js");
      const hosted = account.createSession({ mode: "payment", customer: b.customer, line_items: [{ price: FAKE_PACK_PRICE_ID, quantity: 1 }], metadata: { userId: b.userId } });
      await db.insert(stripeCheckoutRequestLedgerTable).values({
        userId: b.userId, priceId: FAKE_PACK_PRICE_ID, sessionId: hosted.id,
        requestKey: resolveCheckoutRequestKey({ userId: b.userId, priceId: FAKE_PACK_PRICE_ID, clientRequestId: attempt }),
      });
      const res = await start(b.sid, FAKE_PACK_PRICE_ID, attempt);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.state, "expired");
      assert.equal(res.body.clientSecret, undefined);
      assert.equal(account.sessions.get(hosted.id)!.status, "expired", "only one way to pay is ever open");
    });
  });

  // ── The sale gate (Phase 17, Plan 2, increment 2b, B4) ──────────────────

  describe("the sale gate", () => {
    const OFFER_UPDATING = "offer_updating";

    it("a pack price that is not the approved offer is refused at the attempt read and the start; no session is made", async () => {
      const b = await buyer();
      account.prices.set(FAKE_PACK_PRICE_ID, { ...account.prices.get(FAKE_PACK_PRICE_ID)!, unit_amount: 499 });
      const r = await read(b.sid, FAKE_PACK_PRICE_ID, randomUUID());
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.code, OFFER_UPDATING);
      const s = await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID());
      assert.equal(s.status, 409, JSON.stringify(s.body));
      assert.equal(s.body.code, OFFER_UPDATING);
      assert.equal(account.sessionParams.size, 0, "nothing is sold at terms the definition does not name");
    });

    it("the right nominal amount on a transformed quantity is refused", async () => {
      const b = await buyer();
      account.prices.set(FAKE_PACK_PRICE_ID, { ...account.prices.get(FAKE_PACK_PRICE_ID)!, transform_quantity: { divide_by: 10, round: "up" } });
      const s = await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID());
      assert.equal(s.status, 409);
      assert.equal(s.body.code, OFFER_UPDATING);
    });

    it("a membership price whose product grants other Hy is refused; the approved offers start with the catalogue's currency named", async () => {
      const b = await buyer();
      const product = account.products.get(FAKE_MEMBER_PRODUCT_ID)!;
      account.products.set(FAKE_MEMBER_PRODUCT_ID, { ...product, metadata: { ...product.metadata, overhype_credits_monthly: "40" } });
      const refused = await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, randomUUID());
      assert.equal(refused.status, 409, JSON.stringify(refused.body));
      assert.equal(refused.body.code, OFFER_UPDATING);
      account.products.set(FAKE_MEMBER_PRODUCT_ID, product);

      const membership = assertOpenForm(await start(b.sid, FAKE_MEMBER_MONTHLY_PRICE_ID, randomUUID()), "membership start");
      assert.equal(account.sessionParams.get(membership)!.currency, "usd");
      assert.equal(account.sessionParams.get(membership)!.adaptive_pricing?.enabled, false, "never charged in a converted local currency");
      const b2 = await buyer();
      const pack = assertOpenForm(await start(b2.sid, FAKE_PACK_PRICE_ID, randomUUID()), "pack start");
      assert.equal(account.sessionParams.get(pack)!.currency, "usd");
      assert.equal(account.sessionParams.get(pack)!.adaptive_pricing?.enabled, false);
    });

    it("a pack paid in another currency than its price grants nothing", async () => {
      const b = await buyer();
      const sessionId = assertOpenForm(await start(b.sid, FAKE_PACK_PRICE_ID, randomUUID()), "pack start");
      const paid = account.paySession(sessionId);
      const pi = paid.session.payment_intent as string;
      account.paymentIntents.get(pi)!.currency = "eur";
      await deliver(...paid.events);
      await confirm(b.sid, sessionId);
      assert.equal(await packGrants(b.userId), 0);
    });

    it("a pack sold before the currency was frozen is granted by the rules it was sold under", async () => {
      const b = await buyer();
      // A session opened before this increment: its frozen terms name no currency.
      const old = account.buyOnce(b.customer, b.userId, "pack");
      account.paymentIntents.get(old.paymentIntent.id)!.currency = "eur";
      await deliver(...old.events);
      assert.equal(await packGrants(b.userId), 1);
    });

    it("Pricing lists only mirrored prices that match an approved offer", async () => {
      await fillFakeCatalogueMirror();
      const listed = async () => {
        const res = await request(app).get("/api/stripe/plans");
        assert.equal(res.status, 200);
        return (res.body.plans as Array<{ prices: Array<{ id: string }> }>).flatMap((p) => p.prices.map((x) => x.id)).sort();
      };
      assert.deepEqual(await listed(), [FAKE_MEMBER_ANNUAL_PRICE_ID, FAKE_MEMBER_MONTHLY_PRICE_ID, FAKE_PACK_PRICE_ID].sort());
      try {
        await db.execute(sql`UPDATE stripe.prices SET _raw_data = jsonb_set(_raw_data, '{unit_amount}', '499') WHERE id = ${FAKE_PACK_PRICE_ID}`);
        await db.execute(sql`UPDATE stripe.prices SET _raw_data = jsonb_set(_raw_data, '{transform_quantity}', '{"divide_by": 10, "round": "up"}') WHERE id = ${FAKE_MEMBER_ANNUAL_PRICE_ID}`);
        assert.deepEqual(await listed(), [FAKE_MEMBER_MONTHLY_PRICE_ID], "a changed amount and a transformed quantity are not listed");
      } finally {
        await db.execute(sql`UPDATE stripe.prices SET _raw_data = jsonb_set(_raw_data, '{unit_amount}', '299') WHERE id = ${FAKE_PACK_PRICE_ID}`);
        await db.execute(sql`UPDATE stripe.prices SET _raw_data = jsonb_set(_raw_data, '{transform_quantity}', 'null') WHERE id = ${FAKE_MEMBER_ANNUAL_PRICE_ID}`);
      }
    });

    it("the switch to annual is refused, at its preview and its commitment, when the annual price is not the approved offer", async () => {
      const b = await buyer();
      const bought = account.subscribe(b.customer, b.userId);
      await deliver(...bought.events);
      const preview = () => request(app).get("/api/stripe/subscription/switch-preview").query({ targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, subscriptionId: bought.subscription.id }).set("authorization", `Bearer ${b.sid}`);
      const commit = () => request(app).post("/api/stripe/subscription/switch-plan").set("authorization", `Bearer ${b.sid}`).send({ targetPriceId: FAKE_MEMBER_ANNUAL_PRICE_ID, subscriptionId: bought.subscription.id });

      // The approved annual offer passes the gate (the fake then refuses the preview and the update themselves).
      assert.notEqual((await preview()).status, 409);
      assert.notEqual((await commit()).status, 409);

      account.prices.set(FAKE_MEMBER_ANNUAL_PRICE_ID, { ...account.prices.get(FAKE_MEMBER_ANNUAL_PRICE_ID)!, unit_amount: 3499 });
      for (const res of [await preview(), await commit()]) {
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal(res.body.code, OFFER_UPDATING);
      }
    });
  });
});
