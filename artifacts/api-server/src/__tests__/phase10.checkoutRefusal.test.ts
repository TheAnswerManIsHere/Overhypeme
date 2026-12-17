/**
 * Launch Phase 10, increment 3 (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * section D; Testing Plan, "Checkout (D)"): the membership checkout refuses a
 * buyer who holds a subscription to this product that can still bill, asking
 * Stripe in the request — proven through the real route on the fake Stripe
 * account, with no credential.
 *
 * Each billable status refuses; ended ones and members with no subscription
 * do not; the other mode's subscription does not; a Stripe read that fails
 * fails the checkout rather than letting it through.
 *
 * "Not refused" is read as reaching session creation: the fake creates the
 * form session and the start answers its client secret, which only a request
 * past the refusal receives.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type Stripe from "stripe";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminConfigTable, stripeCheckoutRequestLedgerTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { __setFakeLiveModeForTests, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import { FAKE_MEMBER_MONTHLY_PRICE_ID, FAKE_PACK_PRICE_ID, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests, invalidateStripeSync } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { BILLABLE_SUBSCRIPTION_STATUSES } from "../lib/billableSubscriptions.js";
import { clearStripeEnv, setStoredMode } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const RUN = randomUUID().slice(0, 6);
const PREFIX = `tp10c-${RUN}-`;
const userIds: string[] = [];
const restores: Array<() => void> = [];
let restoreEnv: (() => void) | null = null;
let storedRow: string | undefined;
let app: ReturnType<typeof createApp>;

/** Every status Stripe gives a subscription that can no longer bill. */
const ENDED: Stripe.Subscription.Status[] = ["canceled", "incomplete_expired"];

async function buyer(tier: "registered" | "legendary" = "registered"): Promise<{ id: string; sid: string }> {
  const id = `${PREFIX}${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: tier, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", mayTestPurchase: true });
  // A buyer who may pay: verified, onboarded, terms accepted, and an allowed
  // tester, since these run in test mode (Issue #1604).
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  const sid = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  return { id, sid };
}

function useAccount(live = false): FakeStripeAccount {
  const account = new FakeStripeAccount({ livemode: live, run: `${RUN}c${Math.random().toString(36).slice(2, 6)}` });
  __setFakeStripeAccountForTests(account);
  return account;
}

/** A buyer whose Stripe customer (in `account`) is on the user row, as a first checkout leaves it. */
async function withCustomer(account: FakeStripeAccount, userId: string): Promise<string> {
  const customerId = account.createCustomer(userId).id;
  await db.update(usersTable).set({ stripeCustomerId: customerId }).where(eq(usersTable.id, userId));
  return customerId;
}

function checkout(sid: string, priceId = FAKE_MEMBER_MONTHLY_PRICE_ID) {
  return request(app).post("/api/stripe/checkout").set("authorization", `Bearer ${sid}`).send({ priceId, clientRequestId: randomUUID() });
}

function assertRefused(res: request.Response, why: string): void {
  assert.equal(res.status, 409, `${why}: ${res.status} ${JSON.stringify(res.body)}`);
  assert.deepEqual(res.body, { error: "You already have a membership.", code: "membership_already_active" }, why);
}

function assertNotRefused(res: request.Response, why: string): void {
  assert.equal(res.status, 200, `${why}: ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.body.state, "open", `${why}: reached checkout session creation`);
  assert.ok(res.body.clientSecret, `${why}: a form was handed out`);
}

describe("membership checkout refuses a second subscription (launch Phase 10, section D)", () => {
  before(async () => {
    const { runMigrations } = await import("stripe-replit-sync");
    await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
    app = createApp();
    const [row] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, "stripe_live_mode"));
    storedRow = row?.value ?? undefined;
  });

  beforeEach(async () => {
    restoreEnv = clearStripeEnv();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
    restores.push(__setStripeDriverForTests(fakeStripeDriver));
    restores.push(__setFakeLiveModeForTests(true));
    restores.push(__setPartitionReaderForTests(async () => ({ database: "db_fake", testMarked: true, fakeOwned: true })));
    await setStoredMode(false);
  });

  afterEach(async () => {
    __setFakeStripeAccountForTests(null);
    while (restores.length) restores.pop()!();
    restoreEnv?.();
    restoreEnv = null;
    await setStoredMode(storedRow === "true");
    invalidateStripeSync();
    __resetVerificationStateForTests();
    __resetStripeInitForTests();
    await __endCachedSyncForTests();
  });

  after(async () => {
    if (!userIds.length) return;
    // A start that is not refused now opens a session, and records it in the ledger.
    await db.delete(stripeCheckoutRequestLedgerTable).where(inArray(stripeCheckoutRequestLedgerTable.userId, userIds));
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  });

  for (const status of BILLABLE_SUBSCRIPTION_STATUSES) {
    it(`refuses a buyer whose membership subscription is ${status}`, async () => {
      const a = useAccount();
      const u = await buyer();
      const customerId = await withCustomer(a, u.id);
      const { subscription } = a.subscribe(customerId, u.id);
      a.subscriptions.get(subscription.id)!.status = status;
      // Our own rows know nothing of it (the webhook has not arrived): Stripe is what is asked.
      assertRefused(await checkout(u.sid), status);
    });
  }

  for (const status of ENDED) {
    it(`does not refuse a buyer whose only subscription is ${status}`, async () => {
      const a = useAccount();
      const u = await buyer();
      const customerId = await withCustomer(a, u.id);
      const { subscription } = a.subscribe(customerId, u.id);
      a.subscriptions.get(subscription.id)!.status = status;
      assertNotRefused(await checkout(u.sid), status);
    });
  }

  it("does not refuse a member with no subscription (lifetime or admin-granted, Phase 7 Q6: 1)", async () => {
    const a = useAccount();
    const u = await buyer("legendary");
    const customerId = await withCustomer(a, u.id);
    a.buyOnce(customerId, u.id, "lifetime");
    assertNotRefused(await checkout(u.sid), "a legendary member with no subscription");
  });

  it("does not refuse for a subscription in the other Stripe mode", async () => {
    // Live mode holds an active subscription; the active mode is test, where the same person has a customer and nothing else.
    const live = new FakeStripeAccount({ livemode: true, run: `${RUN}cl` });
    const u = await buyer();
    const liveCustomer = live.createCustomer(u.id).id;
    live.subscribe(liveCustomer, u.id);
    const testAccount = useAccount(false);
    await withCustomer(testAccount, u.id);
    assertNotRefused(await checkout(u.sid), "a live-mode subscription while test mode is active");
  });

  it("fails the checkout when Stripe cannot be read, and never proceeds unchecked", async () => {
    const a = useAccount();
    const u = await buyer();
    await withCustomer(a, u.id);
    a.failNextReads("subscription_list");
    const res = await checkout(u.sid);
    assert.equal(res.status, 500, `${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.clientSecret, undefined, "it never reached session creation");
    assert.notEqual(res.body.code, "membership_already_active");
  });

  it("leaves the credit pack checkout untouched: a subscriber may still buy a pack", async () => {
    const a = useAccount();
    const u = await buyer("legendary");
    const customerId = await withCustomer(a, u.id);
    a.subscribe(customerId, u.id);
    const res = await request(app).post("/api/stripe/credit-pack/checkout").set("authorization", `Bearer ${u.sid}`)
      .send({ priceId: FAKE_PACK_PRICE_ID, clientRequestId: randomUUID() });
    assert.notEqual(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.clientSecret, "the pack checkout reached session creation");
  });
});
