/**
 * @purpose Every Hypium history line says exactly what happened (Issue #1921, plan PLAN_CREDIT_HISTORY_WORDS.md): one words function over a line's kind and its recorded facts, read by the member's statement, the Activity feed (enriched when read) and the admin view; every sellable offer has its own words for its grant, its take-backs and its returns; the search matches exactly the words shown; and no member sees a payment id.
 * @subsystem membership
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  CREDIT_MEMBERSHIP_PERIODS, CREDIT_MOVEMENT_CAUSES, CREDIT_PURCHASE_KINDS,
  activityFeedTable, creditLedgerTable, creditMovementCausesTable, creditPurchasesTable, usersTable,
  type CreditMovementCause,
} from "@workspace/db/schema";
import {
  CREDIT_KINDS, CREDIT_LINE_CAUSES, MEMBER_PICTURE_STATES, creditLineWords, memberCreditStatementSchema,
  type CreditLineFacts,
} from "@workspace/api-zod";
import { eq, like } from "drizzle-orm";

import activityRouter from "../routes/activity.js";
import adminCreditsRouter from "../routes/adminCredits.js";
import memberCreditsRouter from "../routes/memberCredits.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { recordActivity } from "../lib/activity.js";
import { memberCreditStatement } from "../lib/credits/statement.js";
import { planOfPeriod } from "../lib/credits/lineFacts.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "t-chw-";

/** The words a line falls back to when nothing is on record: never what a sellable offer's own line reads. */
const GENERIC = [
  /Legendary Hypium from a membership payment/,
  /your Legendary payment/,
  /\byour payment\b(?! for)/,
  /previously taken back/,
];

/** The Hypium rule (Phase 17 plan 2, A1; PR #1925): a mass noun, "Hy" after a number, never "credit". */
function assertHypiumRule(words: string): void {
  assert.doesNotMatch(words, /credit/i, words);
  assert.doesNotMatch(words, /Hypiums|\ba Hypium\b(?! pack)|\d+ Hypium\b(?! pack)/, words);
}

const facts = (over: Partial<CreditLineFacts>): CreditLineFacts => ({ purchase: null, plan: null, packs: null, cause: null, ...over });

/**
 * Every offer the grant paths can sell today, enumerated from what the database can record, so a purchase kind
 * or a billing period added there appears here unasked: a pack, and a membership for each period that names one
 * plan. Phase 17 plan 2's catalogue definition (B1) replaces this enumeration once it exists.
 */
function sellableOffers(): Array<{ name: string; facts: CreditLineFacts; mustName: RegExp }> {
  const offers: Array<{ name: string; facts: CreditLineFacts; mustName: RegExp }> = [];
  for (const kind of CREDIT_PURCHASE_KINDS) {
    if (kind === "pack") offers.push({ name: "a Hypium pack", facts: facts({ purchase: "pack", packs: 1 }), mustName: /Hypium pack/ });
    else {
      for (const period of CREDIT_MEMBERSHIP_PERIODS) {
        if (period === "mixed") continue; // a record of several periods, never something sold
        const plan = planOfPeriod(period);
        offers.push({ name: `membership (${period})`, facts: facts({ purchase: kind, plan }), mustName: /Legendary (Monthly|Annual)/ });
      }
    }
  }
  return offers;
}

/** Every line an offer's sale can produce, and what is wrong with any that reads generically. */
function offerProblems(offer: { name: string; facts: CreditLineFacts; mustName: RegExp }): string[] {
  const lines: Array<[string, string]> = [];
  const grantKind = offer.facts.purchase === "pack" ? "pack_grant" : "membership_grant";
  lines.push([`${offer.name}: grant`, creditLineWords(grantKind, offer.facts)]);
  for (const cause of ["refund", "dispute", "both"] as const) lines.push([`${offer.name}: taken back (${cause})`, creditLineWords("reversal", { ...offer.facts, cause })]);
  for (const cause of ["refund_failed", "dispute_closed"] as const) lines.push([`${offer.name}: given back (${cause})`, creditLineWords("reversal_release", { ...offer.facts, cause })]);
  const problems: string[] = [];
  for (const [what, words] of lines) {
    if (!offer.mustName.test(words)) problems.push(`${what} does not name what was bought: "${words}"`);
    if (GENERIC.some((g) => g.test(words))) problems.push(`${what} reads generically: "${words}"`);
  }
  return problems;
}

describe("Issue #1921: every Hypium history line says what happened", () => {
  describe("the words", () => {
    it("are Q5's, as approved", () => {
      const monthly = facts({ purchase: "membership", plan: "monthly" });
      const annual = facts({ purchase: "membership", plan: "annual" });
      const packs = (n: number | null) => facts({ purchase: "pack", packs: n });
      assert.equal(creditLineWords("membership_grant", monthly), "Legendary Monthly Hypium from this month's membership payment");
      assert.equal(creditLineWords("membership_grant", annual), "Legendary Annual Hypium from this year's membership payment");
      assert.equal(creditLineWords("pack_grant", packs(3)), "You bought 3 Hypium packs");
      assert.equal(creditLineWords("pack_grant", packs(1)), "You bought 1 Hypium pack");
      assert.equal(creditLineWords("pack_grant", packs(null)), "You bought 1 Hypium pack", "an unfilled pack reads as one pack");
      assert.equal(creditLineWords("picture", null, "delivered"), "You generated an Overhype");
      assert.equal(creditLineWords("picture", null, "in_progress"), "You started an Overhype; it's still being made");
      assert.equal(creditLineWords("picture", null, "returned"), "Your Overhype couldn't be made, so we returned the 1 Hy it cost");
      assert.equal(creditLineWords("picture_removed_return"), "We removed your Overhype and returned the 1 Hy it cost");
      assert.equal(creditLineWords("free_grant"), "Free Hypium for verifying your account");
      assert.equal(creditLineWords("admin_grant"), "Overhype support added Hypium to your account");
      assert.equal(creditLineWords("admin_debit"), "Overhype support removed Hypium from your account");
      assert.equal(creditLineWords("reversal", { ...monthly, cause: "refund" }), "Taken back because your payment for Legendary Monthly was refunded");
      assert.equal(creditLineWords("reversal", { ...annual, cause: "dispute" }), "Taken back because your payment for Legendary Annual was disputed");
      assert.equal(creditLineWords("reversal", { ...packs(3), cause: "both" }), "Taken back because your payment for your Hypium packs was refunded or disputed");
      assert.equal(creditLineWords("reversal", { ...packs(1), cause: null }), "Taken back because your payment for your Hypium pack was refunded or disputed", "no cause on record: never one named (Q6)");
      assert.equal(creditLineWords("reversal_release", { ...monthly, cause: "dispute_closed" }), "Given back after the dispute on your payment for Legendary Monthly was closed");
      assert.equal(creditLineWords("reversal_release", { ...annual, cause: "refund_failed" }), "Given back because the refund for your payment for Legendary Annual didn't go through");
      assert.equal(creditLineWords("reversal_release", { ...annual, cause: "unknown" }), "We returned Hypium previously taken back for your payment for Legendary Annual");
      assert.equal(creditLineWords("membership_grant", facts({ purchase: "membership" })), "Legendary Hypium from a membership payment", "plan not known (Q9)");
      assert.equal(creditLineWords("reversal", facts({ purchase: "membership", cause: "refund" })), "Taken back because your Legendary payment was refunded");
      assert.equal(creditLineWords("deficit_repay"), "Used to pay off a balance that had gone below zero");
      assert.equal(creditLineWords("deficit_repay_return"), "Given back: no longer needed to pay off a balance below zero");
    });

    it("every ledger kind, with every combination of facts it can carry, follows the Hypium rule and never reads as a code", () => {
      const purchases = [null, "pack", "membership"] as const;
      const plans = [null, "monthly", "annual"] as const;
      const causes = [null, ...CREDIT_LINE_CAUSES];
      for (const kind of CREDIT_KINDS) {
        for (const purchase of purchases) for (const plan of plans) for (const packs of [null, 1, 2]) for (const cause of causes) {
          const words = creditLineWords(kind, facts({ purchase, plan, packs, cause }));
          assert.notEqual(words, kind, `${kind} has words`);
          assertHypiumRule(words);
        }
      }
      for (const state of MEMBER_PICTURE_STATES) assertHypiumRule(creditLineWords("picture", null, state));
    });

    it("the words' causes are the database's causes", () => {
      assert.deepEqual([...CREDIT_LINE_CAUSES].sort(), [...CREDIT_MOVEMENT_CAUSES].sort());
    });
  });

  // David, 2026-12-15: "if a new item is added to the price sheet, we can't merge it until we make sure we have an
  // appropriate message." Required CI runs this file.
  describe("the price list: every sellable offer has its own words", () => {
    it("today's offers are a pack, Legendary Monthly and Legendary Annual", () => {
      assert.deepEqual(sellableOffers().map((o) => o.name), ["a Hypium pack", "membership (month)", "membership (year)"]);
    });

    it("every offer's grant, take-backs and returns name what was bought, never generically", () => {
      const problems = sellableOffers().flatMap(offerProblems);
      assert.deepEqual(problems, []);
    });

    it("an offer with no words of its own fails (negative case)", () => {
      // A planted offer whose facts the words cannot name: a membership with no plan, as a new plan without words would read.
      const planted = { name: "a planted plan", facts: facts({ purchase: "membership", plan: null }), mustName: /Legendary (Monthly|Annual)/ };
      assert.ok(offerProblems(planted).length > 0);
    });
  });

  describe("the surfaces", () => {
    const cleanup = async () => {
      await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
      await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    };
    before(cleanup);
    after(cleanup);

    async function member(opts: { admin?: boolean } = {}): Promise<{ id: string; bearer: string }> {
      const id = `${PREFIX}${randomUUID()}`;
      await db.insert(usersTable).values({
        id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them", isAdmin: opts.admin ?? false,
        membershipTier: opts.admin ? "legendary" : "registered", emailVerifiedAt: null, onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
      });
      const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t", isAdmin: opts.admin }, id);
      return { id, bearer };
    }

    /** A purchase with its grant, as `applyPack` writes them, minus the facts unless given. */
    async function purchase(userId: string, kind: "pack" | "membership", over: { membershipPeriod?: "month" | "year" | "mixed" | null; packCount?: number | null } = {}) {
      const pi = `pi_${PREFIX}${randomUUID()}`;
      const [lot] = await db.insert(creditLedgerTable).values({ userId, kind: kind === "pack" ? "pack_grant" : "membership_grant", credits: 30, ref: kind === "pack" ? pi : `in_${pi}` }).returning({ id: creditLedgerTable.id });
      const [p] = await db.insert(creditPurchasesTable).values({
        userId, kind, providerRef: pi, credits: 30, amountCents: 500, currency: "usd", livemode: false, lotId: lot!.id,
        invoiceId: kind === "membership" ? `in_${pi}` : null, membershipPeriod: over.membershipPeriod ?? null, packCount: over.packCount ?? null,
      }).returning({ id: creditPurchasesTable.id });
      return { pi, lotId: lot!.id, purchaseId: p!.id };
    }

    async function move(userId: string, p: { pi: string; lotId: number }, kind: "reversal" | "reversal_release", credits: number, n: number, cause?: CreditMovementCause): Promise<number> {
      const [row] = await db.insert(creditLedgerTable).values({ userId, kind, credits, ref: `${p.pi}#${n}`, lotId: p.lotId }).returning({ id: creditLedgerTable.id });
      if (cause) await db.insert(creditMovementCausesTable).values({ ledgerId: row!.id, cause });
      return row!.id;
    }

    it("the statement carries each line's facts, words them, and the search finds them on an older line; no payment id reaches a member", async () => {
      const { id: userId } = await member();
      const monthly = await purchase(userId, "membership", { membershipPeriod: "month" });
      await move(userId, monthly, "reversal", -10, 1, "refund");
      const pack = await purchase(userId, "pack", { packCount: 1 });
      await move(userId, pack, "reversal", -30, 1, "dispute");
      await move(userId, pack, "reversal_release", 30, 2, "dispute_closed");
      for (let i = 0; i < 12; i++) await db.insert(creditLedgerTable).values({ userId, kind: "admin_grant", credits: 1, ref: `adm-${randomUUID()}`, note: "n", actorLabel: "a" });

      const s = await memberCreditStatement(userId, 100);
      const words = s.lines.map((l) => creditLineWords(l.kind, l.facts, l.picture?.state ?? null));
      assert.ok(words.includes("Legendary Monthly Hypium from this month's membership payment"), words.join("\n"));
      assert.ok(words.includes("Taken back because your payment for Legendary Monthly was refunded"));
      assert.ok(words.includes("Taken back because your payment for your Hypium pack was disputed"));
      assert.ok(words.includes("Given back after the dispute on your payment for your Hypium pack was closed"));

      const found = await memberCreditStatement(userId, 10, undefined, undefined, "legendary monthly");
      assert.deepEqual(found.lines.map((l) => l.kind).sort(), ["membership_grant", "reversal"], "found beyond the first page");
      assert.equal((await memberCreditStatement(userId, 10, undefined, undefined, "refunded")).matches, 1);

      const app = buildTestApp({ kind: "authenticated", userId }, memberCreditsRouter);
      const res = await request(app).get("/api/me/credits").query({ limit: 100 });
      assert.equal(res.status, 200);
      memberCreditStatementSchema.parse(res.body);
      const body = JSON.stringify(res.body);
      for (const secret of [monthly.pi, pack.pi, '"lotId"', '"note"', '"actorLabel"', '"ref"', '"providerRef"']) assert.ok(!body.includes(secret), `no ${secret} reaches a member`);
    });

    it("an Overhype whose attempt is gone, with no return, reads as generated with no link", async () => {
      const { id: userId } = await member();
      const lot = await db.insert(creditLedgerTable).values({ userId, kind: "admin_grant", credits: 5, ref: `adm-${randomUUID()}`, note: "n", actorLabel: "a" }).returning({ id: creditLedgerTable.id });
      await db.insert(creditLedgerTable).values({ userId, kind: "picture_spend", credits: -1, ref: "picture:987654321098", lotId: lot[0]!.id });
      const s = await memberCreditStatement(userId, 10);
      const line = s.lines.find((l) => l.kind === "picture")!;
      assert.deepEqual(line.picture, { state: "delivered", slug: null });
      assert.equal(creditLineWords(line.kind, line.facts, line.picture!.state), "You generated an Overhype");
    });

    it("an older Activity entry moves from the generic words to Monthly when its purchase is filled in, and is found by them", async () => {
      const app: Express = express();
      app.use(express.json());
      app.use(authMiddleware);
      app.use(activityRouter);
      const { id: userId, bearer } = await member();
      const p = await purchase(userId, "membership");
      await recordActivity(db, { userId, kind: "credits_arrived", key: `credits:membership_grant:${p.lotId}`, data: { lineKind: "membership_grant", credits: 30 }, at: new Date() });
      const feed = (q?: string) => request(app).get(`/activity-feed${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`).set("authorization", `Bearer ${bearer}`);

      const before = await feed();
      assert.equal(before.status, 200);
      const entry = before.body.entries[0];
      assert.deepEqual(entry.details, [{ label: "From", value: "Legendary Hypium from a membership payment" }]);
      assert.equal((await feed("monthly")).body.total, 0);

      await db.update(creditPurchasesTable).set({ membershipPeriod: "month" }).where(eq(creditPurchasesTable.id, p.purchaseId));
      const after = await feed();
      assert.deepEqual(after.body.entries[0].details, [{ label: "From", value: "Legendary Monthly Hypium from this month's membership payment" }]);
      assert.equal(after.body.entries[0].id, entry.id, "the same entry");
      assert.equal(after.body.entries[0].createdAt, entry.createdAt);
      assert.equal(after.body.entries[0].read, entry.read);
      assert.equal((await feed("legendary monthly")).body.total, 1);
      const [stored] = await db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, userId));
      assert.deepEqual(stored!.metadata, { lineKind: "membership_grant", credits: 30 }, "nothing was copied into the stored entry");
    });

    it("the admin view returns each entry's facts and words it as the member reads it", async () => {
      const app: Express = express();
      app.use(express.json());
      app.use(authMiddleware);
      app.use("/api", adminCreditsRouter);
      const admin = await member({ admin: true });
      const { id: userId } = await member();
      const p = await purchase(userId, "membership", { membershipPeriod: "year" });
      await move(userId, p, "reversal", -30, 1, "refund");
      const res = await request(app).get(`/api/admin/users/${userId}/credits`).set("authorization", `Bearer ${admin.bearer}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const words = (res.body.entries as Array<{ kind: string; facts: CreditLineFacts | null }>).map((e) => creditLineWords(e.kind, e.facts));
      assert.deepEqual(words.sort(), [
        "Legendary Annual Hypium from this year's membership payment",
        "Taken back because your payment for Legendary Annual was refunded",
      ]);
    });
  });
});
