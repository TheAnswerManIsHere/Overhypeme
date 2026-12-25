/**
 * One account's daily AI figures (plan docs/plans/PLAN_AI_SPEND_ALERT.md,
 * increment 2; Issue #2071): the $5 ring, the stop at $10 or the account's own
 * figure, who is exempt, what a figure that cannot be read does, and how
 * refused work waits, ends and words itself.
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray, like, sql } from "drizzle-orm";
import { AI_ACCOUNT_OFF_MESSAGE, AI_ACCOUNT_STOPPED_MESSAGE } from "@workspace/api-zod";
import { db } from "@workspace/db";
import { aiCostRecordsTable, asyncJobsTable, usersTable } from "@workspace/db/schema";
import { __resetHandlersForTest, ACCOUNT_STOP_WAITING, asyncJobsTick, enqueueJob, registerJobHandler, terminalFailure } from "../lib/asyncJobs.js";
import { accountStopUsd, accountsToday, aiRefusal, assertAiAllowed, runAccountSpendCheck } from "../lib/costLedger/accountStop.js";
import { withCostContext, type CostContext } from "../lib/costLedger/context.js";
import { ledgerFetch } from "../lib/costLedger/fetch.js";
import { __setPauseReaderForTest, AiPausedError, endedByPause, isAiPaused, memberRefusalFor, pictureEndCode, type AiPauseState } from "../lib/costLedger/pause.js";
import { nextUtcDay, utcDay, writeSubmission } from "../lib/costLedger/record.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { storedSubjectOf } from "../lib/photoSubjectCheck.js";

const DAY = "2098-03-10";
const NEXT = "2098-03-11";
const at = (day: string, time = "12:00:00") => new Date(`${day}T${time}Z`);
const RUNNING: AiPauseState = { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null } as AiPauseState;
const QUEUE = "t_account_stop";

describe("one account's daily AI stop (Issue #2071)", () => {
  let alerts: Array<{ source: string; extra: Record<string, unknown>; fingerprint: string[] }> = [];
  let people: string[] = [];

  beforeEach(() => {
    alerts = [];
    people = [];
    __setPauseReaderForTest(async () => ({ state: RUNNING }));
    __setAlertCaptureForTest((_m, ctx) => {
      const c = ctx as { tags?: { alert_source?: string }; extra?: Record<string, unknown>; fingerprint?: string[] };
      if (c.tags?.alert_source) alerts.push({ source: c.tags.alert_source, extra: c.extra ?? {}, fingerprint: c.fingerprint ?? [] });
    });
  });

  afterEach(async () => {
    __setAlertCaptureForTest(null);
    __setPauseReaderForTest(null);
    __resetHandlersForTest();
    await db.delete(asyncJobsTable).where(eq(asyncJobsTable.queue, QUEUE));
    await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "tstop-%"));
    if (people.length) await db.delete(usersTable).where(inArray(usersTable.id, people)); // its costs and alerts go with it
  });

  async function person(override: string | null = null, isAdmin = false): Promise<string> {
    const id = `t_stop_${randomUUID()}`;
    await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin, monthlyGenerationLimitOverrideUsd: override });
    people.push(id);
    return id;
  }

  const spend = (accountId: string, usd: number, when = at(DAY), ctx: Partial<CostContext> = {}) =>
    writeSubmission({ provider: "fal", endpoint: `tstop-${randomUUID()}`, outcome: "answered", usd, basis: "rate", at: when }, { kind: "photo_check", initiator: "member", funding: "unpaid", accountId, ...ctx });

  const rung = (source: string, id: string) => alerts.filter((a) => a.source === source && a.extra["accountId"] === id);
  /** The refusal's ring is not awaited by the refusal: give it a moment. */
  const settle = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10)); };

  it("the figure: blank is $10, an amount is itself, 0 is none at all", () => {
    assert.deepEqual([null, undefined, "", "2.5000", 0, "0.0000", "nonsense", -4].map(accountStopUsd), [10, 10, 10, 2.5, 0, 0, 10, 10]);
  });

  it("stops at the figure, for its own day only, and never on a delivered picture's bought Hypium", async () => {
    const id = await person();
    await spend(id, 50, at(DAY), { funding: "paid", attemptId: 987_654_321 });
    await spend(id, 9.99);
    assert.equal(await aiRefusal(id, at(DAY)), null);
    await spend(id, 0.01);
    assert.equal(await aiRefusal(id, at(DAY)), "account");
    assert.equal(await aiRefusal(id, at(NEXT, "00:00:01")), null, "lifts by itself at midnight UTC");
    assert.equal(await aiRefusal(await person(), at(DAY)), null, "nobody else");
  });

  it("its own figure replaces $10; 0 turns AI work off and rings nothing; an admin is never stopped, warned or listed", async () => {
    const lower = await person("2");
    const off = await person("0");
    const admin = await person(null, true);
    await spend(lower, 2);
    await spend(admin, 500);
    assert.equal(await aiRefusal(lower, at(DAY)), "account");
    assert.equal(await aiRefusal(off, at(DAY)), "account_off");
    assert.equal(await aiRefusal(admin, at(DAY)), null);
    await runAccountSpendCheck(at(DAY));
    await settle(() => rung("ai_spend_account_stop", lower).length > 0);
    assert.equal(rung("ai_spend_account_stop", lower).length, 1);
    assert.equal(alerts.filter((a) => a.extra["accountId"] === off || a.extra["accountId"] === admin).length, 0);
    assert.ok(!(await accountsToday(at(DAY))).some((a) => a.userId === admin));
  });

  it("rings $5 once a day per account whatever its figure, the day before's too, each its own incident naming nobody", async () => {
    const [a, b] = [await person(), await person("100")];
    await spend(a, 5);
    await spend(b, 7);
    await runAccountSpendCheck(at(DAY));
    await runAccountSpendCheck(at(DAY));
    assert.deepEqual([rung("ai_spend_account_warning", a).length, rung("ai_spend_account_warning", b).length], [1, 1]);
    assert.notDeepEqual(rung("ai_spend_account_warning", a)[0]!.fingerprint, rung("ai_spend_account_warning", b)[0]!.fingerprint);
    assert.ok(!JSON.stringify(alerts).includes("@"));

    const late = await person();
    await spend(late, 12, at(DAY, "23:59:59"));
    await runAccountSpendCheck(at(NEXT, "00:00:30"));
    assert.equal(rung("ai_spend_account_warning", late).length, 1, "a crossing just before midnight still rings");
    assert.equal(rung("ai_spend_account_stop", late).length, 0, "a day already over implies no refusal");
  });

  it("the minute check rings the stop by itself at exactly $10, and not a cent before", async () => {
    const id = await person();
    await spend(id, 9.99);
    await runAccountSpendCheck(at(DAY));
    assert.equal(rung("ai_spend_account_stop", id).length, 0);
    await spend(id, 0.01);
    await runAccountSpendCheck(at(DAY));
    assert.equal(rung("ai_spend_account_stop", id).length, 1);
  });

  it("the stop rings once, for whichever comes first: a refusal or the minute check", async () => {
    const id = await person();
    await spend(id, 11);
    await aiRefusal(id, at(DAY));
    await settle(() => rung("ai_spend_account_stop", id).length > 0);
    await runAccountSpendCheck(at(DAY));
    await aiRefusal(id, at(DAY));
    assert.equal(rung("ai_spend_account_stop", id).length, 1);
  });

  it("an alert that cannot be recorded changes nothing about the refusal; a figure that cannot be read refuses nobody", async () => {
    const id = await person();
    await spend(id, 11);
    await db.execute(sql`ALTER TABLE ai_spend_alerts RENAME TO ai_spend_alerts_away`);
    try {
      assert.equal(await aiRefusal(id, at(DAY)), "account");
    } finally {
      await new Promise((r) => setTimeout(r, 50));
      await db.execute(sql`ALTER TABLE ai_spend_alerts_away RENAME TO ai_spend_alerts`);
    }
    await db.execute(sql`ALTER TABLE ai_account_costs RENAME TO ai_account_costs_away`);
    try {
      assert.equal(await aiRefusal(id, at(DAY)), null);
    } finally {
      await db.execute(sql`ALTER TABLE ai_account_costs_away RENAME TO ai_account_costs`);
    }
  });

  it("the site's pause is asked first and its words win", async () => {
    const id = await person("0");
    __setPauseReaderForTest(async () => ({ state: { ...RUNNING, paused: true, reason: "stop", since: new Date().toISOString() } }));
    assert.equal(await aiRefusal(id), "stop");
    await assert.rejects(() => assertAiAllowed(id), (e: unknown) => e instanceof AiPausedError && e.reason === "stop");
  });

  it("the provider seam sends nothing for a stopped account, and still collects what was already sent", async () => {
    const id = await person("0");
    const sent: string[] = [];
    const f = ledgerFetch(async (url) => { sent.push(String(url)); return new Response("{}"); });
    const as = <T,>(fn: () => Promise<T>) => withCostContext({ kind: "photo_check", initiator: "member", accountId: id }, fn);
    await assert.rejects(() => as(() => f("https://queue.fal.run/fal-ai/x", { method: "POST", body: "{}" })), (e) => isAiPaused(e));
    assert.deepEqual(sent, []);
    await as(() => f("https://queue.fal.run/fal-ai/x/requests/1"));
    assert.equal(sent.length, 1);
  });

  it("the words and codes: today's stop, turned off, and the site's pause are three answers", () => {
    assert.equal(memberRefusalFor("account").message, AI_ACCOUNT_STOPPED_MESSAGE);
    assert.equal(memberRefusalFor("account_off").message, AI_ACCOUNT_OFF_MESSAGE);
    assert.equal(memberRefusalFor("tripwire").code, "AI_PAUSED");
    assert.equal(pictureEndCode("account_off"), "ai_account_stopped");
    for (const code of ["ai_paused", "ai_account_stopped", "enlargement_ai_paused", "enlargement_account_stopped"]) {
      assert.equal(endedByPause(terminalFailure(code, "x")), true, code);
    }
    assert.equal(endedByPause(terminalFailure("output_refused", "x")), false);
  });

  it("a job refused by its account's stop waits for the next UTC day, using no attempt, whether or not it swallowed the refusal", async () => {
    const id = await person("0");
    for (const swallow of [false, true]) {
      __resetHandlersForTest();
      registerJobHandler(QUEUE, { run: async () => {
        try { await assertAiAllowed(); } catch (e) { if (!swallow) throw e; }
        return { ok: true };
      } });
      await withCostContext({ kind: "enrichment", initiator: "member", accountId: id }, () =>
        enqueueJob({ queue: QUEUE, payload: {}, dedupeKey: `t:${swallow}` }));
      const due = nextUtcDay();
      await asyncJobsTick(db, new Date());
      const [job] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `t:${swallow}`));
      assert.deepEqual([job!.status, job!.attempts, job!.lastError], ["pending", 0, ACCOUNT_STOP_WAITING]);
      assert.equal(job!.nextAttemptAt.getTime(), due.getTime());
    }
  });

  it("a refusal just before midnight UTC waits for the day about to start, not the one after", async (t) => {
    __resetHandlersForTest();
    const id = await person();
    t.mock.timers.enable({ apis: ["Date"], now: at(DAY, "23:59:59").getTime() });
    registerJobHandler(QUEUE, { run: async () => {
      t.mock.timers.setTime(at(NEXT, "00:00:01").getTime());
      throw new AiPausedError("account");
    } });
    await withCostContext({ kind: "enrichment", initiator: "member", accountId: id }, () => enqueueJob({ queue: QUEUE, payload: {}, dedupeKey: "t:midnight" }));
    await asyncJobsTick(db, new Date());
    const [job] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, "t:midnight"));
    assert.deepEqual([job!.status, job!.lastError, job!.nextAttemptAt.toISOString()], ["pending", ACCOUNT_STOP_WAITING, `${NEXT}T00:00:00.000Z`]);
  });

  it("a photo whose check was put back reads as waiting until it is due, then gets its ordinary five minutes", () => {
    const due = Date.parse("2098-03-11T00:00:00Z");
    const row = { subjectCheckState: "pending", subjectCheckRequestedAt: at(DAY), subjectCheckDeferredUntil: new Date(due), analysisVersion: null, analysis: null };
    assert.deepEqual(storedSubjectOf(row, due - 1), { state: "pending", waitingUntil: "2098-03-11T00:00:00.000Z" });
    assert.deepEqual(storedSubjectOf(row, due + 60_000), { state: "pending" });
    assert.deepEqual(storedSubjectOf(row, due + 10 * 60_000), { state: "failed" });
    assert.equal(utcDay(nextUtcDay(at(DAY))), NEXT);
  });
});
