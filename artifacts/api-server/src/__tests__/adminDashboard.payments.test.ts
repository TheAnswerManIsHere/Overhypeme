/**
 * The dashboard's money and moderation definitions (launch Phase 13, increment
 * 1; PR #1518 round 1):
 *  - payment disputes are read in the current Stripe mode only: a dispute on a
 *    source from the other mode neither counts nor is read from Stripe;
 *  - paying members are live-mode sources the membership policy accepts now,
 *    once per person — not lifecycle labels: an expired grace, an open dispute
 *    and a complimentary grant do not count, a lifetime payment does;
 *  - every dispute candidate is read, past the first 25, and a pack payment's
 *    disputes are followed through Stripe's pages (PR #1518 round 2);
 *  - a new member signed themselves up: an account an admin added is not one;
 *  - a render awaits approval only when it is the newest of its picture,
 *    finished, drawn from the current content, and not already the pick.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { creditLedgerTable, creditPurchasesTable, entitlementSourceDisputesTable, membershipEntitlementsTable, usersTable } from "@workspace/db/schema";
import { inArray, like, sql } from "drizzle-orm";

import { __resetDashboardCacheForTest, __setDisputeClientForTest, dashboardNumbers, dashboardSummary, rendersAwaitingApproval } from "../lib/adminDashboard.js";
import { isLiveMode } from "../lib/stripeClient.js";

const PREFIX = "tdashpay-";
const DAY = 86_400_000;

async function user(selfRegistered: boolean | null = null): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test`, profileImageUrl: null, registeredUnderOnboarding: selfRegistered });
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
  // The credit ledger is append-only: its rows go only with their account, by cascade.
  await db.delete(creditPurchasesTable).where(inArray(creditPurchasesTable.userId, users));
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

describe("the dashboard's reads that must be whole", () => {
  before(cleanup);
  after(cleanup);
  beforeEach(() => { __resetDashboardCacheForTest(); });

  it("counts people who signed themselves up as new members, not accounts an admin added", async () => {
    const base = await dashboardNumbers();
    const before = base.newMembers.status === "ok" ? base.newMembers.data.current : NaN;
    // Created yesterday (UTC), inside the current week.
    const yesterday = new Date(Date.now() - DAY);
    const self = await user(true);
    const added = await user(null);
    await db.update(usersTable).set({ createdAt: yesterday }).where(inArray(usersTable.id, [self, added]));
    __resetDashboardCacheForTest();
    const after = await dashboardNumbers();
    assert.equal(after.newMembers.status === "ok" ? after.newMembers.data.current - before : NaN, 1);
  });

  it("reads every dispute, past the first 25, and every page of a pack payment's disputes", async () => {
    const live = await isLiveMode();
    const due = Math.floor(Date.now() / 1000) + 3 * 86_400;
    const membershipIds: string[] = [];
    for (let i = 0; i < 30; i++) {
      const src = await source({ userId: await user(), livemode: live });
      const id = `dp_${PREFIX}${String(i).padStart(2, "0")}_${randomUUID()}`;
      membershipIds.push(id);
      await db.insert(entitlementSourceDisputesTable).values({ stripeDisputeId: id, sourceId: src, status: "under_review", isTerminal: false });
    }
    // Only the 30th membership dispute needs a response, and it is due soonest.
    const needy = membershipIds[29]!;
    const packIntent = `pi_${PREFIX}${randomUUID()}`;
    const buyer = await user();
    const [lot] = await db.insert(creditLedgerTable).values({ userId: buyer, kind: "pack_grant", credits: 10, ref: `${PREFIX}${randomUUID()}` }).returning({ id: creditLedgerTable.id });
    await db.insert(creditPurchasesTable).values({ userId: buyer, kind: "pack", providerRef: packIntent, credits: 10, amountCents: 500, currency: "usd", livemode: live, lotId: lot!.id, disputeOpen: true });
    const listCalls: unknown[] = [];
    const restore = __setDisputeClientForTest(async () => ({
      liveMode: live,
      client: { disputes: {
        retrieve: async (id: string) => ({ id, status: id === needy ? "needs_response" : "under_review", evidence_details: { due_by: id === needy ? due : due + 86_400 } }),
        list: async (params: unknown) => {
          listCalls.push(params);
          const after = (params as { starting_after?: string }).starting_after;
          // The second page holds the one that needs a response.
          return after
            ? { data: [{ id: "dp_pack_2", status: "warning_needs_response", evidence_details: { due_by: due + 2 * 86_400 } }], has_more: false }
            : { data: [{ id: "dp_pack_1", status: "won" }], has_more: true };
        },
      } },
    }));
    try {
      __resetDashboardCacheForTest();
      const s = await dashboardSummary();
      assert.equal(s.needsYou.disputes.status, "ok");
      const row = s.needsYou.disputes.status === "ok" ? s.needsYou.disputes.data : null;
      assert.equal(row?.source, "stripe");
      assert.ok((row?.count ?? 0) >= 2, "the 30th membership dispute and the pack's second-page dispute both count");
      assert.equal(row?.nextDueBy, new Date(due * 1000).toISOString(), "the 30th dispute's deadline is the earliest");
      assert.equal(listCalls.filter((p) => (p as { payment_intent: string }).payment_intent === packIntent).length, 2, "the pack's list was followed to its second page");
    } finally {
      restore();
    }
  });
});

describe("rendersAwaitingApproval", () => {
  const card = (over: Record<string, unknown>) => ({ key: "male", label: "", purpose: "", referenceIdentityType: null, required: true, status: "done", stale: false, latestAttemptId: 1, imageUrl: null, message: null, ...over });
  const roles = (working: unknown) => ({ live: null, approvedNext: null, working });
  const none = { male: null, female: null, pet: null };
  /** A gag whose male picture's newest render is `male`, picked as `pick` in the draft (or published, with `published`). */
  const gag = (male: unknown, opts: { pick?: number; published?: boolean; extra?: Record<string, unknown> } = {}) => {
    const picks = { ...none, male: opts.pick == null ? null : { attemptId: opts.pick, imageUrl: null, outOfDate: null } };
    return {
      draftRemoved: false,
      pendingContent: opts.published ? null : { coreSceneOverride: "x" },
      pendingExamples: opts.published ? none : picks,
      approvedExamples: opts.published ? picks : none,
      roles: { male: roles(male), female: roles(null), pet: roles(null) },
      ...opts.extra,
    };
  };

  it("counts a finished, current, unpicked newest render, and nothing else", () => {
    const view = (g: unknown) => ({ gags: [g] }) as never;
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ latestAttemptId: 7 })))), [7]);
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ status: "failed" })))), [], "a failed render is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ status: "rendering" })))), [], "a render still drawing is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ stale: true })))), [], "a render of an earlier version is not approvable");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ latestAttemptId: 7 }), { pick: 7 }))), [], "the draft's pick itself is not waiting");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ latestAttemptId: 7 }), { pick: 7, published: true }))), [], "the published pick of an unchanged gag is not waiting");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({ latestAttemptId: 8 }), { pick: 7 }))), [8], "a newer render than the pick is waiting");
    assert.deepEqual(rendersAwaitingApproval(view(gag(card({}), { extra: { draftRemoved: true } }))), [], "a gag the draft removes is not waiting");
  });
});
