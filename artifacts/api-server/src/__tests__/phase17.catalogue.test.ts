/**
 * Launch Phase 17, Plan 2, increment 2a (`docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md`,
 * sections B1–B3; Testing Plan, "Catalogue"): the launch catalogue as code,
 * the one classification, the read-only comparison, the daily check's
 * catalogue finding and the admin offers routes. Proven here, each with its
 * negative case:
 *
 *  - each launch offer classifies as a match; each fixed field that is wrong
 *    (amount, currency, a transformed quantity, tiers, the product's name,
 *    its Hy, an archived price or product) is a difference naming it; a
 *    one-time membership is tagged but no offer; an untagged price is not an
 *    offer at all;
 *  - the comparison reports matches, missing, differs and extra, the product
 *    whose default is the obsolete price and the product shared between kept
 *    and retired prices, payment links selling a retired price, and product
 *    wording that contradicts a price;
 *  - the mirror the app sells from is read from its stored Stripe objects and
 *    reported in step, or behind price by price;
 *  - against the fake account a comparison is read through the catalogue
 *    client, and a read Stripe fails is "could not be read", never a
 *    difference; live is not reachable outside the published app;
 *  - the daily check records the active account's differences as one kind of
 *    finding, never repairs them, resolves them when a readable comparison no
 *    longer makes them, and an unreadable comparison neither resolves them nor
 *    makes the payments read incomplete;
 *  - the admin routes list the targets and compare one, and refuse a non-admin
 *    and a target this environment cannot reach.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { db, usersTable } from "@workspace/db";
import { adminActionsTable, asyncJobsTable, stripeCheckCoverageTable, stripeCheckItemsTable } from "@workspace/db/schema";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { __setStripeDriverForTests } from "../lib/stripeDriver.js";
import { __setFakeStripeAccountForTests, fakeStripeDriver } from "../lib/stripeFakeDriver.js";
import {
  FAKE_MEMBER_ANNUAL_PRICE_ID,
  FAKE_MEMBER_MONTHLY_PRICE_ID,
  FAKE_MEMBER_PRODUCT_ID,
  FAKE_PACK_PRICE_ID,
  FAKE_PACK_PRODUCT_ID,
  FakeStripeAccount,
} from "../lib/stripeFakeAccount.js";
import { __setPartitionReaderForTests } from "../lib/stripeDatabasePartition.js";
import { __resetVerificationStateForTests, __setStrictModeReaderForTests } from "../lib/stripeAccountGuard.js";
import { __endCachedSyncForTests } from "../lib/stripeClient.js";
import { __resetStripeInitForTests } from "../lib/stripeInit.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __setStripeCheckDepsForTest, runStripeCheck, STRIPE_CHECK_QUEUE } from "../lib/stripeCheck/run.js";
import { __setStripeCheckAccountForTest } from "../lib/stripeCheck/state.js";
import { readStripeCheckView } from "../lib/stripeCheck/panel.js";
import { classifyPrice, LAUNCH_OFFERS, type ClassifiablePrice, type ClassifiableProduct } from "../lib/stripeCatalogue/definition.js";
import { compareCatalogue, readMirror } from "../lib/stripeCatalogue/compare.js";
import { compareTarget } from "../lib/stripeCatalogue/index.js";
import { catalogueFindings } from "../lib/stripeCatalogue/findings.js";
import { clearStripeEnv } from "./helpers/stripeGuardHarness.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { fillFakeCatalogueMirror } from "./helpers/fakeCatalogueMirror.js";

const RUN = randomUUID().slice(0, 6);
const NOW = 1797300000;

// ── Builders ─────────────────────────────────────────────────────────────────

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

/** The launch catalogue as the three accounts hold it (read 2026-12-15): one pack product, one Legendary product with two prices. */
function launchCatalogue(): { prices: Stripe.Price[]; products: Stripe.Product[] } {
  return {
    products: [
      product("prod_pack", "Hypium pack", PACK_META, { default_price: "price_pack", description: "10 Hypium for Overhype.me. One Hypium makes one Overhype." }),
      product("prod_legendary", "Legendary", MEMBER_META, { default_price: "price_month" }),
    ],
    prices: [
      price("price_pack", "prod_pack", 299, null),
      price("price_month", "prod_legendary", 499, "month"),
      price("price_year", "prod_legendary", 3999, "year"),
    ],
  };
}

const readAt = new Date(NOW * 1000);

describe("Phase 17, Plan 2, increment 2a: the launch catalogue", () => {
  // ── B1: the classification ───────────────────────────────────────────────

  describe("the one classification", () => {
    const pack = product("prod_pack", "Hypium pack", PACK_META);
    const legendary = product("prod_legendary", "Legendary", MEMBER_META);

    it("each launch offer classifies as a match", () => {
      assert.deepEqual(classifyPrice(price("p1", "prod_pack", 299, null), pack), { kind: "match", offer: "pack" });
      assert.deepEqual(classifyPrice(price("p2", "prod_legendary", 499, "month"), legendary), { kind: "match", offer: "monthly" });
      assert.deepEqual(classifyPrice(price("p3", "prod_legendary", 3999, "year"), legendary), { kind: "match", offer: "annual" });
      assert.deepEqual(LAUNCH_OFFERS.map((o) => [o.key, o.unitAmount, o.hy]), [["pack", 299, 10], ["monthly", 499, 20], ["annual", 3999, 240]]);
    });

    it("each fixed field that is wrong is a difference naming it", () => {
      const differs = (p: ClassifiablePrice, prod: ClassifiableProduct) => {
        const c = classifyPrice(p, prod);
        assert.equal(c.kind, "differs", JSON.stringify(c));
        return (c as { fields: string[] }).fields;
      };
      assert.deepEqual(differs(price("p", "prod_pack", 499, null), pack), ["amount"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null, { currency: "eur" }), pack), ["currency"]);
      // The right nominal amount on a transformed quantity is never a match (B4).
      assert.deepEqual(differs(price("p", "prod_pack", 299, null, { transform_quantity: { divide_by: 10, round: "up" } }), pack), ["billing"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null, { billing_scheme: "tiered", tiers_mode: "graduated" }), pack), ["billing"]);
      assert.deepEqual(differs(price("p", "prod_legendary", 499, "month", { recurring: { interval: "month", interval_count: 1, meter: null, trial_period_days: null, usage_type: "metered" } } as Partial<Stripe.Price>), legendary), ["billing"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null), product("prod_pack", "Overhype.me Credit Pack", PACK_META)), ["product_name"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null), product("prod_pack", "Hypium pack", { ...PACK_META, overhype_credits: "30" })), ["hy"]);
      assert.deepEqual(differs(price("p", "prod_legendary", 499, "month"), product("prod_legendary", "Legendary", { overhype_membership: "true", overhype_credits_monthly: "40" })), ["hy"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null, { active: false }), pack), ["price_archived"]);
      assert.deepEqual(differs(price("p", "prod_pack", 299, null), { ...pack, active: false }), ["product_archived"]);
    });

    it("a one-time membership is tagged but no offer; an untagged price is not an offer; a membership tag wins over a pack tag", () => {
      assert.deepEqual(classifyPrice(price("p", "prod_legendary", 9900, null), legendary), { kind: "tagged_not_offer", tag: "membership" });
      assert.deepEqual(classifyPrice(price("p", "prod_pack", 299, "month"), pack), { kind: "tagged_not_offer", tag: "pack" });
      assert.deepEqual(classifyPrice(price("p", "prod_x", 299, null), product("prod_x", "Hypium pack", {})), { kind: "not_offer" });
      assert.deepEqual(classifyPrice(price("p", "prod_x", 299, null), null), { kind: "not_offer" });
      const both = product("prod_both", "Hypium pack", { ...PACK_META, overhype_membership: "true" });
      assert.deepEqual(classifyPrice(price("p", "prod_both", 299, null), both), { kind: "tagged_not_offer", tag: "membership" });
    });
  });

  // ── B3: the comparison ───────────────────────────────────────────────────

  describe("the comparison", () => {
    it("the launch catalogue matches the definition, with nothing extra and nothing to move", () => {
      const c = compareCatalogue({ ...launchCatalogue(), paymentLinks: [], readAt });
      assert.equal(c.matchesDefinition, true);
      assert.deepEqual(c.offers.map((o) => [o.offer, o.status, o.matched?.priceId]), [["pack", "matches", "price_pack"], ["monthly", "matches", "price_month"], ["annual", "matches", "price_year"]]);
      assert.deepEqual(c.extras, []);
      assert.ok(c.products.every((p) => !p.defaultIsObsolete && !p.shared), JSON.stringify(c.products));
      assert.deepEqual(c.wording, []);
      assert.equal(c.mirror, undefined, "no mirror asked for, none reported");
      assert.deepEqual(catalogueFindings(c), []);
    });

    it("the old placeholder catalogue: each offer differs, the lifetime price is extra, defaults are obsolete and the product is shared", () => {
      // The fake account's placeholder shape: one membership product with monthly, annual and lifetime, one pack product.
      const legacyMember = product("prod_m", "Legendary", { overhype_membership: "true", overhype_credits_monthly: "40", overhype_credits_annual: "400" }, { default_price: "price_m_old" });
      const legacyPack = product("prod_p", "Overhype.me Credit Pack", { overhype_credit_pack: "true", overhype_credits: "30" }, { description: "30 credits for $4.99. Credits never expire." });
      const c = compareCatalogue({
        products: [legacyMember, legacyPack],
        prices: [
          price("price_m_old", "prod_m", 399, "month"),
          price("price_m_new", "prod_m", 499, "month"),
          price("price_y_old", "prod_m", 2499, "year"),
          price("price_life", "prod_m", 9900, null),
          price("price_p_old", "prod_p", 499, null),
        ],
        paymentLinks: [{ id: "plink_1", url: "https://buy.stripe.com/x", priceIds: ["price_life", "price_unrelated"] }],
        readAt,
      });
      assert.equal(c.matchesDefinition, false);
      const byOffer = Object.fromEntries(c.offers.map((o) => [o.offer, o]));
      assert.equal(byOffer.pack!.status, "differs");
      assert.deepEqual(byOffer.pack!.differing[0]!.fields, ["amount", "product_name", "hy"]);
      assert.equal(byOffer.monthly!.status, "differs", "the Hy is wrong on both monthly prices");
      assert.equal(byOffer.annual!.status, "differs");
      assert.deepEqual(c.extras.map((x) => [x.priceId, x.reason]), [["price_life", "not_an_offer"]]);
      assert.deepEqual(c.paymentLinks, [{ id: "plink_1", url: "https://buy.stripe.com/x", priceIds: ["price_life"] }]);
      // Nothing is kept on either product yet, so neither has a default to move.
      assert.ok(c.products.every((p) => !p.defaultIsObsolete));
      assert.deepEqual(c.wording, [], "words are checked only against a price that is kept");
      const findings = catalogueFindings(c);
      assert.deepEqual(findings.map((f) => f.objectId).sort(), [
        "catalogue:annual", "catalogue:monthly", "catalogue:pack",
        "price_life", "price_m_new", "price_m_old", "price_p_old", "price_y_old",
      ]);
      assert.ok(findings.every((f) => f.kind === "catalogue_differs" && f.action === "another_action" && f.userId === null));
      assert.match(findings.find((f) => f.objectId === "price_p_old")!.sentence, /the amount, the product's name, the Hypium it grants/);
    });

    it("a missing offer, a duplicate, an obsolete default on a shared product, and contradicting words are each reported", () => {
      const cat = launchCatalogue();
      // Annual gone; a second matching monthly; the Legendary product's default is an old $3.99 price still on sale.
      cat.prices = cat.prices.filter((p) => p.id !== "price_year");
      cat.prices.push(price("price_month_2", "prod_legendary", 499, "month", { created: NOW - 10 }));
      cat.prices.push(price("price_month_old", "prod_legendary", 399, "month", { created: NOW - 20 }));
      cat.products[1] = { ...cat.products[1]!, default_price: "price_month_old" };
      cat.products[0] = { ...cat.products[0]!, description: "30 credits for $4.99" };
      const c = compareCatalogue({ ...cat, paymentLinks: [], readAt });
      const byOffer = Object.fromEntries(c.offers.map((o) => [o.offer, o]));
      assert.equal(byOffer.annual!.status, "missing");
      assert.equal(byOffer.monthly!.status, "matches");
      assert.equal(byOffer.monthly!.matched!.priceId, "price_month", "the newest of two matches is kept when neither is the default");
      assert.deepEqual(c.extras.map((x) => [x.priceId, x.reason]), [["price_month_2", "duplicate"]]);
      const legendary = c.products.find((p) => p.productId === "prod_legendary")!;
      assert.equal(legendary.defaultIsObsolete, true);
      assert.equal(legendary.shared, true);
      assert.deepEqual(c.wording.map((w) => w.says).sort(), ["$4.99", "30 credits"]);
      // The differing $3.99 is reported under monthly, and is retired too.
      assert.deepEqual(byOffer.monthly!.differing.map((d) => [d.priceId, d.fields]), [["price_month_old", ["amount"]]]);
      // The differing $3.99 beside the match is still on sale: a finding of its own (Codex, PR #1930 round 1).
      assert.deepEqual(catalogueFindings(c).map((f) => f.objectId).sort(), ["catalogue:annual", "price_month_2", "price_month_old", "prod_pack"]);
    });

    it("a differing price on sale beside a matching one keeps the account from matching, and is a finding until it goes", () => {
      const cat = launchCatalogue();
      cat.prices.push(price("price_pack_old", "prod_pack", 499, null, { created: NOW - 50 }));
      const c = compareCatalogue({ ...cat, paymentLinks: [], readAt });
      assert.equal(c.offers.find((o) => o.offer === "pack")!.status, "matches");
      assert.equal(c.matchesDefinition, false, "an old $4.99 pack still on sale is not 'exactly the approved offers'");
      const f = catalogueFindings(c);
      assert.deepEqual(f.map((x) => x.objectId), ["price_pack_old"]);
      assert.match(f[0]!.sentence, /on sale in Hypium pack's shape but differs from it in the amount/);
      // Archived, it is no longer on sale, and the account matches again.
      cat.prices[cat.prices.length - 1] = { ...cat.prices[cat.prices.length - 1]!, active: false };
      const after = compareCatalogue({ ...cat, paymentLinks: [], readAt });
      assert.equal(after.matchesDefinition, true);
      assert.deepEqual(catalogueFindings(after), []);
    });

    it("wording in another currency's symbol or a USD amount that contradicts the price is caught; correct wording is not", () => {
      const says = (description: string) => {
        const cat = launchCatalogue();
        cat.products[0] = { ...cat.products[0]!, description };
        return compareCatalogue({ ...cat, paymentLinks: [], readAt }).wording.map((w) => w.says);
      };
      assert.deepEqual(says("10 Hy for €2.99"), ["another currency"]);
      assert.deepEqual(says("10 Hy for £2.99"), ["another currency"]);
      assert.deepEqual(says("2.99 EUR"), ["another currency"]);
      assert.deepEqual(says("10 Hy for USD 4.99"), ["USD 4.99"]);
      assert.deepEqual(says("10 Hy for USD 2.99, or $2.99. One Hypium makes one Overhype."), []);
      const unit = launchCatalogue();
      unit.products[0] = { ...unit.products[0]!, unit_label: "€2.99 pack" };
      assert.deepEqual(compareCatalogue({ ...unit, paymentLinks: [], readAt }).wording.map((w) => [w.field, w.says]), [["unit_label", "another currency"]]);
    });

    it("a price on an archived product is not on sale, so it is neither an offer nor extra", () => {
      const cat = launchCatalogue();
      cat.products.push(product("prod_old", "Overhype.me Legendary Lifetime", { overhype_membership: "true" }, { active: false }));
      cat.prices.push(price("price_old_life", "prod_old", 9900, null));
      const c = compareCatalogue({ ...cat, paymentLinks: [], readAt });
      assert.equal(c.matchesDefinition, true);
      assert.deepEqual(c.extras, []);
    });

    it("the mirror is in step when it classifies every price as Stripe does, and behind price by price when not", () => {
      const cat = launchCatalogue();
      const productOf = (id: string) => cat.products.find((p) => p.id === id)!;
      const mirror = new Map(cat.prices.map((p) => [p.id, { price: p, product: productOf(p.product as string) }]));
      assert.deepEqual(compareCatalogue({ ...cat, paymentLinks: [], mirror, readAt }).mirror, { inStep: true, behind: [] });

      // Stripe archived an old price the mirror still sells, and the mirror never heard of the annual price.
      const stale = new Map(mirror);
      stale.delete("price_year");
      stale.set("price_gone", { price: price("price_gone", "prod_pack", 499, null), product: productOf("prod_pack") });
      const c = compareCatalogue({ ...cat, paymentLinks: [], mirror: stale, readAt });
      assert.equal(c.mirror!.inStep, false);
      assert.deepEqual(c.mirror!.behind.map((b) => [b.priceId, b.stripe, b.mirror]).sort(), [
        ["price_gone", "absent", "differs from pack (amount)"],
        ["price_year", "matches annual", "absent"],
      ]);
      assert.ok(catalogueFindings(c).some((f) => f.objectId === "catalogue:mirror"));
      assert.equal(compareCatalogue({ ...cat, paymentLinks: [], mirror: null, readAt }).mirror, null, "a mirror that could not be read is said so");
    });
  });

  // ── Against the fake account, the mirror table, the daily check and the routes ──

  describe("against the fake account", () => {
    const restores: Array<() => void> = [];
    let restoreEnv: (() => void) | null = null;
    let app: ReturnType<typeof createApp>;
    let account: FakeStripeAccount;
    const accountIds: string[] = [];
    const userIds: string[] = [];
    const mirrorIds: string[] = [];
    const mirrorAccounts: string[] = [];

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
      const acct = `acct_cat_${RUN}_${accountIds.length}`;
      accountIds.push(acct);
      __setStripeCheckAccountForTest(() => acct);
      __setAlertCaptureForTest(() => undefined);
      account = new FakeStripeAccount({ run: RUN + String(accountIds.length), now: Math.floor(Date.now() / 1000) - 2 * 86_400 });
      __setFakeStripeAccountForTests(account);
    });

    afterEach(async () => {
      __setFakeStripeAccountForTests(null);
      __setStripeCheckAccountForTest(null);
      __setStripeCheckDepsForTest(null);
      __setAlertCaptureForTest(null);
      while (restores.length > 0) restores.pop()!();
      restoreEnv?.();
      restoreEnv = null;
      __resetVerificationStateForTests();
      __resetStripeInitForTests();
      await __endCachedSyncForTests();
    });

    after(async () => {
      await db.delete(stripeCheckItemsTable).where(inArray(stripeCheckItemsTable.accountId, accountIds));
      await db.delete(stripeCheckCoverageTable).where(inArray(stripeCheckCoverageTable.accountId, accountIds));
      await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE));
      await db.delete(adminActionsTable).where(eq(adminActionsTable.action, "stripe_check_run"));
      if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
      for (const id of mirrorIds) {
        await db.execute(sql`DELETE FROM stripe.prices WHERE id = ${id}`);
        await db.execute(sql`DELETE FROM stripe.products WHERE id = ${id}`);
      }
      for (const id of mirrorAccounts) await db.execute(sql`DELETE FROM stripe.accounts WHERE id = ${id}`);
    });

    /** Put the placeholder catalogue the fake held before increment 2b back on the installed account (B8). */
    function placeholderValues(): void {
      const member = account.products.get(FAKE_MEMBER_PRODUCT_ID)!;
      account.products.set(FAKE_MEMBER_PRODUCT_ID, { ...member, name: "Legendary (fake account)", metadata: { ...member.metadata, overhype_credits_monthly: "40", overhype_credits_annual: "400" } });
      const pack = account.products.get(FAKE_PACK_PRODUCT_ID)!;
      account.products.set(FAKE_PACK_PRODUCT_ID, { ...pack, name: "Hypium pack (fake account)", metadata: { ...pack.metadata, overhype_credits: "30" } });
      account.prices.set(FAKE_PACK_PRICE_ID, { ...account.prices.get(FAKE_PACK_PRICE_ID)!, unit_amount: 499 });
      account.prices.set(FAKE_MEMBER_ANNUAL_PRICE_ID, { ...account.prices.get(FAKE_MEMBER_ANNUAL_PRICE_ID)!, unit_amount: 3499 });
      // The legacy lifetime price on sale again, as the placeholder catalogue had it.
      for (const [id, p] of account.prices) if (!p.recurring && p.product === FAKE_MEMBER_PRODUCT_ID) account.prices.set(id, { ...p, active: true });
    }

    /** The fake account's own launch catalogue back, as a fresh account holds it. */
    function launchValues(): void {
      const fresh = new FakeStripeAccount({ run: RUN + "fresh", now: Math.floor(Date.now() / 1000) });
      for (const [id, p] of fresh.products) account.products.set(id, p);
      for (const [id, p] of fresh.prices) account.prices.set(id, p);
    }

    async function admin(isAdmin = true): Promise<string> {
      const userId = `tp17c-${RUN}-${userIds.length}`;
      userIds.push(userId);
      await db.insert(usersTable).values({
        id: userId, email: `${userId}@test.local`, membershipTier: "registered", isAdmin,
        emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
      });
      await acceptCurrentLegal(userId);
      return createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
    }

    const openCatalogue = async () => (await db.select({ objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind, action: stripeCheckItemsTable.action })
      .from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, accountIds[accountIds.length - 1]!), eq(stripeCheckItemsTable.status, "open"), eq(stripeCheckItemsTable.kind, "catalogue_differs"))))
      .map((r) => r.objectId).sort();

    it("compares the fake account through the catalogue client: its launch catalogue matches, the placeholder catalogue differs", async () => {
      const launch = await compareTarget("test");
      assert.equal(launch.readable && launch.matchesDefinition, true, JSON.stringify(launch));
      if (launch.readable) {
        assert.deepEqual(launch.offers.map((o) => o.matched?.priceId), [FAKE_PACK_PRICE_ID, FAKE_MEMBER_MONTHLY_PRICE_ID, FAKE_MEMBER_ANNUAL_PRICE_ID]);
        assert.deepEqual(launch.extras, [], "the archived legacy lifetime price is no extra");
      }

      placeholderValues();
      const before = await compareTarget("test");
      assert.equal(before.readable, true, JSON.stringify(before));
      if (!before.readable) return;
      assert.equal(before.matchesDefinition, false);
      assert.deepEqual(before.offers.map((o) => o.status), ["differs", "differs", "differs"]);
      assert.ok(before.extras.some((x) => x.reason === "not_an_offer"), "the placeholder lifetime price is on sale and no offer");

      launchValues();
      const after = await compareTarget("test");
      assert.equal(after.readable && after.matchesDefinition, true, JSON.stringify(after));
      if (after.readable) {
        assert.deepEqual(after.offers.map((o) => o.matched?.priceId), [FAKE_PACK_PRICE_ID, FAKE_MEMBER_MONTHLY_PRICE_ID, FAKE_MEMBER_ANNUAL_PRICE_ID]);
      }
    });

    it("a read Stripe fails is 'could not be read', never a difference; live is unreachable outside the published app", async () => {
      account.failNextReads("catalogue_list");
      const failed = await compareTarget("test");
      assert.equal(failed.readable, false);
      assert.ok(!failed.readable && /outage/i.test(failed.reason), JSON.stringify(failed));
      const live = await compareTarget("live");
      assert.equal(live.readable, false, "the fake driver holds no live credential and the real one refuses live here");
    });

    it("reads the mirror from its stored Stripe objects, by account and mode", async () => {
      const acct = `acct_mirror_${RUN}`;
      const pid = `prod_mirror_${RUN}`;
      const prid = `price_mirror_${RUN}`;
      mirrorIds.push(pid, prid);
      mirrorAccounts.push(acct);
      await db.execute(sql`INSERT INTO stripe.accounts (_raw_data, first_synced_at, _last_synced_at) VALUES (${JSON.stringify({ id: acct, object: "account" })}::jsonb, now(), now()) ON CONFLICT DO NOTHING`);
      await db.execute(sql`INSERT INTO stripe.products (_raw_data, _account_id) VALUES (${JSON.stringify(product(pid, "Hypium pack", PACK_META))}::jsonb, ${acct})`);
      await db.execute(sql`INSERT INTO stripe.prices (_raw_data, _account_id) VALUES (${JSON.stringify(price(prid, pid, 299, null, { transform_quantity: { divide_by: 10, round: "up" } }))}::jsonb, ${acct})`);
      const mirror = await readMirror(acct, false);
      assert.deepEqual([...mirror.keys()], [prid]);
      const row = mirror.get(prid)!;
      // The stored object carries what the classification reads: the transform makes it no match.
      assert.deepEqual(classifyPrice(row.price, row.product), { kind: "differs", offer: "pack", fields: ["billing"] });
      assert.equal((await readMirror(acct, true)).size, 0, "the other mode's mirror is another read");
      assert.equal((await readMirror("acct_someone_else", false)).size, 0, "another account's rows are not this account's mirror");
    });

    it("the daily check records the differences as one kind, repairs none, and resolves them once a readable comparison stops making them", async () => {
      __setStripeCheckDepsForTest({ missedEvents: async () => [] });
      // The mirror holds the launch catalogue, as start-up fills it; the account then drifts from it.
      await fillFakeCatalogueMirror();
      placeholderValues();
      const first = await runStripeCheck({ kind: "schedule" });
      assert.equal(first.complete, true, "the catalogue never makes the payments read incomplete");
      assert.equal(first.catalogue?.readable, true);
      const found = await openCatalogue();
      assert.ok(found.includes("catalogue:pack") && found.includes("catalogue:monthly") && found.includes("catalogue:annual"), found.join());
      assert.equal(first.repaired ?? 0, 0, "the check repairs nothing in the catalogue");

      const view = await readStripeCheckView();
      const item = view.items.find((i) => i.kind === "catalogue_differs")!;
      assert.equal(item.title, "Offers differ from the approved prices");
      assert.equal(item.repairable, false);
      assert.match(item.todo, /Offers on this page/);
      assert.ok(item.links.some((l) => /\/products$/.test(l.href)), JSON.stringify(item.links));

      // Stripe stops answering the catalogue: the open findings stay open and the payments read is still complete.
      account.failNextReads("catalogue_list"); // one failed list makes the whole read unreadable
      const blind = await runStripeCheck({ kind: "schedule" });
      assert.equal(blind.complete, true);
      assert.equal(blind.catalogue?.readable, false);
      assert.deepEqual(await openCatalogue(), found, "an unreadable catalogue resolves nothing");

      assert.ok(found.includes("catalogue:mirror"), "the first run found the mirror out of step too");

      launchValues();
      // A comparison that reads no mirror leaves the mirror's item open; the rest still resolve (Codex, PR #1930 round 1).
      const realCatalogue = (await import("../lib/stripeCatalogue/index.js")).compareTarget;
      __setStripeCheckDepsForTest({ missedEvents: async () => [], catalogue: async (l) => {
        const c = await realCatalogue(l ? "live" : "test");
        return c.readable ? { ...c, mirror: null } : c;
      } });
      const noMirror = await runStripeCheck({ kind: "schedule" });
      assert.equal(noMirror.catalogue?.readable && noMirror.catalogue.mirrorInStep, null);
      assert.deepEqual(await openCatalogue(), ["catalogue:mirror"], "the offers resolve; the mirror's item stays open, unread");
      __setStripeCheckDepsForTest({ missedEvents: async () => [] });

      // The account back at the launch catalogue the mirror holds: a readable comparison that reads the mirror resolves the rest.
      const fixed = await runStripeCheck({ kind: "schedule" });
      assert.equal(fixed.catalogue?.readable && fixed.catalogue.mirrorInStep, true);
      assert.deepEqual(await openCatalogue(), [], "a readable comparison resolves what it no longer finds");
    });

    it("the admin routes list the targets and compare one; a non-admin and an unreachable target are refused", async () => {
      const adminSid = await admin(true);
      const plainSid = await admin(false);

      const targets = await request(app).get("/api/admin/stripe/catalogue").set("authorization", `Bearer ${adminSid}`);
      assert.equal(targets.status, 200, JSON.stringify(targets.body));
      assert.deepEqual(targets.body.targets.map((t: { target: string }) => t.target), ["test"], "live is listed only by the published app");
      assert.equal(targets.body.targets[0].active, true);
      assert.equal(targets.body.offers.length, 3);

      const compared = await request(app).get("/api/admin/stripe/catalogue/compare?target=test").set("authorization", `Bearer ${adminSid}`);
      assert.equal(compared.status, 200, JSON.stringify(compared.body));
      assert.equal(compared.body.comparison.readable, true);
      assert.equal(compared.body.target.label, "Fake Stripe account (tests)");

      assert.equal((await request(app).get("/api/admin/stripe/catalogue/compare?target=live").set("authorization", `Bearer ${adminSid}`)).status, 404);
      assert.equal((await request(app).get("/api/admin/stripe/catalogue/compare?target=other").set("authorization", `Bearer ${adminSid}`)).status, 400);
      assert.equal((await request(app).get("/api/admin/stripe/catalogue").set("authorization", `Bearer ${plainSid}`)).status, 403);
      assert.equal((await request(app).get("/api/admin/stripe/catalogue/compare?target=test").set("authorization", `Bearer ${plainSid}`)).status, 403);
    });
  });
});
