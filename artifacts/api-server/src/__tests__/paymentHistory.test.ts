/**
 * Issue #1275 (David's UAT report on PR #1589, step T1: "The repaired list
 * disappears after clicking "Check Now" and I have no way to see that
 * history."; Q7: 1). The replays, checks and repairs are `admin_actions` rows
 * with no fact, so no screen read them. GET /api/admin/stripe/history lists
 * them newest first, a page at a time:
 *
 *  - every check run, replay and repair is listed, in both modes, and no other
 *    action is;
 *  - a finished replay or repair is one record (its outcome), an attempt with
 *    no outcome stays, and a repeated action keeps its own unfinished attempt;
 *  - the automatic check has no actor; an admin is named;
 *  - pages follow `before` to the end without a gap or a repeat;
 *  - a non-admin is refused.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { inArray } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminActionsTable } from "@workspace/db/schema";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";

const RUN = randomUUID().slice(0, 8);
const adminId = `tph-${RUN}-admin`;
const plainId = `tph-${RUN}-plain`;
const ids: number[] = [];

async function row(action: string, actorId: string | null, detail: Record<string, unknown>): Promise<number> {
  const [r] = await db.insert(adminActionsTable).values({ action, actorId, detail }).returning({ id: adminActionsTable.id });
  ids.push(r!.id);
  return r!.id;
}

const sid = (userId: string) => createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);

describe("Payment history on admin Billing (Issue #1275)", () => {
  const app = createApp();
  let adminSid = "";
  let plainSid = "";
  const ev = `evt_${RUN}`;
  const sub = `sub_${RUN}`;
  let firstRun = 0;
  let unrelated = 0;
  let replayAttempt = 0;
  let replayOutcome = 0;
  let repairAttempt = 0;
  let repairOutcome = 0;
  let stalledAttempt = 0;
  let retryAttempt = 0;
  let retryOutcome = 0;
  let secondRun = 0;

  before(async () => {
    await db.insert(usersTable).values([
      { id: adminId, email: `${adminId}@test.local`, displayName: "Pat Admin", isAdmin: true, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
      { id: plainId, email: `${plainId}@test.local`, isAdmin: false, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
    ]);
    adminSid = await sid(adminId);
    plainSid = await sid(plainId);
    // Oldest first, as the writers write them.
    firstRun = await row("stripe_check_run", null, { mode: "test", actor: "schedule", complete: true, examined: 4, repaired: 1, open: 0 });
    repairAttempt = await row("stripe_check_repair", null, { phase: "attempt", objectId: sub, kind: "access_kept", mode: "test", jobId: 7 });
    repairOutcome = await row("stripe_check_repair", null, { phase: "outcome", objectId: sub, kind: "access_kept", mode: "test", jobId: 7, outcome: "repaired", sentence: "Access ended in Stripe." });
    unrelated = await row("look_sample_set", adminId, {});
    replayAttempt = await row("stripe_event_replayed", adminId, { phase: "attempt", eventId: ev });
    replayOutcome = await row("stripe_event_replayed", adminId, { phase: "outcome", eventId: ev, eventType: "customer.subscription.deleted", liveMode: true, outcome: "processed" });
    // An attempt whose process stopped before the outcome, then a retry that finished.
    stalledAttempt = await row("stripe_check_repair", adminId, { phase: "attempt", objectId: `in_${RUN}`, kind: "payment_unrecorded", mode: "live", jobId: null });
    retryAttempt = await row("stripe_check_repair", adminId, { phase: "attempt", objectId: `in_${RUN}`, kind: "payment_unrecorded", mode: "live", jobId: null });
    retryOutcome = await row("stripe_check_repair", adminId, { phase: "outcome", objectId: `in_${RUN}`, kind: "payment_unrecorded", mode: "live", jobId: null, outcome: "failed", reason: "Stripe did not answer" });
    // The run that would replace the panel's repaired list: the history keeps the first.
    secondRun = await row("stripe_check_run", adminId, { mode: "test", actor: "admin", complete: true, examined: 4, repaired: 0, open: 0 });
  });

  after(async () => {
    if (ids.length) await db.delete(adminActionsTable).where(inArray(adminActionsTable.id, ids));
    await db.delete(usersTable).where(inArray(usersTable.id, [adminId, plainId]));
  });

  /** Every page, in order, keeping only this test's rows (other tests may write their own). */
  async function readAll(limit: number): Promise<Array<{ id: number; action: string; actorId: string | null; actorName: string | null; detail: Record<string, unknown> }>> {
    const out: Array<{ id: number; action: string; actorId: string | null; actorName: string | null; detail: Record<string, unknown> }> = [];
    let before: number | null = secondRun + 1;
    for (let guard = 0; before !== null && guard < 50; guard++) {
      const res: request.Response = await request(app).get(`/api/admin/stripe/history?before=${before}&limit=${limit}`).set("authorization", `Bearer ${adminSid}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      out.push(...res.body.entries);
      before = res.body.nextBefore as number | null;
      if (out.some((e) => e.id < firstRun)) break;
    }
    return out.filter((e) => ids.includes(e.id));
  }

  it("lists every check, replay and repair newest first, each finished one as one record, and nothing else", async () => {
    const got = await readAll(50);
    assert.deepEqual(got.map((e) => e.id), [secondRun, retryOutcome, stalledAttempt, replayOutcome, repairOutcome, firstRun]);
    assert.ok(!got.some((e) => e.id === unrelated), "an action that is not a payment action is not listed");
    for (const hidden of [replayAttempt, repairAttempt, retryAttempt]) assert.ok(!got.some((e) => e.id === hidden), `attempt ${hidden} is folded into its outcome`);

    const replay = got.find((e) => e.id === replayOutcome)!;
    assert.equal(replay.detail["eventId"], ev);
    assert.equal(replay.detail["outcome"], "processed");
    assert.equal(replay.actorName, "Pat Admin");
    const automatic = got.find((e) => e.id === repairOutcome)!;
    assert.equal(automatic.actorId, null);
    assert.equal(automatic.detail["objectId"], sub);
    assert.equal(got.find((e) => e.id === stalledAttempt)!.detail["phase"], "attempt");
  });

  it("pages by `before` with no gap and no repeat", async () => {
    const whole = await readAll(50);
    const paged = await readAll(2);
    assert.deepEqual(paged.map((e) => e.id), whole.map((e) => e.id));
  });

  it("refuses a non-admin", async () => {
    const res = await request(app).get("/api/admin/stripe/history").set("authorization", `Bearer ${plainSid}`);
    assert.ok(res.status === 401 || res.status === 403, String(res.status));
  });
});
