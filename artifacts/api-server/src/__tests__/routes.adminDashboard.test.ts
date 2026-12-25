/**
 * The admin dashboard (launch Phase 13, increment 1; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md):
 *  - both routes are admin-only;
 *  - a "Needs you" row and its pipeline stage agree with the screen that
 *    clears them (the moderation queue, narrowed to the stage);
 *  - the moderation queue can be narrowed to one stage, and ignores any other
 *    value rather than guessing;
 *  - the week is whole UTC days, the 7 before it the 7 before that;
 *  - the money number is revenue minus AI spend only, never the whole-ledger net;
 *  - with no open dispute in our records, Stripe is not read and the row is zero
 *    from Stripe, not "unavailable".
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";

import { db } from "@workspace/db";
import { pendingReviewsTable, usersTable } from "@workspace/db/schema";
import { inArray, like } from "drizzle-orm";

import adminDashboardRouter from "../routes/adminDashboard.js";
import reviewsRouter from "../routes/reviews.js";
import { __resetDashboardCacheForTest, moneyOf, weekWindows } from "../lib/adminDashboard.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const USER_PREFIX = "tdash-";

async function createUser(isAdmin: boolean): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test`, profileImageUrl: null, isAdmin });
  return id;
}

describe("/admin/dashboard", () => {
  let adminId: string;
  let memberId: string;
  const reviewIds: number[] = [];

  before(async () => {
    adminId = await createUser(true);
    memberId = await createUser(false);
    const rows = await db.insert(pendingReviewsTable).values([
      { submittedText: "{NAME} out-stares a lighthouse.", submittedById: memberId, status: "pending", workflowStage: "triage", createdAt: new Date(Date.now() - 3 * 3_600_000) },
      { submittedText: "{NAME} folds fitted sheets by looking at them.", submittedById: memberId, status: "pending", workflowStage: "triage" },
    ]).returning({ id: pendingReviewsTable.id });
    reviewIds.push(...rows.map((r) => r.id));
  });

  beforeEach(() => { __resetDashboardCacheForTest(); });

  after(async () => {
    if (reviewIds.length) await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.id, reviewIds));
    await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  });

  for (const path of ["/admin/dashboard", "/admin/dashboard/numbers", "/admin/dashboard/menu"]) {
    it(`GET ${path} refuses a visitor and a member`, async () => {
      const anon = await request(buildTestApp({ kind: "unauthenticated" }, adminDashboardRouter)).get(`/api${path}`);
      assert.equal(anon.status, 401);
      const member = await request(buildTestApp({ kind: "authenticated", userId: memberId }, adminDashboardRouter)).get(`/api${path}`);
      assert.equal(member.status, 403);
    });
  }

  it("the triage row and the pipeline agree with the moderation queue narrowed to triage", async () => {
    const app = request(buildTestApp({ kind: "authenticated", userId: adminId }, adminDashboardRouter));
    const queue = await request(buildTestApp({ kind: "authenticated", userId: adminId }, reviewsRouter))
      .get("/api/admin/reviews?status=pending&stage=triage&limit=100");
    assert.equal(queue.status, 200);
    const res = await app.get("/api/admin/dashboard");
    assert.equal(res.status, 200);
    assert.equal(res.body.needsYou.triage.status, "ok");
    assert.equal(res.body.needsYou.triage.data.count, queue.body.total);
    assert.equal(res.body.pipeline.status, "ok");
    assert.equal(res.body.pipeline.data.stages.triage.count, queue.body.total);
    assert.ok(res.body.needsYou.triage.data.count >= 2);
    assert.ok(new Date(res.body.needsYou.triage.data.oldest).getTime() <= Date.now() - 3 * 3_600_000 + 1000, "the oldest is at least as old as the seeded one");
    // The menu's moderation count comes from the same read.
    assert.equal(typeof res.body.menu.moderation, "number");
    assert.ok(res.body.menu.moderation >= res.body.pipeline.data.stages.triage.count);
    // The menu's own read gives the same counts as the summary's.
    const menu = await app.get("/api/admin/dashboard/menu");
    assert.deepEqual(menu.body, res.body.menu);
  });

  it("the moderation queue narrows to one stage, and ignores a stage it does not know", async () => {
    const app = request(buildTestApp({ kind: "authenticated", userId: adminId }, reviewsRouter));
    const reading = await app.get("/api/admin/reviews?status=pending&stage=reading&limit=100");
    assert.equal(reading.status, 200);
    assert.ok(reading.body.reviews.every((r: { workflowStage: string }) => r.workflowStage === "reading"));
    assert.ok(!reading.body.reviews.some((r: { id: number }) => reviewIds.includes(r.id)));
    const bogus = await app.get("/api/admin/reviews?status=pending&stage=approved;drop&limit=100");
    const all = await app.get("/api/admin/reviews?status=pending&limit=100");
    assert.equal(bogus.body.total, all.body.total);
  });

  it("with no open dispute in our records, the disputes row is zero from Stripe without reading Stripe", async () => {
    const res = await request(buildTestApp({ kind: "authenticated", userId: adminId }, adminDashboardRouter)).get("/api/admin/dashboard");
    // The test database holds no open dispute; a read of Stripe here would fail
    // (no key) and fall back to "records".
    assert.deepEqual(res.body.needsYou.disputes, { status: "ok", data: { source: "stripe", count: 0, nextDueBy: null } });
  });

  it("the numbers answer with every section, in UTC windows", async () => {
    const res = await request(buildTestApp({ kind: "authenticated", userId: adminId }, adminDashboardRouter)).get("/api/admin/dashboard/numbers");
    assert.equal(res.status, 200);
    assert.equal(res.body.windows.timeZone, "UTC");
    for (const k of ["newMembers", "factsSubmitted", "overhypesMade", "shares", "linkOpens", "aiImages", "payingMembers", "money"]) {
      assert.ok(["ok", "unavailable"].includes(res.body[k].status), k);
    }
    assert.equal(res.body.newMembers.status, "ok");
  });
});

describe("weekWindows", () => {
  it("is the last 7 whole UTC days and the 7 before, whatever the hour", () => {
    for (const at of ["2026-12-03T00:00:01Z", "2026-12-03T23:59:59Z"]) {
      const w = weekWindows(new Date(at));
      assert.deepEqual(w.current, { from: "2026-11-26", to: "2026-12-02" });
      assert.deepEqual(w.previous, { from: "2026-11-19", to: "2026-11-25" });
    }
  });
});

describe("the money number", () => {
  it("is revenue minus AI spend only, never the report's whole-ledger net", () => {
    const m = moneyOf({
      revenue: [{ currency: "usd", charges: 2, grossMinor: 4200, refundsMinor: 100, disputesMinor: 0, netMinor: 4100, appFeesMinor: 0, accountFeesMinor: 0 }],
      ai: { topLineUsd: 18 },
      unknownDays: 1,
      stripeMode: "live",
    });
    assert.equal(m.aiUsd, 18);
    assert.deepEqual(m.revenue, [{ currency: "usd", netMinor: 4100 }]);
    assert.equal(m.incomplete, true);
    assert.equal(m.testMode, false);
  });
});
