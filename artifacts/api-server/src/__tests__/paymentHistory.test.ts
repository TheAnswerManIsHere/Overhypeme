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
 *
 * Round 1 of PR #1606 (Codex 4807435300, both assessors): who acted is read
 * from what the record stores, never from a null `actor_id`, which deleting an
 * admin's account also produces. Replays and repairs now store `by`; an older
 * repair is told by its job id; an older replay with no actor is "unknown";
 * and the dashboard's "fixed automatically" count follows the same rule.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { adminActionsTable } from "@workspace/db/schema";
import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { replayStripeEvent } from "../lib/stripeEventReplay.js";
import { repairFromStripe } from "../lib/stripeCheck/repair.js";
import { readStripeCheckDashboard } from "../lib/stripeCheck/panel.js";
import type { StripeApi } from "../lib/stripeApi.js";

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

describe("Who acted, read from what each record stores (PR #1606 round 1)", () => {
  const app = createApp();
  const R = randomUUID().slice(0, 8);
  const admin2 = `tph-${R}-admin`;
  const gone = `tph-${R}-gone`;
  let sid2 = "";
  const mine: number[] = [];
  const put = async (action: string, actorId: string | null, detail: Record<string, unknown>) => {
    const [r] = await db.insert(adminActionsTable).values({ action, actorId, detail }).returning({ id: adminActionsTable.id });
    mine.push(r!.id);
    return r!.id;
  };
  const ids = { newAutoReplay: 0, newAdminReplayGone: 0, oldReplayNoActor: 0, oldAutoRepair: 0, oldAdminRepairGone: 0, adminRunGone: 0, scheduleRun: 0 };

  before(async () => {
    await db.insert(usersTable).values([
      { id: admin2, email: `${admin2}@test.local`, displayName: "Sam Admin", isAdmin: true, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
      { id: gone, email: `${gone}@test.local`, displayName: "Gone Admin", isAdmin: true, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" },
    ]);
    sid2 = await sid(admin2);
    // Written while the admin `gone` existed; their account is deleted below, nulling actor_id.
    ids.scheduleRun = await put("stripe_check_run", null, { mode: "test", actor: "schedule", complete: true, examined: 1 });
    ids.adminRunGone = await put("stripe_check_run", gone, { mode: "test", actor: gone, complete: true, examined: 1 });
    ids.oldAutoRepair = await put("stripe_check_repair", null, { phase: "outcome", objectId: `sub_a${R}`, kind: "access_kept", mode: "test", jobId: 11, outcome: "repaired" });
    ids.oldAdminRepairGone = await put("stripe_check_repair", gone, { phase: "outcome", objectId: `sub_b${R}`, kind: "access_kept", mode: "test", jobId: null, outcome: "repaired" });
    ids.oldReplayNoActor = await put("stripe_event_replayed", null, { phase: "outcome", eventId: `evt_a${R}`, outcome: "processed", liveMode: false });
    ids.newAutoReplay = await put("stripe_event_replayed", null, { phase: "outcome", by: "automatic", eventId: `evt_b${R}`, outcome: "processed", liveMode: false });
    ids.newAdminReplayGone = await put("stripe_event_replayed", gone, { phase: "outcome", by: "admin", eventId: `evt_c${R}`, outcome: "processed", liveMode: false });
    await db.delete(usersTable).where(eq(usersTable.id, gone));
  });

  after(async () => {
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.id, mine));
    await db.delete(usersTable).where(inArray(usersTable.id, [admin2, gone]));
  });

  it("a deleted admin's actions never read as the automatic check; an older replay with no actor reads as not recorded", async () => {
    const res = await request(app).get(`/api/admin/stripe/history?before=${Math.max(...mine) + 1}&limit=200`).set("authorization", `Bearer ${sid2}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const by = new Map<number, { by: string; actorId: string | null }>(res.body.entries.map((e: { id: number; by: string; actorId: string | null }) => [e.id, e]));
    assert.equal(by.get(ids.scheduleRun)?.by, "automatic");
    assert.deepEqual(by.get(ids.adminRunGone), { ...by.get(ids.adminRunGone), by: "admin", actorId: null });
    assert.equal(by.get(ids.oldAutoRepair)?.by, "automatic", "an older repair with a job id is the check's");
    assert.equal(by.get(ids.oldAdminRepairGone)?.by, "admin", "an older repair with no job id is an admin's, though the account is gone");
    assert.equal(by.get(ids.oldReplayNoActor)?.by, "unknown");
    assert.equal(by.get(ids.newAutoReplay)?.by, "automatic");
    assert.equal(by.get(ids.newAdminReplayGone)?.by, "admin");
  });

  it("the dashboard counts as fixed automatically only what the check repaired, not a deleted admin's repair", async () => {
    const withBoth = (await readStripeCheckDashboard()).repairedThisWeek.byKind["access_kept"] ?? 0;
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.id, [ids.oldAutoRepair, ids.oldAdminRepairGone]));
    const without = (await readStripeCheckDashboard()).repairedThisWeek.byKind["access_kept"] ?? 0;
    assert.equal(withBoth - without, 1, "of the two repairs, only the one with a job id is the check's");
  });

  it("a replay stores who replayed, automatic or admin, on its attempt and its outcome", async () => {
    const rows: Array<{ actorId: string | null; detail: Record<string, unknown> }> = [];
    const record = async (actorId: string | null, detail: Record<string, unknown>) => { rows.push({ actorId, detail }); };
    const unreachable = async () => { throw new Error("Stripe unreachable"); };
    await replayStripeEvent(`evt_d${R}`, null, { record, verifiedClient: unreachable });
    await replayStripeEvent(`evt_e${R}`, admin2, { record, verifiedClient: unreachable });
    assert.deepEqual(rows.map((r) => [r.actorId, r.detail["phase"], r.detail["by"]]), [
      [null, "attempt", "automatic"], [null, "outcome", "automatic"],
      [admin2, "attempt", "admin"], [admin2, "outcome", "admin"],
    ]);
  });

  it("a repair stores who repaired, automatic or admin, on its attempt and its outcome", async () => {
    const throwing = new Proxy({}, { get: () => new Proxy(() => { throw new Error("Stripe unreachable"); }, { get: (t) => t, apply: () => { throw new Error("Stripe unreachable"); } }) }) as unknown as StripeApi;
    const auto = `sub_x${R}`;
    const byAdmin = `sub_y${R}`;
    await repairFromStripe({ objectId: auto, kind: "access_kept" } as Parameters<typeof repairFromStripe>[0], { stripe: throwing, live: false, allowRemoval: true, actor: { kind: "schedule" }, jobId: 99 });
    await repairFromStripe({ objectId: byAdmin, kind: "access_kept" } as Parameters<typeof repairFromStripe>[0], { stripe: throwing, live: false, allowRemoval: true, actor: { kind: "admin", adminId: admin2 } });
    const rows = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.action, "stripe_check_repair"), sql`${adminActionsTable.detail}->>'objectId' IN (${auto}, ${byAdmin})`));
    mine.push(...rows.map((r) => r.id));
    const seen = rows.map((r) => [r.detail["objectId"], r.detail["phase"], r.detail["by"]]).sort((a, b) => String(a).localeCompare(String(b)));
    assert.deepEqual(seen, [[auto, "attempt", "automatic"], [auto, "outcome", "automatic"], [byAdmin, "attempt", "admin"], [byAdmin, "outcome", "admin"]].sort((a, b) => String(a).localeCompare(String(b))));
  });
});
