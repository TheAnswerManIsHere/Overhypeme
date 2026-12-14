/**
 * @purpose A member's own credit statement (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): one line per change with the balance after it, a picture's spend and return as one line, no bookkeeping rows, always one reading of the ledger, every line reachable, and only the session's own account with only member-safe fields.
 * @subsystem membership
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db } from "@workspace/db";
import { creditLedgerTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE, memberCreditStatementSchema } from "@workspace/api-zod";
import { eq, inArray, like } from "drizzle-orm";

import memberCreditsRouter from "../routes/memberCredits.js";
import { applyAdminAdjustment, creditBalance } from "../lib/credits/ledger.js";
import { memberCreditStatement } from "../lib/credits/statement.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";

const PREFIX = "t-mcs-";
const factIds: number[] = [];

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  // Created unverified, so the free credit is granted only where a test asks for it.
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them",
    emailVerifiedAt: null, onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function grant(userId: string, kind: "admin_grant" | "pack_grant" | "membership_grant" | "free_grant", credits: number): Promise<number> {
  const [row] = await db.insert(creditLedgerTable).values({ userId, kind, credits, ref: `${kind}-${randomUUID()}`, ...(kind === "admin_grant" ? { note: "test", actorLabel: "test" } : {}) }).returning({ id: creditLedgerTable.id });
  return row!.id;
}

async function fact(active = true): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-stares a ledger ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} audits the sun." }),
  );
  factIds.push(f.id);
  if (!active) await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.id));
  return f.id;
}

async function attempt(userId: string, factId: number): Promise<number> {
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, generationMode: "t2i", subjectRenderMode: "human_subject_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x",
  } as never).returning({ id: imagePromptAttemptsTable.id });
  return row!.id;
}

async function spend(userId: string, attemptId: number, lotId: number): Promise<void> {
  await db.insert(creditLedgerTable).values({ userId, kind: "picture_spend", credits: -1, ref: `picture:${attemptId}`, lotId });
}
async function giveBack(userId: string, attemptId: number, lotId: number): Promise<void> {
  await db.insert(creditLedgerTable).values({ userId, kind: "picture_return", credits: 1, ref: `picture:${attemptId}`, lotId });
}

/** The statement's own arithmetic: each line's balance after is the one before plus its amount, ending at the ledger's sum. */
function assertReconciles(s: { balance: number; lines: Array<{ credits: number; balanceAfter: number }> }): void {
  const oldestFirst = [...s.lines].reverse();
  for (let i = 1; i < oldestFirst.length; i++) {
    assert.equal(oldestFirst[i]!.balanceAfter, oldestFirst[i - 1]!.balanceAfter + oldestFirst[i]!.credits, `line ${i} continues the line before it`);
  }
  if (s.lines.length) assert.equal(s.lines[0]!.balanceAfter, s.balance, "the newest line ends at the balance");
}

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
}

describe("a member's credit statement (Issue #1461)", () => {
  before(cleanup);
  after(cleanup);

  it("every kind a member meets is one line, deficit bookkeeping is none, and the newest balance is the ledger's sum", async () => {
    const userId = await member();
    await db.update(usersTable).set({ emailVerifiedAt: new Date() }).where(eq(usersTable.id, userId)); // the free credit
    const pack = await grant(userId, "pack_grant", 10);
    const ref = `pi_${randomUUID()}`;
    await db.insert(creditLedgerTable).values({ userId, kind: "reversal", credits: -12, ref: `${ref}#1`, lotId: pack });
    const membership = await grant(userId, "membership_grant", 5);
    // A deficit repayment pair: never a line, never a change to the balance.
    await db.insert(creditLedgerTable).values([
      { userId, kind: "deficit_repay", credits: -2, ref: `deficit:${pack}#1`, lotId: membership },
      { userId, kind: "deficit_settle", credits: 2, ref: `deficit:${pack}#1`, lotId: pack },
    ]);
    await db.insert(creditLedgerTable).values({ userId, kind: "reversal_release", credits: 3, ref: `${ref}#2`, lotId: pack });
    await applyAdminAdjustment({ userId, credits: 4, note: "goodwill", requestId: randomUUID(), admin: { id: userId, label: "Admin Name" } });

    const s = await memberCreditStatement(userId, 100);
    assert.deepEqual(s.lines.map((l) => [l.kind, l.credits]).reverse(), [
      ["free_grant", 1], ["pack_grant", 10], ["reversal", -12], ["membership_grant", 5], ["reversal_release", 3], ["admin_grant", 4],
    ]);
    assert.equal(s.balance, await creditBalance(userId));
    assert.equal(s.balance, 11);
    assertReconciles(s);
    assert.equal(s.hasOlder, false);
  });

  it("a balance below zero is shown as it is, and the lines still reconcile", async () => {
    const userId = await member();
    const pack = await grant(userId, "pack_grant", 2);
    await db.insert(creditLedgerTable).values({ userId, kind: "reversal", credits: -5, ref: `pi_${randomUUID()}#1`, lotId: pack });
    const s = await memberCreditStatement(userId, 10);
    assert.equal(s.balance, -3);
    assertReconciles(s);
  });

  it("a picture is one line at its request: −1 in progress, −1 delivered, 0 when its credit came back, even with a grant landing in between (scope C1)", async () => {
    const userId = await member();
    const lot = await grant(userId, "admin_grant", 10);
    const f = await fact();
    const failed = await attempt(userId, f);
    await spend(userId, failed, lot);
    await grant(userId, "admin_grant", 5);
    await giveBack(userId, failed, lot);
    const done = await attempt(userId, f);
    await spend(userId, done, lot);
    await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: "/objects/t.png" }).where(eq(imagePromptAttemptsTable.id, done));
    const pending = await attempt(userId, f);
    await spend(userId, pending, lot);

    const s = await memberCreditStatement(userId, 10);
    assert.deepEqual(s.lines.map((l) => [l.kind, l.credits, l.picture?.state ?? null, l.balanceAfter]).reverse(), [
      ["admin_grant", 10, null, 10],
      ["picture", 0, "returned", 10],
      ["admin_grant", 5, null, 15],
      ["picture", -1, "delivered", 14],
      ["picture", -1, "in_progress", 13],
    ]);
    assert.ok(s.lines.filter((l) => l.kind === "picture").every((l) => l.picture?.slug === null), "no Overhype page exists for any of them, so none links (#1491, Q8: 1)");
    assert.equal(s.balance, await creditBalance(userId));
  });

  it("an Overhype's line carries its own page's slug, only when its owner could open that page (#1491)", async () => {
    const userId = await member();
    const someoneElse = await member();
    const lot = await grant(userId, "admin_grant", 10);
    const live = await fact();
    const gone = await fact(false);
    const overhype = async (factId: number, extra: Record<string, unknown> = {}, owner = userId) => {
      const a = await attempt(userId, factId);
      await spend(userId, a, lot);
      const slug = randomUUID().replace(/-/g, "").slice(0, 12);
      await db.insert(userAiImagesTable).values({ userId: owner, factId, gender: "neutral", storagePath: `/objects/${randomUUID()}.png`, imageType: "member_picture", attemptId: a, permalinkSlug: slug, ...extra } as never);
      return slug;
    };
    const first = await overhype(live, { isPublic: true });
    const second = await overhype(live); // private: its owner may open it
    const deleted = await overhype(live, { deletedAt: new Date() });
    const ofHiddenFact = await overhype(gone);
    const notMine = await overhype(live, {}, someoneElse);

    const s = await memberCreditStatement(userId, 10);
    const oldestFirst = [...s.lines].reverse().filter((l) => l.kind === "picture");
    assert.deepEqual(oldestFirst.map((l) => [l.picture?.state, l.picture?.slug, l.credits]), [
      ["delivered", first, -1],
      ["delivered", second, -1],
      ["delivered", null, -1],
      ["delivered", ofHiddenFact, -1],
      ["delivered", null, -1],
    ], "two Overhypes of one fact each open their own page, as does one whose fact is off (its owner's alone, Phase 17 plan 1, Amendment 1); a deleted one and another member's link nothing");
    assert.ok(![deleted, notMine].some((slug) => JSON.stringify(s).includes(slug)), "an unopenable page's slug never reaches the statement");
    assertReconciles(s);
  });

  it("an admin removal across several lots is one line", async () => {
    const userId = await member();
    await grant(userId, "admin_grant", 1);
    await grant(userId, "admin_grant", 1);
    await applyAdminAdjustment({ userId, credits: -2, note: "typo", requestId: randomUUID(), admin: { id: userId, label: "Admin Name" } });
    const s = await memberCreditStatement(userId, 10);
    assert.deepEqual(s.lines.map((l) => [l.kind, l.credits]), [["admin_debit", -2], ["admin_grant", 1], ["admin_grant", 1]]);
  });

  it("every line is reachable however long the history, and each answer says whether older lines remain (scope C5)", async () => {
    const userId = await member();
    await db.insert(creditLedgerTable).values(Array.from({ length: 450 }, (_, i) => ({ userId, kind: "admin_grant" as const, credits: 1, ref: `bulk-${i}-${randomUUID()}`, note: "test", actorLabel: "test" })));
    const first = await memberCreditStatement(userId, 10);
    assert.equal(first.lines.length, 10);
    assert.equal(first.hasOlder, true);
    const all = await memberCreditStatement(userId, 460);
    assert.equal(all.lines.length, 450);
    assert.equal(all.hasOlder, false);
    assert.equal(all.lines.at(-1)!.balanceAfter, 1, "the oldest line is reached");
    assertReconciles(all);
  });

  it("a filter keeps lines by the words shown, after the balances are computed, and finds an older match (plan PLAN_SEARCH_AND_FILTER.md §3)", async () => {
    const userId = await member();
    // An old pack, then more support grants than one page, newest last.
    await grant(userId, "pack_grant", 5);
    for (let i = 0; i < 15; i++) await grant(userId, "admin_grant", 1);
    const unfiltered = await memberCreditStatement(userId, 1000);
    const packLine = unfiltered.lines.find((l) => l.kind === "pack_grant")!;
    assert.equal(unfiltered.matches, null, "no filter, no match count");

    const s = await memberCreditStatement(userId, 10, undefined, undefined, "PACK credit");
    assert.deepEqual(s.lines.map((l) => [l.kind, l.balanceAfter]), [["pack_grant", packLine.balanceAfter]], "the older match is found, with the balance it showed unfiltered");
    assert.equal(s.balance, unfiltered.balance, "the account balance does not change");
    assert.equal(s.matches, 1);
    assert.equal(s.hasOlder, false);

    const support = await memberCreditStatement(userId, 10, undefined, undefined, "support added");
    assert.equal(support.lines.length, 10, "the page counts kept lines");
    assert.equal(support.hasOlder, true);
    assert.equal(support.matches, 15);
    assert.equal((await memberCreditStatement(userId, 10, undefined, undefined, "pack nowhere")).lines.length, 0, "every word counts");
    assert.equal((await memberCreditStatement(userId, 10, undefined, undefined, "pack_grant")).lines.length, 0, "the stored kind is not a word the member sees");

    const app = buildTestApp({ kind: "authenticated", userId }, memberCreditsRouter);
    const res = await request(app).get("/api/me/credits").query({ q: "credit pack" });
    assert.equal(res.status, 200);
    memberCreditStatementSchema.parse(res.body);
    assert.equal(res.body.matches, 1);
    assert.equal((await request(app).get("/api/me/credits").query({ q: "x".repeat(101) })).status, 400);
  });

  it("a change between two requests leaves the second answer one consistent reading (scope C3)", async () => {
    const userId = await member();
    const lot = await grant(userId, "admin_grant", 20);
    const f = await fact();
    const a = await attempt(userId, f);
    await spend(userId, a, lot);
    for (let i = 0; i < 10; i++) await grant(userId, "admin_grant", 1);
    const before = await memberCreditStatement(userId, 10);
    assert.equal(before.balance, 29);
    assertReconciles(before);
    // The picture fails and a pack lands before Show more.
    await giveBack(userId, a, lot);
    await grant(userId, "pack_grant", 3);
    const after = await memberCreditStatement(userId, 20);
    assert.equal(after.balance, 33);
    assert.equal(after.lines.length, 13);
    assertReconciles(after);
    assert.equal(after.lines.at(-1)!.balanceAfter, 20);
  });

  describe("GET /api/me/credits", () => {
    it("serves only the session's own account, with only member-safe fields", async () => {
      const mine = await member();
      const theirs = await member();
      await applyAdminAdjustment({ userId: mine, credits: 3, note: "PRIVATE-NOTE", requestId: randomUUID(), admin: { id: mine, label: "PRIVATE-ADMIN" } });
      await grant(mine, "pack_grant", 2);
      await grant(theirs, "pack_grant", 7);
      const res = await request(buildTestApp({ kind: "authenticated", userId: mine }, memberCreditsRouter)).get("/api/me/credits");
      assert.equal(res.status, 200);
      assert.equal(res.headers["cache-control"]?.includes("no-store"), true);
      memberCreditStatementSchema.parse(res.body);
      assert.equal(res.body.balance, 5);
      const text = JSON.stringify(res.body);
      for (const secret of ["PRIVATE-NOTE", "PRIVATE-ADMIN", "pack_grant-", "lotId", "ref", "note", "actor"]) {
        assert.equal(text.includes(secret), false, `the response never carries ${secret}`);
      }
    });

    it("ignores any attempt to name another account, and refuses the unauthenticated and a bad limit", async () => {
      const mine = await member();
      const theirs = await member();
      await grant(theirs, "pack_grant", 7);
      const app = buildTestApp({ kind: "authenticated", userId: mine }, memberCreditsRouter);
      assert.equal((await request(app).get(`/api/me/credits?userId=${theirs}`)).status, 400);
      assert.equal((await request(app).get("/api/me/credits?limit=0")).status, 400);
      assert.equal((await request(app).get("/api/me/credits?limit=abc")).status, 400);
      assert.equal((await request(app).get("/api/me/credits?limit=20")).body.balance, 0);
      assert.equal((await request(buildTestApp({ kind: "unauthenticated" }, memberCreditsRouter)).get("/api/me/credits")).status, 401);
    });
  });
});
