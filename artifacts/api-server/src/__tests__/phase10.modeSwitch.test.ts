/**
 * Launch Phase 10, increment 2 (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * sections B and C; Testing Plan, "Mode (B, C)"): credits follow the Stripe
 * mode, the dev app refuses live mode, and a switch between the modes is
 * proven in both directions on the fake Stripe account, with no credential.
 *
 * Credits (section B). The rule: a lot paid for in one mode, and every ledger
 * row naming it, is invisible in the other mode; every other row is visible in
 * both. Each acceptance case runs in both directions, and every view it takes
 * is checked against the invariants that hold for any mix of lots:
 *   - the balance equals what the visible lots hold, row for row;
 *   - no neutral lot (the free credit, an admin grant) is below zero;
 *   - the member's statement ends at the balance shown, line by line.
 *
 * The dev app (section C): outside the published deployment no live-mode
 * credential leaves `stripeClient.ts` on the real driver, by any route; the
 * mode toggle refuses with a sentence; the fake is unaffected.
 *
 * The switch, end to end: a membership and a pack bought through the real
 * webhook route in one mode, the switch, the other mode's purchase, and the
 * switch back — each mode seeing only its own.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import type Stripe from "stripe";
import { and, count, eq, inArray, like, sql } from "drizzle-orm";
import { db, usersTable, creditLedgerTable, creditPurchasesTable } from "@workspace/db";
import {
  adminConfigTable, membershipHistoryTable, stripeProcessedEventsTable, stripeWebhookAuditTable, activityFeedTable,
  userGenerationCostsTable,
} from "@workspace/db/schema";

import { createApp } from "../app.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminRouter from "../routes/admin.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { applyAdminAdjustment, creditBalance, creditEntries, lotsWithRemaining } from "../lib/credits/ledger.js";
import { reconcileTakeback, settleDeficits, unspentPaidCredits } from "../lib/credits/reversals.js";
import { lockAccountForSpend, returnPictureCredit, spendPictureCredit } from "../lib/credits/pictures.js";
import { memberCreditStatement } from "../lib/credits/statement.js";
import { listCreditPurchases } from "../lib/credits/purchases.js";
import { CreditModeUnreadableError } from "../lib/credits/mode.js";
import { recomputeMembershipsForModeChange } from "../lib/membershipSources.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { realStripeDriver } from "../lib/stripeRealDriver.js";
import {
  FAKE_LIVE_SECRET_KEY, FAKE_LIVE_WEBHOOK_SECRET, FAKE_WEBHOOK_SECRET,
  __setFakeLiveModeForTests, __setFakeStripeAccountForTests, fakeStripeDriver,
} from "../lib/stripeFakeDriver.js";
import { FAKE_MONTHLY_CREDITS, FAKE_PACK_CREDITS, FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import {
  LIVE_STRIPE_REFUSED_OUTSIDE_PUBLISHED, StripeLiveModeRefusedError, __endCachedSyncForTests,
  getStripePublishableKey, getStripeSecretKey, getStripeSync, getVerifiedStripeClient, invalidateStripeSync,
} from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { checkBudget } from "../lib/budgetGate.js";
import { clearStripeEnv, stubAccountRetriever } from "./helpers/stripeGuardHarness.js";

const RUN = randomUUID().slice(0, 6);
const PREFIX = `tp10m-${RUN}-`;
const userIds: string[] = [];
let attemptSeq = 9_100_000_000 + Math.floor(Math.random() * 1_000_000) * 1000;

const TEST = false;
const LIVE = true;
const name = (live: boolean) => (live ? "live" : "test");

async function user(): Promise<string> {
  const id = `${PREFIX}${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered" });
  return id;
}

/**
 * A lot: paid for in `mode` (a purchase row recording it), or mode-neutral with
 * `null` (the free credit, or an admin grant), as the application writes them.
 */
async function lot(userId: string, credits: number, mode: boolean | null): Promise<{ lotId: number; providerRef: string }> {
  const providerRef = `pi_${PREFIX}${randomUUID().slice(0, 8)}`;
  const kind = mode === null ? "free_grant" : "pack_grant";
  const [row] = await db.insert(creditLedgerTable).values({ userId, kind, credits, ref: mode === null ? `free:${providerRef}` : providerRef })
    .returning({ id: creditLedgerTable.id });
  if (mode !== null) {
    await db.insert(creditPurchasesTable).values({
      userId, kind: "pack", providerRef, credits, amountCents: credits * 20, currency: "usd", livemode: mode, lotId: row!.id,
    });
  }
  return { lotId: row!.id, providerRef };
}

/** A purchase arriving as the pack flow applies one: the lot, then settlement in the active mode. */
async function buy(userId: string, credits: number, mode: boolean, active: boolean): Promise<{ lotId: number; providerRef: string }> {
  const bought = await lot(userId, credits, mode);
  await db.transaction(async (tx) => {
    await lockAccountForSpend(userId, tx);
    await settleDeficits(userId, tx, active);
  });
  return bought;
}

/** `n` pictures' credits, spent as the picture flow spends them (the mode read from the stored setting). */
async function spend(userId: string, n: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    const attemptId = ++attemptSeq;
    await db.transaction(async (tx) => {
      await lockAccountForSpend(userId, tx);
      await spendPictureCredit(userId, attemptId, tx);
    });
    ids.push(attemptId);
  }
  return ids;
}

/** A refund or dispute outcome reaching a purchase, as `applyPack` reconciles it in the active mode. */
async function takeBack(userId: string, p: { lotId: number; providerRef: string }, target: number, active: boolean): Promise<void> {
  await db.transaction(async (tx) => {
    await lockAccountForSpend(userId, tx);
    await reconcileTakeback({ userId, providerRef: p.providerRef, lotId: p.lotId, target }, tx, active);
  });
}

async function ledgerRows(userId: string): Promise<number> {
  const [r] = await db.select({ n: count() }).from(creditLedgerTable).where(eq(creditLedgerTable.userId, userId));
  return Number(r!.n);
}

/** One mode's view of an account, with the invariants every view keeps asserted. */
async function view(userId: string, live: boolean): Promise<{ balance: number; lots: Map<number, number> }> {
  const balance = await creditBalance(userId, db, live);
  const lots = await lotsWithRemaining(userId, live, db);
  const purchased = new Set((await db.select({ lotId: creditPurchasesTable.lotId }).from(creditPurchasesTable)
    .where(eq(creditPurchasesTable.userId, userId))).map((r) => r.lotId));
  assert.equal(lots.reduce((s, l) => s + l.remaining, 0), balance, `${name(live)}: the balance is what the visible lots hold`);
  for (const l of lots) {
    if (!purchased.has(l.lotId)) assert.ok(l.remaining >= 0, `${name(live)}: neutral lot ${l.lotId} is never below zero (${l.remaining})`);
  }
  const statement = await memberCreditStatement(userId, 1000, db, live);
  assert.equal(statement.balance, balance, `${name(live)}: the statement's balance is creditBalance`);
  assert.equal(statement.lines.reduce((s, l) => s + l.credits, 0), balance, `${name(live)}: the statement's lines add up to the balance`);
  assert.equal(statement.lines[0]?.balanceAfter ?? 0, balance, `${name(live)}: the newest line's running balance is the balance`);
  return { balance, lots: new Map(lots.map((l) => [l.lotId, l.remaining])) };
}

describe("Phase 10, increment 2: credits, membership and the dev app across the Stripe mode switch", () => {
  const restores: Array<() => void> = [];
  /** The stored mode as the strict read answers it; flipped by a test, `null` for an unreadable read. */
  let stored: boolean | null = TEST;

  beforeEach(() => {
    stored = TEST;
    restores.push(__setStrictModeReaderForTests(async () => {
      if (stored === null) throw new Error("connection terminated while reading the stored mode");
      return stored;
    }));
  });

  afterEach(() => {
    while (restores.length > 0) restores.pop()!();
  });

  after(async () => {
    if (userIds.length) {
      await db.delete(userGenerationCostsTable).where(inArray(userGenerationCostsTable.userId, userIds));
      await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, userIds));
      await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
      await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    }
  });

  describe("credits follow the Stripe mode (section B)", () => {
    for (const mode of [TEST, LIVE]) {
      const other = !mode;

      it(`a partly spent ${name(mode)} purchase is unseen in ${name(other)}, never below zero there, and spends never cross`, async () => {
        const u = await user();
        stored = mode;
        const here = await buy(u, 30, mode, mode);
        await spend(u, 10);
        stored = other;
        const there = await buy(u, 30, other, other);
        await spend(u, 4);

        const a = await view(u, mode);
        const b = await view(u, other);
        assert.equal(a.balance, 20);
        assert.equal(b.balance, 26);
        assert.equal(a.lots.has(there.lotId), false, `the ${name(other)} lot is unseen in ${name(mode)}`);
        assert.equal(b.lots.has(here.lotId), false, `the ${name(mode)} lot is unseen in ${name(other)}, not shown as -10`);

        // The admin Credits panel and what deletion loses read the same view.
        const entries = await creditEntries(u, 100, db, other);
        assert.deepEqual(entries.filter((e) => e.kind === "pack_grant").map((e) => e.credits), [30], "the panel lists only this mode's pack");
        assert.equal(await unspentPaidCredits(u, db, mode), 20);
        assert.equal(await unspentPaidCredits(u, db, other), 26);

        // The suggested refund is per purchase, from its own lot's rows: the same whichever mode is active.
        const listed = (await listCreditPurchases({ search: u, page: 1, limit: 10 })).rows;
        assert.deepEqual(listed.map((r) => [r.livemode, r.creditsUnspent]).sort(), [[false, mode ? 26 : 20], [true, mode ? 20 : 26]].sort());
      });

      it(`a ${name(mode)} refund debt is not repaid by a later ${name(other)} purchase, and waits frozen in its own mode`, async () => {
        const u = await user();
        stored = mode;
        const p = await buy(u, 10, mode, mode);
        await spend(u, 10);
        await takeBack(u, p, 10, mode);
        assert.equal((await view(u, mode)).balance, -10, "a full refund of spent credits is a debt");

        stored = other;
        assert.equal((await view(u, other)).balance, 0, `the ${name(mode)} debt is unseen in ${name(other)}`);
        const q = await buy(u, 30, other, other);
        const b = await view(u, other);
        assert.equal(b.balance, 30, `the ${name(other)} purchase pays no ${name(mode)} debt`);
        assert.equal(b.lots.get(q.lotId), 30);
        await spend(u, 1);
        assert.equal((await view(u, other)).balance, 29);

        stored = mode;
        const a = await view(u, mode);
        assert.equal(a.balance, -10, "the debt is still there on the way back, untouched");
        assert.equal(a.lots.get(p.lotId), -10);
      });

      it(`a free credit that covered a ${name(mode)} debt stays used in both modes, and comes back in both when the dispute is won`, async () => {
        const u = await user();
        stored = mode;
        const p = await buy(u, 5, mode, mode);
        const free = await lot(u, 1, null);
        await spend(u, 5); // all from the purchase, the oldest lot
        await takeBack(u, p, 5, mode); // a dispute takes all 5 back: -5, of which the free credit covers 1

        const a1 = await view(u, mode);
        assert.equal(a1.balance, -4);
        assert.equal(a1.lots.get(free.lotId), 0, "the free credit covered the debt");
        const b1 = await view(u, other);
        assert.equal(b1.balance, 0, `the free credit is used in ${name(other)} too`);
        const coverLines = (await memberCreditStatement(u, 100, db, other)).lines.filter((l) => l.kind === "deficit_repay");
        assert.deepEqual(coverLines.map((l) => l.credits), [-1], "the visible half of the cover is explained as a line of its own");
        assert.deepEqual((await memberCreditStatement(u, 100, db, mode)).lines.filter((l) => l.kind.startsWith("deficit")), [],
          "with both halves visible, the cover is bookkeeping and hidden");

        // The switch, and another grant there: it pays no hidden debt.
        stored = other;
        const g = await applyAdminAdjustment({
          userId: u, credits: 3, note: "test grant", requestId: `${PREFIX}grant-${randomUUID()}`, admin: { id: "admin", label: "Admin" },
        });
        assert.equal(g.balance, 3);
        assert.equal((await view(u, other)).balance, 3);
        assert.equal((await view(u, mode)).balance, -1, `the neutral grant counts in ${name(mode)}, the debt unpaid by it`);

        // The dispute is won, processed in its own mode (its events reach only that mode's endpoint).
        stored = mode;
        await takeBack(u, p, 0, mode);
        const a2 = await view(u, mode);
        const b2 = await view(u, other);
        assert.equal(a2.lots.get(free.lotId), 1, "the cover went back to the free credit");
        assert.equal(b2.lots.get(free.lotId), 1, `and is back in ${name(other)} too`);
        assert.equal(a2.balance, 4);
        assert.equal(b2.balance, 4);
        const returned = (await memberCreditStatement(u, 100, db, other)).lines.filter((l) => l.kind === "deficit_repay_return");
        assert.deepEqual(returned.map((l) => l.credits), [1], "the return of the cover is a line of its own too");
      });

      it(`a picture's credit returned after a switch from ${name(mode)} goes back to its own lot, unseen in ${name(other)}`, async () => {
        const u = await user();
        stored = mode;
        await buy(u, 2, mode, mode);
        const [attempt] = await spend(u, 1);
        assert.equal((await view(u, mode)).balance, 1);
        stored = other;
        assert.equal(await db.transaction((tx) => returnPictureCredit(attempt!, tx)), true);
        assert.equal((await view(u, other)).balance, 0, `nothing appears in ${name(other)}`);
        assert.equal((await view(u, mode)).balance, 2, `the credit is back on the ${name(mode)} lot`);
      });
    }

    it("a switch and a switch back restore the original view, with no row written", async () => {
      const u = await user();
      const p = await buy(u, 10, TEST, TEST);
      await lot(u, 1, null);
      await spend(u, 3);
      await takeBack(u, p, 10, TEST);
      stored = LIVE;
      await buy(u, 5, LIVE, LIVE);
      stored = TEST;
      const before = await view(u, TEST);
      const rows = await ledgerRows(u);
      stored = LIVE;
      await view(u, LIVE);
      stored = TEST;
      const again = await view(u, TEST);
      assert.equal(await ledgerRows(u), rows, "nothing is written at a switch");
      assert.deepEqual([...again.lots], [...before.lots]);
      assert.equal(again.balance, before.balance);
    });

    it("an unreadable mode refuses the spend and the adjustment, and writes nothing", async () => {
      const u = await user();
      await buy(u, 5, TEST, TEST);
      const rows = await ledgerRows(u);
      stored = null;
      await assert.rejects(() => spend(u, 1), CreditModeUnreadableError);
      await assert.rejects(() => applyAdminAdjustment({
        userId: u, credits: -1, note: "x", requestId: `${PREFIX}debit-${randomUUID()}`, admin: { id: "admin", label: "Admin" },
      }), CreditModeUnreadableError);
      await assert.rejects(() => creditBalance(u), CreditModeUnreadableError, "a balance is never guessed either");
      assert.equal(await ledgerRows(u), rows);
    });

    it("a tester with heavy recorded test spending who buys a live pack can make a picture", async () => {
      const u = await user();
      await buy(u, 40, TEST, TEST);
      await spend(u, 40);
      // Every dollar the test credits allowed, recorded: the per-account backstop is not split by mode (2026-11-25).
      const [row] = (await db.execute<{ ceiling: string | null }>(sql`
        SELECT value AS ceiling FROM admin_config WHERE key = 'budget_per_credit_ceiling_usd'`)).rows as Array<{ ceiling: string | null }>;
      const perCredit = Number(row?.ceiling ?? "0.30") || 0.30; // the setting, or the gate's own default
      await db.insert(userGenerationCostsTable).values({
        userId: u, jobType: "image", endpointId: "fal-ai/test/phase10", unitPriceAtCreation: "0.01", billingUnits: "1",
        computedCostUsd: String(40 * perCredit), pricingFetchedAt: new Date(),
      });
      stored = LIVE;
      await buy(u, 30, LIVE, LIVE);
      assert.equal((await view(u, LIVE)).balance, 30);
      const status = await checkBudget(u, 0.05);
      assert.equal(status.allowed, true, "the live pack's credits add their allowance to the recorded spend");
      await spend(u, 1);
      assert.equal((await view(u, LIVE)).balance, 29);
    });
  });

  describe("the dev app refuses live Stripe mode (section C)", () => {
    let restoreEnv: (() => void) | null = null;
    let previousDeployment: string | undefined;
    let previousNodeEnv: string | undefined;

    beforeEach(async () => {
      restoreEnv = clearStripeEnv();
      previousDeployment = process.env.REPLIT_DEPLOYMENT;
      previousNodeEnv = process.env.NODE_ENV;
      // A dev Repl: not the published deployment, even with a production build.
      delete process.env.REPLIT_DEPLOYMENT;
      process.env.NODE_ENV = "production";
      process.env.STRIPE_SECRET_KEY_TEST = "sk_test_dev";
      process.env.STRIPE_PUBLISHABLE_KEY_TEST = "pk_test_dev";
      process.env.STRIPE_ACCOUNT_ID_TEST = "acct_dev_test";
      process.env.STRIPE_SECRET_KEY_LIVE = "sk_live_dev_holds_one";
      process.env.STRIPE_PUBLISHABLE_KEY_LIVE = "pk_live_dev";
      process.env.STRIPE_ACCOUNT_ID_LIVE = "acct_dev_live";
      restores.push(__setStripeDriverForTests(realStripeDriver));
      restores.push(stubAccountRetriever((key) => (key === "sk_test_dev" ? "acct_dev_test" : "acct_dev_live")));
      __resetVerificationStateForTests();
      await __endCachedSyncForTests();
    });

    afterEach(async () => {
      restoreEnv?.();
      restoreEnv = null;
      if (previousDeployment === undefined) delete process.env.REPLIT_DEPLOYMENT;
      else process.env.REPLIT_DEPLOYMENT = previousDeployment;
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
      __resetVerificationStateForTests();
      await __endCachedSyncForTests();
    });

    it("no live credential, client or sync is handed out by any route, while test mode still works", async () => {
      await assert.rejects(() => getStripeSecretKey(true), StripeLiveModeRefusedError);
      await assert.rejects(() => getStripePublishableKey(true), StripeLiveModeRefusedError);
      stored = LIVE;
      invalidateStripeSync();
      await assert.rejects(() => getVerifiedStripeClient(), StripeLiveModeRefusedError, "checkout and the admin routes");
      await assert.rejects(() => getStripeSync(), StripeLiveModeRefusedError, "webhooks and the sync");
      assert.equal(await getStripeSecretKey(false), "sk_test_dev");
    });

    it("the published deployment, and only it, gets the live credential", async () => {
      process.env.REPLIT_DEPLOYMENT = "0"; // a Replit preview is not the published app
      await assert.rejects(() => getStripeSecretKey(true), StripeLiveModeRefusedError);
      process.env.REPLIT_DEPLOYMENT = "1";
      assert.equal(await getStripeSecretKey(true), "sk_live_dev_holds_one");
    });

    it("the mode toggle refuses with a sentence and leaves the stored mode as it was", async () => {
      const adminId = await user();
      await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, adminId));
      const sid = await createSession({ user: { id: adminId } as unknown as SessionData["user"], access_token: "t", isAdmin: true }, adminId);
      const app: Express = express();
      app.use(express.json());
      app.use(authMiddleware);
      app.use(adminRouter);
      const [row] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, "stripe_live_mode"));

      const res = await request(app).patch("/admin/config/stripe_live_mode").set("authorization", `Bearer ${sid}`).send({ value: "true" });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, LIVE_STRIPE_REFUSED_OUTSIDE_PUBLISHED);
      const [after] = await db.select({ value: adminConfigTable.value }).from(adminConfigTable).where(eq(adminConfigTable.key, "stripe_live_mode"));
      assert.equal(after?.value, row?.value, "the stored mode did not change");
    });

    it("the fake driver is unaffected: it answers as a live-mode account where a test asks it to", async () => {
      restores.push(__setStripeDriverForTests(fakeStripeDriver));
      restores.push(__setFakeLiveModeForTests(true));
      assert.equal(await getStripeSecretKey(true), FAKE_LIVE_SECRET_KEY);
    });
  });

  describe("the switch end to end, both directions, on the fake answering both modes", () => {
    let restoreEnv: (() => void) | null = null;
    let app: ReturnType<typeof createApp>;
    const accounts: FakeStripeAccount[] = [];
    let storedRow: string | undefined;

    async function setStoredMode(live: boolean): Promise<void> {
      const value = live ? "true" : "false";
      const updated = await db.update(adminConfigTable).set({ value }).where(eq(adminConfigTable.key, "stripe_live_mode")).returning({ key: adminConfigTable.key });
      if (updated.length === 0) {
        await db.insert(adminConfigTable).values({ key: "stripe_live_mode", value, dataType: "boolean", label: "Stripe live mode" });
      }
    }

    /** The switch, as the toggle performs it once the target is verified: the row, the caches, the memberships. */
    async function switchTo(live: boolean): Promise<void> {
      await setStoredMode(live);
      stored = live;
      bustConfigCache();
      invalidateStripeSync();
      await recomputeMembershipsForModeChange();
    }

    function useAccount(live: boolean): FakeStripeAccount {
      const account = new FakeStripeAccount({ livemode: live, run: `${RUN}m${accounts.length}` });
      accounts.push(account);
      __setFakeStripeAccountForTests(account);
      return account;
    }

    async function deliver(account: FakeStripeAccount, events: Stripe.Event[]): Promise<void> {
      for (const event of events) {
        const d = account.deliver(event, account.livemode ? FAKE_LIVE_WEBHOOK_SECRET : FAKE_WEBHOOK_SECRET);
        const res = await request(app).post("/api/stripe/webhook").set("Content-Type", "application/json")
          .set("Stripe-Signature", d.signature).send(d.payload);
        assert.equal(res.status, 200, `${event.type} in ${name(account.livemode)}: ${res.status}`);
      }
    }

    async function state(userId: string): Promise<{ tier: string; credits: number }> {
      const [u] = await db.select({ tier: usersTable.membershipTier }).from(usersTable).where(eq(usersTable.id, userId));
      return { tier: u!.tier, credits: await creditBalance(userId) };
    }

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
    });

    afterEach(async () => {
      __setFakeStripeAccountForTests(null);
      restoreEnv?.();
      restoreEnv = null;
      await setStoredMode(storedRow === "true");
      bustConfigCache();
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
      const tables = await db.execute<{ table_name: string }>(sql`
        SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'stripe' AND column_name = 'id' AND table_name NOT LIKE '\\_%'`);
      for (const { table_name } of tables.rows) {
        try {
          await db.execute(sql.raw(`DELETE FROM stripe."${table_name}" WHERE id LIKE '%\\_fk${RUN}m%'`));
        } catch { /* a generated or view column */ }
      }
      await db.execute(sql`DELETE FROM membership_leases WHERE scope LIKE ${`%_fk${RUN}m%`}`);
      void and; void like;
    });

    for (const first of [TEST, LIVE]) {
      const second = !first;
      it(`a membership and a pack bought in ${name(first)} grant nothing in ${name(second)}, and come back on the switch back`, async () => {
        const u = await user();
        await switchTo(first);
        const a = useAccount(first);
        const customerA = a.createCustomer(u).id;
        await db.update(usersTable).set({ stripeCustomerId: customerA }).where(eq(usersTable.id, u));
        await deliver(a, a.subscribe(customerA, u).events);
        await deliver(a, a.buyOnce(customerA, u, "pack").events);
        assert.deepEqual(await state(u), { tier: "legendary", credits: FAKE_MONTHLY_CREDITS + FAKE_PACK_CREDITS });

        await switchTo(second);
        assert.deepEqual(await state(u), { tier: "registered", credits: 0 }, `nothing bought in ${name(first)} counts in ${name(second)}`);

        const b = useAccount(second);
        const customerB = b.createCustomer(u).id;
        await db.update(usersTable).set({ stripeCustomerId: customerB }).where(eq(usersTable.id, u));
        await deliver(b, b.buyOnce(customerB, u, "pack").events);
        assert.deepEqual(await state(u), { tier: "registered", credits: FAKE_PACK_CREDITS }, `a ${name(second)} pack counts in ${name(second)}`);

        await switchTo(first);
        assert.deepEqual(await state(u), { tier: "legendary", credits: FAKE_MONTHLY_CREDITS + FAKE_PACK_CREDITS }, "the switch back restores the first mode's view");
        const modes = await db.select({ livemode: creditPurchasesTable.livemode }).from(creditPurchasesTable).where(eq(creditPurchasesTable.userId, u));
        assert.deepEqual(modes.map((m) => m.livemode).sort(), [first, first, second].sort(), "each purchase recorded its own mode");
      });
    }
  });
});
