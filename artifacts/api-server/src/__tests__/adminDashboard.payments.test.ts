/**
 * The dashboard's money and moderation definitions (launch Phase 13, increment
 * 1; PR #1518 round 1):
 *  - payment disputes are read in the current Stripe mode only: a dispute on a
 *    source from the other mode neither counts nor is read from Stripe;
 *  - paying members are live-mode sources the membership policy accepts now,
 *    once per person — not lifecycle labels: an expired grace, an open dispute
 *    and a complimentary grant do not count, a lifetime payment does;
 *  - a render awaits approval only when it is the newest of its picture,
 *    finished, drawn from the current content, and not already the pick.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { entitlementSourceDisputesTable, membershipEntitlementsTable, usersTable } from "@workspace/db/schema";
import { inArray, like, sql } from "drizzle-orm";

import { __resetDashboardCacheForTest, dashboardNumbers, dashboardSummary, rendersAwaitingApproval } from "../lib/adminDashboard.js";
import { isLiveMode } from "../lib/stripeClient.js";

const PREFIX = "tdashpay-";
const DAY = 86_400_000;

async function user(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test`, profileImageUrl: null });
  return id;
}

async function token(): Promise<number> {
  const [t] = (await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows;
  return Number(t!.t);
}

type Source = Partial<typeof membershipEntitlementsTable.$inferInsert> & { userId: string };
async function source(s: Source): Promise<number> {
  const [row] = await db.insert(membershipEntitlementsTable).values({
    sourceType: "stripe_subscription",
    providerRef: `sub_${PREFIX}${randomUUID()}`,
    isMembershipProduct: true,
    lifecycleStatus: "active",
    livemode: true,
    sourceStateAsOf: await token(),
    ...s,
  } as typeof membershipEntitlementsTable.$inferInsert).returning({ id: membershipEntitlementsTable.id });
  return row!.id;
}

async function cleanup(): Promise<void> {
  const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((u) => u.id);
  if (users.length === 0) return;
  const sources = (await db.select({ id: membershipEntitlementsTable.id }).from(membershipEntitlementsTable).where(inArray(membershipEntitlementsTable.userId, users))).map((s) => s.id);
  if (sources.length) await db.delete(entitlementSourceDisputesTable).where(inArray(entitlementSourceDisputesTable.sourceId, sources));
  await db.delete(membershipEntitlementsTable).where(inArray(membershipEntitlementsTable.userId, users));
  await db.delete(usersTable).where(inArray(usersTable.id, users));
}

describe("the dashboard's payment definitions", () => {
  before(cleanup);
  after(cleanup);
  beforeEach(() => { __resetDashboardCacheForTest(); });

  it("counts paying members by the membership policy, once per person, live mode only", async () => {
    const baseline = await dashboardNumbers();
    assert.equal(baseline.payingMembers.status, "ok");
    const before = baseline.payingMembers.status === "ok" ? baseline.payingMembers.data.now : 0;

    const paying = await user();
    await source({ userId: paying });
    await source({ userId: paying, sourceType: "stripe_lifetime_payment", providerRef: `pi_${PREFIX}${randomUUID()}`, amount: 9900, currency: "usd" });
    const lifetime = await user();
    await source({ userId: lifetime, sourceType: "stripe_lifetime_payment", providerRef: `pi_${PREFIX}${randomUUID()}`, amount: 9900, currency: "usd" });
    // Not paying: grace over, an open dispute's hold, another product, test mode.
    await source({ userId: await user(), lifecycleStatus: "past_due", graceStartedAt: new Date(Date.now() - 20 * DAY), graceExpiresAt: new Date(Date.now() - 6 * DAY) });
    const disputedSource = await source({ userId: await user() });
    await db.insert(entitlementSourceDisputesTable).values({ stripeDisputeId: `dp_${PREFIX}${randomUUID()}`, sourceId: disputedSource, status: "needs_response", isTerminal: false });
    await source({ userId: await user(), isMembershipProduct: false });
    await source({ userId: await user(), livemode: false });

    __resetDashboardCacheForTest();
    const after = await dashboardNumbers();
    assert.equal(after.payingMembers.status, "ok");
    assert.equal(after.payingMembers.status === "ok" ? after.payingMembers.data.now - before : NaN, 2, "two people pay: one with two sources, one with a lifetime payment");
  });

  it("reads disputes in the current Stripe mode only", async () => {
    const live = await isLiveMode();
    // A dispute on a source from the OTHER mode: never a candidate.
    const other = await source({ userId: await user(), livemode: !live });
    await db.insert(entitlementSourceDisputesTable).values({ stripeDisputeId: `dp_${PREFIX}${randomUUID()}`, sourceId: other, status: "needs_response", isTerminal: false });
    __resetDashboardCacheForTest();
    const onlyOther = await dashboardSummary();
    assert.equal(onlyOther.needsYou.disputes.status, "ok");
    const base = onlyOther.needsYou.disputes.status === "ok" ? onlyOther.needsYou.disputes.data : null;
    assert.ok(base);

    // One in the current mode: it is a candidate. With no Stripe key here the
    // read fails and the row falls back to our records, labelled — counting it.
    const same = await source({ userId: await user(), livemode: live });
    await db.insert(entitlementSourceDisputesTable).values({ stripeDisputeId: `dp_${PREFIX}${randomUUID()}`, sourceId: same, status: "needs_response", isTerminal: false });
    __resetDashboardCacheForTest();
    const withSame = await dashboardSummary();
    assert.equal(withSame.needsYou.disputes.status, "ok");
    const row = withSame.needsYou.disputes.status === "ok" ? withSame.needsYou.disputes.data : null;
    assert.equal(row?.source, "records");
    assert.equal(row?.count, (base!.source === "records" ? base!.count : 0) + 1, "the other mode's dispute is not counted");
  });
});

describe("rendersAwaitingApproval", () => {
  const card = (over: Record<string, unknown>) => ({ key: "male", label: "", purpose: "", referenceIdentityType: null, required: true, status: "done", stale: false, latestAttemptId: 1, imageUrl: null, message: null, ...over });
  const roles = (working: unknown, pickId: number | null = null) => ({ live: pickId == null ? null : { attemptId: pickId, imageUrl: null, outOfDate: null }, approvedNext: null, working });
  const gag = (male: unknown, extra: Record<string, unknown> = {}) => ({ draftRemoved: false, roles: { male, female: roles(null), pet: roles(null) }, ...extra });

  it("counts a finished, current, unpicked newest render, and nothing else", () => {
    const view = (g: unknown) => ({ gags: [g] }) as never;
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ latestAttemptId: 7 }))))), [7]);
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ status: "failed" }))))), [], "a failed render is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ status: "rendering" }))))), [], "a render still drawing is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ stale: true }))))), [], "a render of an earlier version is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ latestAttemptId: 7 }), 7)))), [], "the pick itself is not waiting");
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({ latestAttemptId: 8 }), 7)))), [8], "a newer render than the pick is waiting");
    assert.deepEqual(rendersAwaitingApproval(view(gag(roles(card({})), { draftRemoved: true }))), [], "a gag the draft removes is not waiting");
  });
});
