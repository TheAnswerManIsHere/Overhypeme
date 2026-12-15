/**
 * Only allowed accounts can make test-card purchases (Issue #1604; plan
 * docs/plans/PLAN_TEST_PURCHASE_PERMISSION.md, Testing Plan invariants 1–6).
 *
 * The two purchase starts run for real on the fake Stripe account. A
 * test-owned client, installed through `__setRawClientFactoryForTests`, wraps
 * the fake's and records `customers.create` / `checkout.sessions.create`,
 * answering the latter with a controlled form session (the shared fake would
 * need a customer it made). Verified-client construction and the strict mode read stay real,
 * so the mode the gate sees is the mode the session would be created in.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type Stripe from "stripe";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminConfigTable, stripeCheckoutRequestLedgerTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData, DEV_ADMIN_EMAIL } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { __setFakeLiveModeForTests, __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import { FAKE_MEMBER_MONTHLY_PRICE_ID, FAKE_PACK_PRICE_ID, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests, __setRawClientFactoryForTests, invalidateStripeSync } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { resolveCheckoutRequestKey } from "../lib/checkoutIdempotency.js";
import { creditBalance } from "../lib/credits/ledger.js";
import {
  effectiveMayTestPurchase,
  mayStartPurchase,
  testPurchaseView,
  TEST_PURCHASE_REFUSAL_MESSAGE,
  TEST_PURCHASES_NOT_ALLOWED_CODE,
} from "../lib/testPurchasePermission.js";
import { clearStripeEnv, setStoredMode, withEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const RUN = randomUUID().slice(0, 6);
const PREFIX = `ttp-${RUN}-`;
const userIds: string[] = [];
const restores: Array<() => void> = [];
let restoreEnv: (() => void) | null = null;
let storedRow: string | undefined;
let app: ReturnType<typeof createApp>;

interface Recorded { customers: number; sessions: number }
let recorded: Recorded = { customers: 0, sessions: 0 };
/** The parameters of the last session created, so a test can read what Stripe was asked for. */
let lastSessionParams: Record<string, any> | null = null;

/** The fake's client, with customer and session creation recorded and answered. */
function installRecordingClient(): void {
  recorded = { customers: 0, sessions: 0 };
  restores.push(__setRawClientFactoryForTests((key) => {
    const base = fakeStripeDriver.createClient(key) as unknown as Record<string, any>;
    return {
      ...base,
      customers: {
        ...base.customers,
        create: async () => { recorded.customers += 1; return { id: `cus_rec_${RUN}_${randomUUID().slice(0, 8)}` }; },
      },
      checkout: {
        ...base.checkout,
        sessions: {
          ...base.checkout.sessions,
          create: async (params: Record<string, any>) => {
            recorded.sessions += 1;
            lastSessionParams = params;
            const id = `cs_rec_${RUN}_${recorded.sessions}`;
            return { id, object: "checkout.session", status: "open", payment_status: "unpaid", ui_mode: "form", url: null, client_secret: `${id}_secret_rec`, metadata: params.metadata ?? {}, mode: params.mode };
          },
        },
      },
    } as unknown as Stripe;
  }));
}

async function buyer(opts: { mayTestPurchase?: boolean | null; isAdmin?: boolean; email?: string } = {}): Promise<{ id: string; sid: string }> {
  const id = `${PREFIX}${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({
    id,
    email: opts.email ?? `${id}@test.local`,
    isAdmin: opts.isAdmin ?? false,
    mayTestPurchase: opts.mayTestPurchase ?? null,
    emailVerifiedAt: new Date(),
    onboardingCompletedAt: new Date(),
    dateOfBirth: "1990-01-01",
  });
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  const sid = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  return { id, sid };
}

function useAccount(live = false): FakeStripeAccount {
  const account = new FakeStripeAccount({ livemode: live, run: `${RUN}a${Math.random().toString(36).slice(2, 6)}` });
  __setFakeStripeAccountForTests(account);
  return account;
}

const ROUTES = [
  { name: "membership", path: "/api/stripe/checkout", priceId: FAKE_MEMBER_MONTHLY_PRICE_ID },
  { name: "credit pack", path: "/api/stripe/credit-pack/checkout", priceId: FAKE_PACK_PRICE_ID },
] as const;

function start(route: (typeof ROUTES)[number], sid: string, clientRequestId: string = randomUUID()) {
  return request(app).post(route.path).set("authorization", `Bearer ${sid}`).send({ priceId: route.priceId, clientRequestId });
}

function assertRefused(res: request.Response, why: string): void {
  assert.equal(res.status, 403, `${why}: ${res.status} ${JSON.stringify(res.body)}`);
  assert.deepEqual(res.body, { error: TEST_PURCHASE_REFUSAL_MESSAGE, code: TEST_PURCHASES_NOT_ALLOWED_CODE }, why);
}

function assertAdmitted(res: request.Response, why: string): void {
  assert.equal(res.status, 200, `${why}: ${res.status} ${JSON.stringify(res.body)}`);
  assert.equal(res.body.state, "open", why);
  assert.match(String(res.body.clientSecret), new RegExp(`^cs_rec_${RUN}_\\d+_secret_rec$`), why);
}

async function ledgerRows(userId: string): Promise<number> {
  return (await db.select().from(stripeCheckoutRequestLedgerTable).where(eq(stripeCheckoutRequestLedgerTable.userId, userId))).length;
}

describe("test-card purchases are for allowed accounts only (Issue #1604)", () => {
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
    installRecordingClient();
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
    if (userIds.length) {
      await db.delete(stripeCheckoutRequestLedgerTable).where(inArray(stripeCheckoutRequestLedgerTable.userId, userIds));
      // The lifetime grant in the admin-response test leaves history rows that restrict the user delete.
      await db.execute(sql`DELETE FROM membership_history WHERE user_id IN ${userIds} OR performed_by_admin_id IN ${userIds}`);
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
  });

  for (const route of ROUTES) {
    it(`test mode, ${route.name}: refuses an account without the switch and creates nothing`, async () => {
      useAccount(false);
      const u = await buyer();
      assertRefused(await start(route, u.sid), "a non-admin with no choice made");
      assert.deepEqual(recorded, { customers: 0, sessions: 0 }, "no Stripe customer or session");
      assert.equal(await ledgerRows(u.id), 0, "no ledger row");
    });

    it(`test mode, ${route.name}: admits an allowed non-admin tester`, async () => {
      useAccount(false);
      const u = await buyer({ mayTestPurchase: true });
      assertAdmitted(await start(route, u.sid), "a tester");
      assert.equal(recorded.sessions, 1);
      // Card only on both; a membership bills in classic mode, which Checkout no
      // longer defaults to since Clover (PLAN_OWN_CHECKOUT_PAGE.md, Phase 1).
      assert.deepEqual(lastSessionParams?.payment_method_types, ["card"]);
      if (route.name === "membership") {
        assert.equal(lastSessionParams?.mode, "subscription");
        assert.deepEqual(lastSessionParams?.subscription_data?.billing_mode, { type: "classic" });
      }
    });

    it(`live mode, ${route.name}: the switch does nothing`, async () => {
      useAccount(true);
      await setStoredMode(true);
      const off = await buyer({ mayTestPurchase: false });
      assertAdmitted(await start(route, off.sid), "explicitly off, live mode");
      const unset = await buyer();
      assertAdmitted(await start(route, unset.sid), "never chosen, live mode");
    });

    for (const c of [
      { cachedLive: false, strictLive: true, admitted: true },
      { cachedLive: true, strictLive: false, admitted: false },
    ]) {
      it(`${route.name}: the gate follows the client's strict mode (${c.strictLive ? "live" : "test"}), not the cached read (${c.cachedLive ? "live" : "test"})`, async () => {
        useAccount(c.strictLive);
        await setStoredMode(c.cachedLive);
        const restoreStrict = __setStrictModeReaderForTests(async () => c.strictLive);
        try {
          const u = await buyer({ mayTestPurchase: false });
          const res = await start(route, u.sid);
          if (c.admitted) assertAdmitted(res, "strict live"); else assertRefused(res, "strict test");
        } finally { restoreStrict(); }
      });
    }

    it(`${route.name}: an admin's change applies on the next request, both ways`, async () => {
      useAccount(false);
      const u = await buyer();
      assertRefused(await start(route, u.sid), "before");
      await db.update(usersTable).set({ mayTestPurchase: true }).where(eq(usersTable.id, u.id));
      assertAdmitted(await start(route, u.sid), "after turning on, same session");
      await db.update(usersTable).set({ mayTestPurchase: false }).where(eq(usersTable.id, u.id));
      assertRefused(await start(route, u.sid), "after turning off, same session");
    });

    it(`${route.name}: a retry that would reuse a saved session is refused once the switch is off`, async () => {
      useAccount(false);
      const u = await buyer({ mayTestPurchase: false });
      const clientRequestId = randomUUID();
      const requestKey = resolveCheckoutRequestKey({ userId: u.id, priceId: route.priceId, clientRequestId });
      await db.insert(stripeCheckoutRequestLedgerTable).values({ userId: u.id, priceId: route.priceId, requestKey, sessionId: `cs_prior_${RUN}` });
      assertRefused(await start(route, u.sid, clientRequestId), "reuse of an earlier session");
      const [row] = await db.select().from(stripeCheckoutRequestLedgerTable)
        .where(and(eq(stripeCheckoutRequestLedgerTable.userId, u.id), eq(stripeCheckoutRequestLedgerTable.requestKey, requestKey)));
      assert.equal(row?.sessionId, `cs_prior_${RUN}`, "the earlier session's record is left as it was");
    });
  }

  it("a purchase already under way still completes after the switch is turned off", async () => {
    const a = useAccount(false);
    const u = await buyer({ mayTestPurchase: true });
    const customerId = a.createCustomer(u.id).id;
    await db.update(usersTable).set({ stripeCustomerId: customerId }).where(eq(usersTable.id, u.id));
    const before = await creditBalance(u.id);
    // Paid at Stripe while allowed; the switch goes off before the return to the site.
    const { session } = a.buyOnce(customerId, u.id, "pack");
    await db.update(usersTable).set({ mayTestPurchase: false }).where(eq(usersTable.id, u.id));
    const res = await request(app).post("/api/stripe/checkout/confirm").set("authorization", `Bearer ${u.sid}`).send({ sessionId: session.id });
    assert.equal(res.status, 200, `${res.status} ${JSON.stringify(res.body)}`);
    assert.notEqual(res.body.code, TEST_PURCHASES_NOT_ALLOWED_CODE);
    assert.ok((await creditBalance(u.id)) > before, "the pack's credits were granted");
  });

  it("only an admin can change the switch, and Admin → Users shows its effective value", async () => {
    useAccount(false);
    const admin = await buyer({ isAdmin: true });
    const member = await buyer();
    const listed = async () => {
      const res = await request(app).get(`/api/admin/users?search=${encodeURIComponent(member.id)}`).set("authorization", `Bearer ${admin.sid}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.users.find((x: { id: string }) => x.id === member.id);
    };
    assert.deepEqual(
      (({ mayTestPurchase, mayTestPurchaseIsDefault }) => ({ mayTestPurchase, mayTestPurchaseIsDefault }))(await listed()),
      { mayTestPurchase: false, mayTestPurchaseIsDefault: true },
    );

    const refused = await request(app).patch(`/api/admin/users/${member.id}`).set("authorization", `Bearer ${member.sid}`).send({ mayTestPurchase: true });
    assert.equal(refused.status, 403, "a non-admin cannot set it");
    const self = await request(app).patch("/api/users/me").set("authorization", `Bearer ${member.sid}`).send({ mayTestPurchase: true, displayName: "Tester Person" });
    assert.ok(self.status < 500, `${self.status} ${JSON.stringify(self.body)}`);
    const [afterSelf] = await db.select({ v: usersTable.mayTestPurchase }).from(usersTable).where(eq(usersTable.id, member.id));
    assert.equal(afterSelf?.v, null, "a member's own profile update never sets it");

    const set = await request(app).patch(`/api/admin/users/${member.id}`).set("authorization", `Bearer ${admin.sid}`).send({ mayTestPurchase: true });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.user.mayTestPurchase, true);
    assert.equal(set.body.user.mayTestPurchaseIsDefault, false);
    assert.equal((await listed()).mayTestPurchase, true);

    // A non-boolean is outside the route's bounds (Phase 13 6b): refused before the handler, and the switch keeps its value.
    const refusedType = await request(app).patch(`/api/admin/users/${member.id}`).set("authorization", `Bearer ${admin.sid}`).send({ mayTestPurchase: "yes", displayName: "Tester Person" });
    assert.equal(refusedType.status, 400, JSON.stringify(refusedType.body));
    assert.equal(refusedType.body.code, "admin_input_out_of_bounds");
    assert.equal((await listed()).mayTestPurchase, true, "a refused request changes nothing");
  });

  it("every admin user response the Users page installs carries the effective switch (round 1, 4807542813)", async () => {
    useAccount(false);
    const admin = await buyer({ isAdmin: true });
    const target = await buyer({ isAdmin: true });
    const expectDefaultOn = (body: { user?: Record<string, unknown> }, why: string) => {
      assert.equal(body.user?.["mayTestPurchase"], true, why);
      assert.equal(body.user?.["mayTestPurchaseIsDefault"], true, why);
    };
    const verified = await request(app).post(`/api/admin/users/${target.id}/verify-email`).set("authorization", `Bearer ${admin.sid}`).send({});
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    expectDefaultOn(verified.body, "verify-email");
    const granted = await request(app).post(`/api/admin/users/${target.id}/grant-lifetime`).set("authorization", `Bearer ${admin.sid}`).send({ reason: "test" });
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
    expectDefaultOn(granted.body, "grant-lifetime");
    // Add User is removed (PLAN_ADMIN_USERS_SUPPORT.md increment 1); the
    // member read answers with the same view.
    const read = await request(app).get(`/api/admin/users/${target.id}`).set("authorization", `Bearer ${admin.sid}`);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    expectDefaultOn(read.body, "member read");
    assert.equal(read.body.user.passwordHash, undefined, "the password hash stays out of the response");
  });

  it("admins are allowed by default by the tick, and an explicit off refuses them; the id list grants nothing (Q38: 1)", async () => {
    useAccount(false);
    const route = ROUTES[1];
    const column = await buyer({ isAdmin: true });
    assertAdmitted(await start(route, column.sid), "is_admin column");
    const envOnly = await buyer();
    const restore = withEnv({ ADMIN_USER_IDS: envOnly.id });
    try {
      assertRefused(await start(route, envOnly.sid), "ADMIN_USER_IDS alone");
    } finally { restore(); }
    const off = await buyer({ isAdmin: true, mayTestPurchase: false });
    assertRefused(await start(route, off.sid), "an admin turned off");
  });
});

describe("effectiveMayTestPurchase (Issue #1604)", () => {
  const row = (over: Partial<{ id: string; email: string | null; emailVerifiedAt: Date | null; isAdmin: boolean | null; mayTestPurchase: boolean | null }>) =>
    ({ id: "u-x", email: "x@test.local", emailVerifiedAt: new Date() as Date | null, isAdmin: false, mayTestPurchase: null, ...over });

  it("null follows real-admin status; an explicit choice wins", () => {
    assert.equal(effectiveMayTestPurchase(row({})), false);
    assert.equal(effectiveMayTestPurchase(row({ isAdmin: true })), true);
    assert.equal(effectiveMayTestPurchase(row({ email: DEV_ADMIN_EMAIL })), false, "the former bootstrap address grants nothing");
    assert.equal(effectiveMayTestPurchase(row({ isAdmin: true, mayTestPurchase: false })), false);
    assert.equal(effectiveMayTestPurchase(row({ mayTestPurchase: true })), true);
  });

  it("demoting an account still on the default turns it off; an explicit on survives demotion", () => {
    assert.equal(effectiveMayTestPurchase(row({ isAdmin: false, mayTestPurchase: null })), false);
    assert.equal(effectiveMayTestPurchase(row({ isAdmin: false, mayTestPurchase: true })), true);
  });

  it("the admin view reports the effective value and whether it is the default", () => {
    assert.deepEqual(testPurchaseView(row({ isAdmin: true })), { mayTestPurchase: true, mayTestPurchaseIsDefault: true });
    assert.deepEqual(testPurchaseView(row({ isAdmin: true, mayTestPurchase: false })), { mayTestPurchase: false, mayTestPurchaseIsDefault: false });
  });

  it("live mode always admits", () => {
    assert.equal(mayStartPurchase({ liveMode: true, user: row({ mayTestPurchase: false }) }), true);
    assert.equal(mayStartPurchase({ liveMode: false, user: row({}) }), false);
  });
});
