/**
 * Launch Phase 17, Plan 2, increment 2b (`docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md`,
 * B5; Testing Plan, "Catalogue"): apply, which makes one Stripe account's
 * catalogue match the approved launch offers. Proven here, each with its
 * negative case:
 *
 *  - the retirement's rules, without Stripe: an extra that is its product's
 *    default and has no kept offer beside it archives the product, not the
 *    price (Stripe keeps a default price); a default beside a kept offer moves
 *    to it first; an untagged product is never touched;
 *  - against the fake account, apply converges from the placeholder catalogue,
 *    from empty, from a product made without its price, and from a
 *    half-applied state; replacements are created and verified before anything
 *    is retired; a second apply changes nothing in Stripe and still refreshes a
 *    stale mirror row; historic products keep their metadata and identity;
 *  - a failure part-way stops, says what was done, retires nothing it had not
 *    reached, and a second press converges;
 *  - an old sale renews after apply with the terms frozen at its sale;
 *  - an account the app is not selling from keeps its mirror untouched;
 *  - one apply per account at a time;
 *  - the route refuses a non-admin and a confirmation that does not name the
 *    account, writes nothing then, and audits every apply it runs.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import { activityFeedTable, adminActionsTable, membershipHistoryTable, stripeProcessedEventsTable, stripeWebhookAuditTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { __setFakeStripeAccountForTests, fakeStripeDriver, FAKE_WEBHOOK_SECRET } from "../lib/stripeFakeDriver.js";
import {
  FAKE_MEMBER_ANNUAL_PRICE_ID,
  FAKE_MEMBER_MONTHLY_PRICE_ID,
  FAKE_MEMBER_PRODUCT_ID,
  FAKE_PACK_PRICE_ID,
  FAKE_PACK_PRODUCT_ID,
  FakeStripeAccount,
} from "../lib/stripeFakeAccount.js";
import { FAKE_ACCOUNT_ID } from "../lib/stripeFakeFixture.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { compareCatalogue, readMirror } from "../lib/stripeCatalogue/compare.js";
import { compareTarget } from "../lib/stripeCatalogue/index.js";
import { applyCatalogue, planRetirement, type ApplyResult } from "../lib/stripeCatalogue/apply.js";
import { creditBalance } from "../lib/credits/ledger.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { fillFakeCatalogueMirror } from "./helpers/fakeCatalogueMirror.js";

const RUN = randomUUID().slice(0, 6);
const NOW = 1797300000;

function product(id: string, name: string, metadata: Record<string, string>, extra: Partial<Stripe.Product> = {}): Stripe.Product {
  return {
    id, object: "product", active: true, created: NOW, default_price: null, description: null, images: [], livemode: false,
    marketing_features: [], metadata, name, package_dimensions: null, shippable: null, tax_code: null, type: "service",
    updated: NOW, url: null, unit_label: null, ...extra,
  } as unknown as Stripe.Product;
}

function price(id: string, productId: string, amount: number, interval: "month" | "year" | null, extra: Partial<Stripe.Price> = {}): Stripe.Price {
  return {
    id, object: "price", active: true, billing_scheme: "per_unit", created: NOW, currency: "usd", custom_unit_amount: null,
    livemode: false, lookup_key: null, metadata: {}, nickname: null, product: productId,
    recurring: interval ? { interval, interval_count: 1, meter: null, trial_period_days: null, usage_type: "licensed" } : null,
    tax_behavior: "unspecified", tiers_mode: null, transform_quantity: null,
    type: interval ? "recurring" : "one_time", unit_amount: amount, unit_amount_decimal: String(amount), ...extra,
  } as unknown as Stripe.Price;
}

const PACK_META = { overhype_credit_pack: "true", overhype_credits: "10" };
const MEMBER_META = { overhype_membership: "true", overhype_credits_monthly: "20", overhype_credits_annual: "240" };
const readAt = new Date(NOW * 1000);

function applied(r: ApplyResult): Extract<ApplyResult, { status: "applied" | "nothing_to_do" }> {
  assert.ok(r.status === "applied" || r.status === "nothing_to_do", JSON.stringify(r));
  return r as Extract<ApplyResult, { status: "applied" | "nothing_to_do" }>;
}

describe("Phase 17, Plan 2, increment 2b: apply", () => {
  // ── The retirement's rules ──────────────────────────────────────────────

  describe("the retirement, planned from a read", () => {
    const launch = () => ({
      products: [
        product("prod_pack", "Hypium pack", PACK_META, { default_price: "price_pack" }),
        product("prod_legendary", "Legendary", MEMBER_META, { default_price: "price_month" }),
      ],
      prices: [price("price_pack", "prod_pack", 299, null), price("price_month", "prod_legendary", 499, "month"), price("price_year", "prod_legendary", 3999, "year")],
    });

    it("the three accounts' shape: a lifetime price that is its product's default, with no offer beside it, archives the product and leaves the price", () => {
      const read = launch();
      read.products.push(product("prod_life", "Overhype.me Legendary Lifetime", { overhype_membership: "true" }, { default_price: "price_life" }));
      read.prices.push(price("price_life", "prod_life", 9900, null));
      const c = compareCatalogue({ ...read, paymentLinks: [], readAt });
      assert.deepEqual(planRetirement(read, c), [{ op: "archive_product", productId: "prod_life" }]);
    });

    it("an obsolete default beside a kept offer moves to the kept price before it is archived; a non-default extra is archived", () => {
      const read = launch();
      read.products[1] = { ...read.products[1]!, default_price: "price_old_month" };
      read.prices.push(price("price_old_month", "prod_legendary", 399, "month"), price("price_old_year", "prod_legendary", 2499, "year"));
      const c = compareCatalogue({ ...read, paymentLinks: [], readAt });
      assert.deepEqual(planRetirement(read, c), [
        { op: "move_default", productId: "prod_legendary", from: "price_old_month", to: "price_month" },
        { op: "archive_price", priceId: "price_old_month", productId: "prod_legendary" },
        { op: "archive_price", priceId: "price_old_year", productId: "prod_legendary" },
      ]);
    });

    it("an untagged product, an archived product's price and a matching catalogue plan nothing", () => {
      const read = launch();
      read.products.push(product("prod_merch", "T-shirt", {}, { default_price: "price_merch" }), product("prod_gone", "Old pack", PACK_META, { active: false, default_price: "price_gone" }));
      read.prices.push(price("price_merch", "prod_merch", 2000, null), price("price_gone", "prod_gone", 499, null));
      const c = compareCatalogue({ ...read, paymentLinks: [], readAt });
      assert.deepEqual(planRetirement(read, c), []);
    });
  });

  // ── Against the fake account ────────────────────────────────────────────

  describe("against the fake account", () => {
    const restores: Array<() => void> = [];
    let restoreEnv: (() => void) | null = null;
    let app: ReturnType<typeof createApp>;
    let account: FakeStripeAccount;
    const userIds: string[] = [];
    const accounts: FakeStripeAccount[] = [];
    let n = 0;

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
      __setAlertCaptureForTest(() => undefined);
      account = new FakeStripeAccount({ run: RUN + String(n++), now: Math.floor(Date.now() / 1000) - 2 * 86_400 });
      accounts.push(account);
      __setFakeStripeAccountForTests(account);
      await fillFakeCatalogueMirror();
    });

    afterEach(async () => {
      // Each test's account is its own: drop the objects it made from the fake account's mirror.
      await db.execute(sql`DELETE FROM stripe.prices WHERE _account_id = ${FAKE_ACCOUNT_ID} AND id NOT LIKE 'price_fake_%'`);
      await db.execute(sql`DELETE FROM stripe.products WHERE _account_id = ${FAKE_ACCOUNT_ID} AND id NOT LIKE 'prod_fake_%'`);
      __setFakeStripeAccountForTests(null);
      __setAlertCaptureForTest(null);
      while (restores.length > 0) restores.pop()!();
      restoreEnv?.();
      restoreEnv = null;
      __resetVerificationStateForTests();
      __resetStripeInitForTests();
      await __endCachedSyncForTests();
    });

    after(async () => {
      await db.delete(adminActionsTable).where(eq(adminActionsTable.action, "stripe_catalogue_applied"));
      // The renewal scenario's member: its webhook events, history and Stripe rows go too, so no later test reads them.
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
      const tables = await db.execute<{ table_name: string }>(sql`
        SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'stripe' AND column_name = 'id' AND table_name NOT LIKE '\\_%'`);
      for (const { table_name } of tables.rows) {
        try {
          await db.execute(sql.raw(`DELETE FROM stripe."${table_name}" WHERE id LIKE '%\\_fk${RUN}%'`));
        } catch { /* a generated or view column */ }
      }
      await db.execute(sql`DELETE FROM membership_leases WHERE scope LIKE ${`%_fk${RUN}%`}`);
      // Leave the fake account's mirror as the fixture fills it.
      await db.execute(sql`DELETE FROM stripe.prices WHERE _account_id = ${FAKE_ACCOUNT_ID} AND id NOT LIKE 'price_fake_%'`);
      await db.execute(sql`DELETE FROM stripe.products WHERE _account_id = ${FAKE_ACCOUNT_ID} AND id NOT LIKE 'prod_fake_%'`);
    });

    /** The placeholder catalogue the fake held before increment 2b, with its legacy lifetime price on sale. */
    function placeholderValues(): void {
      const member = account.products.get(FAKE_MEMBER_PRODUCT_ID)!;
      account.products.set(FAKE_MEMBER_PRODUCT_ID, { ...member, name: "Legendary (fake account)", metadata: { ...member.metadata, overhype_credits_monthly: "40", overhype_credits_annual: "400" } });
      const pack = account.products.get(FAKE_PACK_PRODUCT_ID)!;
      account.products.set(FAKE_PACK_PRODUCT_ID, { ...pack, name: "Hypium pack (fake account)", metadata: { ...pack.metadata, overhype_credits: "30" } });
      account.prices.set(FAKE_PACK_PRICE_ID, { ...account.prices.get(FAKE_PACK_PRICE_ID)!, unit_amount: 499 });
      account.prices.set(FAKE_MEMBER_ANNUAL_PRICE_ID, { ...account.prices.get(FAKE_MEMBER_ANNUAL_PRICE_ID)!, unit_amount: 3499 });
      for (const [id, p] of account.prices) if (!p.recurring && p.product === FAKE_MEMBER_PRODUCT_ID) account.prices.set(id, { ...p, active: true });
    }

    async function admin(isAdmin = true): Promise<{ userId: string; sid: string }> {
      const userId = `tp17a-${RUN}-${userIds.length}`;
      userIds.push(userId);
      await db.insert(usersTable).values({
        id: userId, email: `${userId}@test.local`, membershipTier: "registered", isAdmin,
        emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
      });
      await acceptCurrentLegal(userId);
      const sid = await createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
      return { userId, sid };
    }

    async function deliver(...events: Stripe.Event[]): Promise<void> {
      for (const event of events) {
        const d = account.deliver(event, FAKE_WEBHOOK_SECRET);
        const res = await request(app).post("/api/stripe/webhook").set("Content-Type", "application/json").set("Stripe-Signature", d.signature).send(d.payload);
        assert.equal(res.status, 200, `delivery of ${event.type}: ${res.status} ${JSON.stringify(res.body)}`);
      }
    }

    it("converges from the placeholder catalogue: creates and verifies the offers first, then retires the rest; historic products keep their metadata", async () => {
      placeholderValues();
      const { userId } = await admin();
      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.status, "applied");
      assert.equal(r.after.matchesDefinition, true, JSON.stringify(r.after));

      const ops = account.catalogueWrites.map((w) => w.op);
      const firstRetire = account.catalogueWrites.findIndex((w) => w.params.active === false);
      const lastCreate = ops.lastIndexOf("prices.create");
      assert.ok(firstRetire > lastCreate, `every offer is created before anything is retired: ${ops.join(", ")}`);
      assert.equal(ops.filter((op) => op === "prices.create").length, 3);
      assert.equal(ops.filter((op) => op === "products.create").length, 2, "a new Hypium pack and a new Legendary product, since the old ones' names and Hy differ");

      // The old products are archived where their default price could not be; their prices other than the default are archived.
      const oldMember = account.products.get(FAKE_MEMBER_PRODUCT_ID)!;
      const oldPack = account.products.get(FAKE_PACK_PRODUCT_ID)!;
      assert.equal(oldMember.active, false);
      assert.equal(oldPack.active, false);
      assert.equal(account.prices.get(FAKE_MEMBER_ANNUAL_PRICE_ID)!.active, false);
      assert.equal(account.prices.get(FAKE_MEMBER_MONTHLY_PRICE_ID)!.active, true, "Stripe keeps a default price active; its archived product takes it off sale");
      // Identity and metadata kept: a historic grant can still read them.
      assert.equal(oldMember.name, "Legendary (fake account)");
      assert.deepEqual(oldMember.metadata, { overhype_membership: "true", overhype_credits_monthly: "40", overhype_credits_annual: "400" });
      assert.deepEqual(oldPack.metadata, { overhype_credit_pack: "true", overhype_credits: "30" });

      // The app sells from this account: the mirror is refreshed and in step.
      assert.ok(r.mirror, "the active account's mirror is refreshed");
      assert.deepEqual(r.mirror.failed, []);
      assert.equal(r.mirror.after?.inStep, true, JSON.stringify(r.mirror));
      const compared = await compareTarget("test");
      assert.equal(compared.readable && compared.matchesDefinition && compared.mirror?.inStep, true, JSON.stringify(compared));

      // A second press changes nothing in Stripe.
      const writes = account.catalogueWrites.length;
      const again = applied(await applyCatalogue(false, userId));
      assert.equal(again.status, "nothing_to_do");
      assert.deepEqual(again.changes, []);
      assert.equal(account.catalogueWrites.length, writes, "a second apply makes no Stripe write");

      // Audited: who, which account and mode, what changed.
      const rows = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.action, "stripe_catalogue_applied"), eq(adminActionsTable.actorId, userId)));
      assert.equal(rows.length, 2);
      const detail = rows.find((x) => (x.detail as { status: string }).status === "applied")!.detail as Record<string, unknown>;
      assert.equal(detail.mode, "test");
      assert.equal(detail.accountId, FAKE_ACCOUNT_ID);
      assert.equal((detail.changes as unknown[]).length, r.changes.length);
    });

    it("a second apply where Stripe already matches still refreshes a stale mirror row", async () => {
      const { userId } = await admin();
      // The mirror says the monthly offer is archived; Stripe says it is on sale (a missed event).
      await db.execute(sql`UPDATE stripe.prices SET _raw_data = jsonb_set(_raw_data, '{active}', 'false') WHERE id = ${FAKE_MEMBER_MONTHLY_PRICE_ID}`);
      const before = await compareTarget("test");
      assert.equal(before.readable && before.mirror?.inStep, false, JSON.stringify(before));
      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.status, "nothing_to_do");
      assert.equal(account.catalogueWrites.length, 0, "Stripe is not written");
      assert.ok(r.mirror?.refreshed.includes(FAKE_MEMBER_MONTHLY_PRICE_ID), JSON.stringify(r.mirror));
      assert.equal(r.mirror?.after?.inStep, true);
    });

    it("converges from an empty account and from a product made without its price", async () => {
      const { userId } = await admin();
      account.products.clear();
      account.prices.clear();
      // An empty account's mirror is empty too.
      await db.execute(sql`DELETE FROM stripe.prices WHERE _account_id = ${FAKE_ACCOUNT_ID}`);
      await db.execute(sql`DELETE FROM stripe.products WHERE _account_id = ${FAKE_ACCOUNT_ID}`);
      account.createProduct({ name: "Hypium pack", metadata: PACK_META });
      account.catalogueWrites.length = 0;
      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.after.matchesDefinition, true, JSON.stringify(r.after));
      assert.deepEqual(account.catalogueWrites.filter((w) => w.op === "products.create").map((w) => w.params.name), ["Legendary"], "the pack product made earlier is reused");
      assert.equal(account.catalogueWrites.filter((w) => w.op === "prices.create").length, 3);
      for (const p of account.products.values()) assert.ok(p.default_price, `${p.name} has a default price`);
      assert.equal(r.mirror?.after?.inStep, true, JSON.stringify(r.mirror));
    });

    it("converges from a half-applied state: the new offers beside the old, which it retires", async () => {
      const { userId } = await admin();
      placeholderValues();
      // The offers made by hand on new products, the old ones still on sale.
      const pack = account.createProduct({ name: "Hypium pack", metadata: PACK_META });
      account.createPrice({ product: pack.id, currency: "usd", unit_amount: 299 });
      const member = account.createProduct({ name: "Legendary", metadata: MEMBER_META });
      account.createPrice({ product: member.id, currency: "usd", unit_amount: 499, recurring: { interval: "month" } });
      account.createPrice({ product: member.id, currency: "usd", unit_amount: 3999, recurring: { interval: "year" } });
      account.catalogueWrites.length = 0;
      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.after.matchesDefinition, true, JSON.stringify(r.after));
      assert.equal(account.catalogueWrites.filter((w) => w.op.endsWith(".create")).length, 0, "nothing more is created");
      assert.ok(r.changes.some((c) => c.kind === "product_archived" && c.id === FAKE_MEMBER_PRODUCT_ID));
    });

    it("a failure part-way stops, says what was done, retires nothing, and a second press converges", async () => {
      const { userId } = await admin();
      placeholderValues();
      account.failNextReads("catalogue_write", 1); // the first create fails
      const failed = await applyCatalogue(false, userId);
      assert.equal(failed.status, "failed", JSON.stringify(failed));
      if (failed.status !== "failed") return;
      assert.match(failed.step, /create the Hypium pack product/);
      assert.deepEqual(failed.changes, []);
      assert.equal(account.catalogueWrites.filter((w) => w.op.endsWith(".update")).length, 0, "nothing was retired");
      assert.equal(account.products.get(FAKE_MEMBER_PRODUCT_ID)!.active, true);

      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.after.matchesDefinition, true);
      const audit = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.action, "stripe_catalogue_applied"), eq(adminActionsTable.actorId, userId)));
      assert.deepEqual(audit.map((a) => (a.detail as { status: string }).status).sort(), ["applied", "failed"]);
    });

    it("an old sale renews after apply with the terms frozen at its sale", async () => {
      const { userId } = await admin(false);
      placeholderValues();
      const customer = account.createCustomer(userId).id;
      await db.update(usersTable).set({ stripeCustomerId: customer }).where(eq(usersTable.id, userId));
      const start = await creditBalance(userId); // the free first picture, if granted
      const bought = account.subscribe(customer, userId);
      await deliver(...bought.events);
      assert.equal(await creditBalance(userId) - start, 40, "the placeholder monthly's 40 Hy, frozen at its sale");

      const { userId: adminId } = await admin();
      applied(await applyCatalogue(false, adminId));
      assert.equal(account.products.get(FAKE_MEMBER_PRODUCT_ID)!.active, false, "the old product is retired");

      account.advance(31 * 86_400);
      const renewal = account.renew(bought.subscription.id, { paid: true });
      await deliver(...renewal.events);
      assert.equal(await creditBalance(userId) - start, 80, "the renewal grants the terms it was sold at, not the launch offer's");
    });

    it("an account the app is not selling from keeps its mirror untouched", async () => {
      const { userId } = await admin();
      placeholderValues();
      const before = await readMirror(FAKE_ACCOUNT_ID, false);
      // The app sells in live mode; this apply is to the test account.
      restores.push(__setStrictModeReaderForTests(async () => true));
      const r = applied(await applyCatalogue(false, userId));
      assert.equal(r.mirror, null);
      const afterMirror = await readMirror(FAKE_ACCOUNT_ID, false);
      assert.deepEqual([...afterMirror.entries()], [...before.entries()], "the mirror is as it was");
    });

    it("one apply per account at a time", async () => {
      const { userId } = await admin();
      // Another apply holds this account's lock.
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      let locked!: () => void;
      const ready = new Promise<void>((r) => { locked = r; });
      const holder = db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stripe_catalogue_apply'), 0)`);
        locked();
        await held;
      });
      await ready;
      try {
        assert.deepEqual(await applyCatalogue(false, userId), { status: "busy" });
      } finally {
        release();
        await holder;
      }
      assert.equal(account.catalogueWrites.length, 0);
    });

    it("the route refuses a non-admin and a confirmation that does not name the account, and applies on the right one", async () => {
      placeholderValues();
      const { sid: plain } = await admin(false);
      const { sid } = await admin();
      const post = (s: string, body: unknown) => request(app).post("/api/admin/stripe/catalogue/apply").set("authorization", `Bearer ${s}`).send(body as object);

      assert.equal((await post(plain, { target: "test", confirm: "Fake Stripe account (tests)" })).status, 403);
      const wrong = await post(sid, { target: "test", confirm: "Live account" });
      assert.equal(wrong.status, 400);
      assert.equal(wrong.body.code, "confirmation_mismatch");
      assert.equal((await post(sid, { target: "test", confirm: "Fake Stripe account (tests)", priceId: "price_x" })).status, 400, "a request cannot name a price");
      assert.equal((await post(sid, { target: "live", confirm: "Fake live account" })).status, 404, "live is unreachable outside the published app");
      assert.equal(account.catalogueWrites.length, 0, "a refused request writes nothing");

      const ok = await post(sid, { target: "test", confirm: "Fake Stripe account (tests)" });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(ok.body.result.status, "applied");
      assert.equal(ok.body.result.after.matchesDefinition, true);
      assert.equal(ok.body.target.label, "Fake Stripe account (tests)");
    });
  });
});
