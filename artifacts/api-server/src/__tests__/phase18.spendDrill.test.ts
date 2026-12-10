/**
 * The spend-recording drill (launch Phase 18, increment 3; plan
 * docs/plans/PLAN_PHASE18_SEED.md, "The spend-recording drill";
 * lib/spendRecordingDrill.ts):
 *  - the three failures ring the real detector's alert once, and the success
 *    re-arms it; every drill rings again;
 *  - no paid call is made and nothing it does appears in the spend record;
 *  - the route is admin-only, needs an explicit confirm, and is rate-limited.
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";

import { runSpendRecordingDrill } from "../lib/spendRecordingDrill.js";
import { __setAlertCaptureForTest, alertTitle } from "../lib/operationalAlerts.js";
import { flushCostWrites, noteWriteResult } from "../lib/costLedger/record.js";
import adminOperationsRouter, { __setOperationsLimiterForTest } from "../routes/adminOperations.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "tsd-";
const captured: Array<{ message: string; context: unknown }> = [];

async function costRows(): Promise<number> {
  const r = await db.execute<{ n: string }>(sql`SELECT count(*)::text AS n FROM ai_cost_records`);
  return Number(r.rows[0]!.n);
}

describe("the spend-recording drill", () => {
  before(() => __setAlertCaptureForTest((message, context) => { captured.push({ message, context }); }));
  afterEach(() => { captured.length = 0; });
  after(() => __setAlertCaptureForTest(null));

  it("rings the real detector once, on the third failure, and the success re-arms it", async () => {
    const result = await runSpendRecordingDrill();
    assert.deepEqual(result.failures.map((f) => f.rang), [false, false, true]);
    assert.equal(result.rang, true);
    assert.equal(result.rearmed, true);
    assert.equal(captured.length, 1);
    assert.equal(captured[0]!.message, alertTitle("unrecorded_spend"));
    const ctx = captured[0]!.context as { tags: Record<string, string>; extra: Record<string, unknown> };
    assert.equal(ctx.tags["alert_source"], "unrecorded_spend");
    assert.equal(ctx.extra["writer"], "drill");
    assert.equal(ctx.extra["provider"], "drill");
  });

  it("rings again on the next drill, and never disturbs a real stream", async () => {
    // A real stream mid-run: two failures, not yet rung.
    noteWriteResult("seam", "fal", false);
    noteWriteResult("seam", "fal", false);
    await runSpendRecordingDrill();
    const second = await runSpendRecordingDrill();
    assert.equal(second.rang, true);
    assert.equal(captured.length, 2, "one ring per drill");
    assert.equal(noteWriteResult("seam", "fal", false), true, "the real stream's own third failure still rings");
    noteWriteResult("seam", "fal", true);
  });

  it("makes no paid call and records nothing in the spend record", async () => {
    const before = await costRows();
    const fetched: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => { fetched.push(String(input)); throw new Error("no network in the drill"); }) as typeof fetch;
    try {
      await runSpendRecordingDrill();
      await flushCostWrites();
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.deepEqual(fetched, [], "no provider was called");
    assert.equal(await costRows(), before, "no cost row was written");
  });
});

describe("POST /admin/operations/spend-drill", () => {
  let adminId: string;
  let memberId: string;
  before(async () => {
    adminId = `${PREFIX}${randomUUID()}`;
    memberId = `${PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values([
      { id: adminId, email: `${adminId}@example.test`, profileImageUrl: null, isAdmin: true },
      { id: memberId, email: `${memberId}@example.test`, profileImageUrl: null, isAdmin: false },
    ]);
    __setAlertCaptureForTest(() => {});
  });
  afterEach(() => __setOperationsLimiterForTest(null));
  after(async () => {
    __setAlertCaptureForTest(null);
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  });

  it("refuses a visitor and a member", async () => {
    const anon = await request(buildTestApp({ kind: "unauthenticated" }, adminOperationsRouter)).post("/api/admin/operations/spend-drill").send({ confirm: "spend" });
    assert.equal(anon.status, 401);
    const member = await request(buildTestApp({ kind: "authenticated", userId: memberId }, adminOperationsRouter)).post("/api/admin/operations/spend-drill").send({ confirm: "spend" });
    assert.equal(member.status, 403);
  });

  it("runs only on an explicit confirm, and answers whether the alert fired", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: adminId }, adminOperationsRouter);
    const unconfirmed = await request(app).post("/api/admin/operations/spend-drill").send({});
    assert.equal(unconfirmed.status, 400);
    const res = await request(app).post("/api/admin/operations/spend-drill").send({ confirm: "spend" });
    assert.equal(res.status, 200);
    assert.equal(res.body.rang, true);
    assert.equal(res.body.rearmed, true);
    assert.equal(res.body.rings, false, "not the live site");
  });

  it("refuses past its rate limit", async () => {
    __setOperationsLimiterForTest(async () => ({ allowed: false }) as never);
    const res = await request(buildTestApp({ kind: "authenticated", userId: adminId }, adminOperationsRouter)).post("/api/admin/operations/spend-drill").send({ confirm: "spend" });
    assert.equal(res.status, 429);
  });
});
