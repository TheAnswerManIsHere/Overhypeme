/**
 * The AI pause (launch Phase 11, increment 4; plan
 * docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *The pause (stop and tripwire)
 * is one state with a reason* and *What a pause does to each kind of caller*).
 *
 * The invariants: while paused, no new paid submission leaves the seam, and a
 * request already sent is still collected; a server that cannot confirm the
 * state for five minutes refuses; the tripwire counts unpaid spending only,
 * trips once per crossing, re-arms one level higher after a resume and starts
 * from the level the next day; a system job that met the pause waits without
 * using an attempt, a job that ended itself for the pause rings no failure
 * alert; a request that met the pause and answers 5xx answers 503 with words
 * its reader can act on. Talks to the test database; each test uses its own
 * far-future UTC day and deletes its rows.
 */
import { describe, it, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { db } from "@workspace/db";
import { adminConfigTable, aiCostRecordsTable, asyncJobsTable, costLedgerChangesTable } from "@workspace/db/schema";
import { and, eq, inArray, like } from "drizzle-orm";

import {
  AI_PAUSE_CONFIG_KEY,
  AI_PAUSE_LEVEL_CONFIG_KEY,
  AiPausedError,
  PAUSE_UNCONFIRMED_LIMIT_MS,
  __agePauseCacheForTest,
  __resetPauseCacheForTest,
  __setPauseReaderForTest,
  assertAiNotPaused,
  currentPauseRefusal,
  isAiPaused,
  parsePauseState,
  readPauseStatus,
  resumeAi,
  runTripwire,
  setUnpaidLevel,
  stopAi,
  thresholdFor,
  type AiPauseState,
} from "../lib/costLedger/pause.js";
import { aiPauseResponseMiddleware } from "../lib/costLedger/pauseResponses.js";
import { classifyAndDecide, DEFAULT_NSFW_ENDPOINT } from "../lib/moderation/nsfwClassifier.js";
import { ledgerFetch } from "../lib/costLedger/fetch.js";
import { flushCostWrites } from "../lib/costLedger/record.js";
import { __setAlertCaptureForTest } from "../lib/operationalAlerts.js";
import { __resetHandlersForTest, asyncJobsTick, enqueueJob, registerJobHandler, terminalFailure, AI_PAUSE_RETRY_MS, AI_PAUSE_WAITING } from "../lib/asyncJobs.js";

const RUNNING: AiPauseState = { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null, rearmBaseUsd: null, trip: null };
const STOPPED: AiPauseState = { ...RUNNING, paused: true, reason: "stop", since: "2099-01-01T00:00:00Z" };
const QUEUE_PREFIX = "test_ai_pause_";

let alerts: string[] = [];

// One suite around the file: the runner shares one process across files
// (isolation "none"), so a hook at the top level would run after every other
// file's tests too, and resetting the job handlers there unregisters theirs.
describe("the pause (launch Phase 11, increment 4)", () => {
  beforeEach(() => {
    alerts = [];
    __setAlertCaptureForTest((_m, ctx) => {
      const tag = (ctx as { tags?: { alert_source?: string } } | undefined)?.tags?.alert_source;
      if (tag) alerts.push(tag);
    });
  });

  afterEach(async () => {
    __setAlertCaptureForTest(null);
    __setPauseReaderForTest(null);
    __resetHandlersForTest();
    await flushCostWrites();
    await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "tpause-%"));
    await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, [AI_PAUSE_CONFIG_KEY, AI_PAUSE_LEVEL_CONFIG_KEY]));
    await db.delete(costLedgerChangesTable).where(and(eq(costLedgerChangesTable.vendor, "ai"), like(costLedgerChangesTable.action, "ai_%")));
    await db.delete(asyncJobsTable).where(like(asyncJobsTable.queue, `${QUEUE_PREFIX}%`));
    __resetPauseCacheForTest();
  });

  /** One recorded submission on `day`. */
  async function spend(day: string, usd: number, funding: "paid" | "unpaid"): Promise<void> {
    await db.insert(aiCostRecordsTable).values({
      day, provider: "fal", endpoint: `tpause-${randomUUID()}`, kind: "unlabelled", initiator: "member",
      funding, outcome: "answered", recordedCostUsd: usd.toFixed(6), costBasis: "rate",
    });
  }
  const at = (day: string, time = "12:00:00") => new Date(`${day}T${time}Z`);

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  describe("reading the state", () => {
    it("a stored value that cannot be read is the stop: corruption errs towards refusing", () => {
      assert.deepEqual(parsePauseState("{not json"), { ...RUNNING, paused: true, reason: "stop" });
      assert.deepEqual(parsePauseState(null), RUNNING);
    });

    it("today's figure is the re-armed one only on the day a resume set it", () => {
      const s = { ...RUNNING, rearmDay: "2099-01-01", rearmUsd: 7, rearmBaseUsd: 2 };
      assert.equal(thresholdFor(s, 5, "2099-01-01"), 7);
      assert.equal(thresholdFor(s, 5, "2099-01-02"), 5);
    });

    it("a day re-armed under the retired level keeps what had been spent and takes the new level (Issue #2071)", () => {
      const day = "2099-01-01";
      const saved = JSON.stringify({ paused: false, reason: null, since: null, rearmDay: day, rearmUsd: 30, trip: null });
      assert.equal(thresholdFor(parsePauseState(saved), 100, day), 105, "$5 spent at the resume under the $25 default");
      assert.equal(thresholdFor(parsePauseState(saved, 10), 100, day), 120, "$20 spent, under a level that had been set to $10");
      assert.equal(thresholdFor(parsePauseState(saved), 100, "2099-01-02"), 100);
    });

    it("finds the refusal however deep an SDK wraps it", () => {
      const wrapped = new Error("Connection error.", { cause: new Error("fetch failed", { cause: new AiPausedError("tripwire") }) });
      assert.equal(isAiPaused(wrapped), true);
      assert.equal(isAiPaused(new Error("other")), false);
    });

    it("a server that cannot confirm the state for five minutes refuses, and runs again once it can", async () => {
      let fail = false;
      __setPauseReaderForTest(async () => {
        if (fail) throw new Error("db down");
        return { state: RUNNING };
      });
      assert.equal(await currentPauseRefusal(), null);
      fail = true;
      __agePauseCacheForTest(PAUSE_UNCONFIRMED_LIMIT_MS - 60_000);
      assert.equal(await currentPauseRefusal(), null, "four minutes unconfirmed: still running on the last state");
      __agePauseCacheForTest(120_000);
      assert.equal(await currentPauseRefusal(), "unconfirmed");
      fail = false;
      __resetPauseCacheForTest();
      assert.equal(await currentPauseRefusal(), null);
    });
  });

  describe("the seam", () => {
    it("refuses a new paid submission before anything is sent, and records nothing", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const endpoint = `tpause-${randomUUID()}`;
      let sent = 0;
      const base = (async () => { sent++; return json({ request_id: "r" }); }) as typeof fetch;
      await assert.rejects(ledgerFetch(base)(`https://queue.fal.run/${endpoint}`, { method: "POST", body: "{}" }), (e) => isAiPaused(e));
      await flushCostWrites();
      assert.equal(sent, 0, "nothing left for the provider");
      assert.equal((await db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.endpoint, endpoint))).length, 0);
    });

    it("still collects a request already sent: a status or result read is never refused", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const base = (async () => json({ status: "COMPLETED" })) as typeof fetch;
      const res = await ledgerFetch(base)("https://queue.fal.run/fal-ai/x/requests/abc/status", { method: "GET" });
      assert.equal(res.status, 200);
    });
  });

  describe("the tripwire", () => {
    it("counts unpaid spending only: paid spending over the level never trips it", async () => {
      const day = "2099-02-01";
      await setUnpaidLevel(1, null);
      await spend(day, 5, "paid");
      await spend(day, 0.5, "unpaid");
      assert.equal((await runTripwire(at(day))).tripped, false);
      assert.equal(await currentPauseRefusal(), null);
      assert.deepEqual(alerts, []);
    });

    it("trips once past the level, rings once, re-arms one level higher on resume, trips again past that, and starts from the level the next day", async () => {
      const day = "2099-02-02";
      await setUnpaidLevel(1, null);
      await spend(day, 1.1, "unpaid");
      const first = await runTripwire(at(day));
      assert.equal(first.tripped, true);
      assert.equal(await currentPauseRefusal(), "tripwire");
      assert.equal((await runTripwire(at(day))).tripped, false, "a pause already on is left as it is");
      assert.deepEqual(alerts, ["ai_tripwire"], "rings once per crossing");

      await resumeAi(null, at(day));
      const resumed = await readPauseStatus(at(day));
      assert.equal(resumed.thresholdTodayUsd, 2.1, "today's total plus one level");
      assert.equal((await runTripwire(at(day))).tripped, false, "no re-trip at once after the resume");

      await spend(day, 1.1, "unpaid");
      assert.equal((await runTripwire(at(day))).tripped, true, "trips again one level higher");
      await resumeAi(null, at(day));

      const next = "2099-02-03";
      assert.equal((await readPauseStatus(at(next))).thresholdTodayUsd, 1, "the next day starts from the level");
      await spend(next, 0.9, "unpaid");
      assert.equal((await runTripwire(at(next))).tripped, false);
      assert.deepEqual(alerts, ["ai_tripwire", "ai_tripwire"]);
    });

    it("a stop is a stop: the tripwire does not change its reason, and its resume keeps today's figure until it is passed", async () => {
      const day = "2099-02-04";
      await setUnpaidLevel(1, null);
      await stopAi(null, at(day));
      await spend(day, 2, "unpaid");
      assert.equal((await runTripwire(at(day))).tripped, false);
      assert.equal((await readPauseStatus(at(day))).state.reason, "stop");
      await resumeAi(null, at(day));
      assert.equal((await readPauseStatus(at(day))).thresholdTodayUsd, 3, "already past the level: re-armed above today's total");

      const quiet = "2099-02-05";
      await stopAi(null, at(quiet));
      await resumeAi(null, at(quiet));
      assert.equal((await readPauseStatus(at(quiet))).thresholdTodayUsd, 1, "not passed: today's figure kept");
    });

    it("a level change moves a re-armed day's figure with it, so the level typed applies at once (#1572)", async () => {
      // The dev sequence of 2026-12-03: trip at a $0.01 test level, resume
      // (re-armed at the day's total plus $0.01), then the level raised.
      const day = "2099-02-09";
      await setUnpaidLevel(0.01, null, at(day));
      await spend(day, 0.112, "unpaid");
      assert.equal((await runTripwire(at(day, "01:33:30"))).tripped, true);
      await resumeAi(null, at(day, "01:35:12"));
      assert.equal((await readPauseStatus(at(day))).thresholdTodayUsd, 0.12, "re-armed at the total plus the $0.01 level");

      await setUnpaidLevel(25, null, at(day, "01:35:17"));
      assert.equal((await readPauseStatus(at(day))).thresholdTodayUsd, 25.11, "the total at the resume plus the new level");
      await spend(day, 0.45, "unpaid");
      assert.equal((await runTripwire(at(day, "23:52:43"))).tripped, false, "$0.56 does not trip a day raised to $25");

      await setUnpaidLevel(0.2, null, at(day, "23:53:00"));
      assert.equal((await readPauseStatus(at(day))).thresholdTodayUsd, 0.31, "a cut takes effect at once too");
      assert.equal((await runTripwire(at(day, "23:54:00"))).tripped, true, "and trips when already passed");

      const next = "2099-02-10";
      await setUnpaidLevel(3, null, at(next));
      assert.equal((await readPauseStatus(at(next))).thresholdTodayUsd, 3, "another day's re-arm is not touched: the level applies");
    });

    it("a level change on a day no resume re-armed changes only the level", async () => {
      const day = "2099-02-11";
      await setUnpaidLevel(1, null, at(day));
      await setUnpaidLevel(2, null, at(day));
      const status = await readPauseStatus(at(day));
      assert.equal(status.thresholdTodayUsd, 2);
      assert.equal(status.state.rearmUsd, null);
      const moved = await db.select().from(costLedgerChangesTable).where(eq(costLedgerChangesTable.action, "ai_rearm_moved"));
      assert.equal(moved.length, 0);
    });

    it("a tripped pause keeps the figures it tripped on, so the next UTC day still reads them, and a resume clears them (#1567)", async () => {
      const day = "2099-02-07";
      const next = "2099-02-08";
      await setUnpaidLevel(1, null);
      await spend(day, 1.234567, "unpaid");
      assert.equal((await runTripwire(at(day, "23:52:43"))).tripped, true);

      const after = await readPauseStatus(at(next, "00:23:00"));
      assert.equal(after.unpaidTodayUsd, 0, "today is a new UTC day with nothing spent");
      assert.deepEqual(after.state.trip, { day, unpaidUsd: 1.23, thresholdUsd: 1 }, "the trip's own day and figures");
      assert.ok(after.state.trip!.unpaidUsd > after.state.trip!.thresholdUsd, "the figure shown is past the figure it passed");

      await resumeAi(null, at(next, "00:24:00"));
      assert.equal((await readPauseStatus(at(next))).state.trip, null, "a resume clears the trip");
      await stopAi(null, at(next));
      assert.equal((await readPauseStatus(at(next))).state.trip, null, "a stop carries no trip");
    });

    it("a pause saved before the trip's figures existed reads with none", () => {
      const legacy = JSON.stringify({ paused: true, reason: "tripwire", since: "2099-01-01T00:00:00Z", rearmDay: null, rearmUsd: null });
      assert.equal(parsePauseState(legacy).trip, null);
      const stray = JSON.stringify({ paused: true, reason: "stop", since: "2099-01-01T00:00:00Z", trip: { day: "2099-01-01", unpaidUsd: 2, thresholdUsd: 1 } });
      assert.equal(parsePauseState(stray).trip, null, "only a tripwire pause carries one");
    });

    it("every change is logged with who made it", async () => {
      await stopAi(null, at("2099-02-06"));
      await resumeAi(null, at("2099-02-06"));
      const rows = await db.select().from(costLedgerChangesTable).where(eq(costLedgerChangesTable.vendor, "ai"));
      assert.deepEqual(rows.map((r) => r.action).sort(), ["ai_resumed", "ai_stopped"]);
    });

    it("refuses a level out of range", async () => {
      await assert.rejects(setUnpaidLevel(0, null), RangeError);
      await assert.rejects(setUnpaidLevel(100_001, null), RangeError);
    });
  });

  describe("the job queue", () => {
    it("a job that met the pause waits for the resume, uses no attempt, and says why — even when its helper swallowed the refusal", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const queue = `${QUEUE_PREFIX}${randomUUID().slice(0, 8)}`;
      registerJobHandler(queue, {
        async run() {
          try { await assertAiNotPaused(); } catch { /* a helper that logs and carries on */ }
          return { ok: false, error: "the helper gave up" };
        },
      });
      const { jobId } = await enqueueJob({ queue, payload: {} });
      const before = Date.now();
      await asyncJobsTick(db, new Date(), { queues: [queue] });
      const [row] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, jobId));
      assert.equal(row!.attempts, 0);
      assert.equal(row!.lastError, "waiting: paid AI work is paused");
      assert.notEqual(row!.status, "failed");
      assert.ok(row!.nextAttemptAt!.getTime() >= before + AI_PAUSE_RETRY_MS - 1_000);
      assert.deepEqual(alerts, []);
    });

    it("a waiting job is not handed to its handler again while the pause lasts, and runs once after the resume", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const queue = `${QUEUE_PREFIX}${randomUUID().slice(0, 8)}`;
      let runs = 0;
      registerJobHandler(queue, {
        async run() {
          runs += 1;
          await assertAiNotPaused();
          return { ok: true };
        },
      });
      const { jobId } = await enqueueJob({ queue, payload: {} });
      const due = () => db.update(asyncJobsTable).set({ nextAttemptAt: new Date(Date.now() - 1_000) }).where(eq(asyncJobsTable.id, jobId));
      await asyncJobsTick(db, new Date(), { queues: [queue] });
      assert.equal(runs, 1, "the first run meets the pause");
      for (let minute = 0; minute < 3; minute++) {
        await due();
        await asyncJobsTick(db, new Date(), { queues: [queue] });
      }
      assert.equal(runs, 1, "held, not run, each minute the pause lasts");
      const [held] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, jobId));
      assert.equal(held!.attempts, 0);
      assert.equal(held!.lastError, AI_PAUSE_WAITING);

      __resetPauseCacheForTest();
      __setPauseReaderForTest(async () => ({ state: RUNNING }));
      await due();
      await asyncJobsTick(db, new Date(), { queues: [queue] });
      assert.equal(runs, 2, "it runs after the resume");
      const [done] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, jobId));
      assert.equal(done!.status, "done");
    });

    it("a job that ended itself because of the pause (a member's picture) ends, and rings no failure alert", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const queue = `${QUEUE_PREFIX}${randomUUID().slice(0, 8)}`;
      registerJobHandler(queue, {
        async run() {
          try { await assertAiNotPaused(); } catch { return terminalFailure("ai_paused", "paused"); }
          return { ok: true };
        },
      });
      const { jobId } = await enqueueJob({ queue, payload: {} });
      await asyncJobsTick(db, new Date(), { queues: [queue] });
      const [row] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, jobId));
      assert.equal(row!.status, "failed");
      assert.deepEqual(alerts, []);
    });
  });

  // PR #1486 round 2: the classifier's timeout races the whole submission, the
  // seam's pause read included. A pause, or a state this server cannot confirm,
  // is never declared an "error", which fail-open would let through.
  describe("the safety check's timeout", () => {
    /** The seam's own refusal, then a classification: what fal's client does through the seam. */
    const seamFal = { async subscribe() { await assertAiNotPaused(); return { nsfw_score: 0 }; } };
    const slow = (state: AiPauseState, ms: number) => async () => { await new Promise((r) => setTimeout(r, ms)); return { state }; };

    it("a stop already known, with a pause read slower than the classifier's timeout, answers paused", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      await currentPauseRefusal();
      __agePauseCacheForTest(31_000); // the copy is due for a re-read
      __setPauseReaderForTest(slow(STOPPED, 200));
      const decision = await classifyAndDecide("u", { nsfwModeEnabled: false, overrides: { falImpl: seamFal, endpoint: DEFAULT_NSFW_ENDPOINT, timeoutMs: 20 } });
      assert.deepEqual(decision, { outcome: "paused", reason: "stop" });
    });

    it("a state this server cannot confirm answers paused, never error", async () => {
      __setPauseReaderForTest(async () => { throw new Error("store unreachable"); });
      const decision = await classifyAndDecide("u", { nsfwModeEnabled: false, overrides: { falImpl: { async subscribe() { throw new Error("fal-down"); } }, endpoint: DEFAULT_NSFW_ENDPOINT } });
      assert.deepEqual(decision, { outcome: "paused", reason: "unconfirmed" });
    });

    it("running: an ordinary classifier failure is still an error, for the configured fail-open", async () => {
      __setPauseReaderForTest(async () => ({ state: RUNNING }));
      const decision = await classifyAndDecide("u", { nsfwModeEnabled: false, overrides: { falImpl: { async subscribe() { throw new Error("fal-down"); } }, endpoint: DEFAULT_NSFW_ENDPOINT } });
      assert.equal(decision.outcome, "error");
    });
  });

  describe("the answer", () => {
    function app(user?: { isAdmin: boolean }) {
      const a = express();
      a.use((req, _res, next) => { (req as { user?: unknown }).user = user; next(); });
      a.use(aiPauseResponseMiddleware());
      a.get("/api/thing", async (_req, res) => {
        try { await assertAiNotPaused(); res.json({ ok: true }); } catch { res.status(500).json({ error: "Something went wrong" }); }
      });
      a.get("/api/admin/thing", async (_req, res) => {
        try { await assertAiNotPaused(); res.json({ ok: true }); } catch { res.status(502).json({ error: "Bad gateway" }); }
      });
      a.get("/api/own", async (_req, res) => {
        try { await assertAiNotPaused(); res.json({ ok: true }); } catch { res.status(503).json({ error: "ai_paused", message: "own words" }); }
      });
      a.get("/api/unrelated", async (_req, res) => { res.status(500).json({ error: "Something went wrong" }); });
      return a;
    }

    it("a member's 5xx that met the pause becomes a 503 with the member's message", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const res = await request(app()).get("/api/thing");
      assert.equal(res.status, 503);
      assert.equal(res.body.code, "AI_PAUSED");
      assert.match(res.body.message, /Nothing was taken from your Hypium/);
    });

    it("an admin's says why and where to resume", async () => {
      __setPauseReaderForTest(async () => ({ state: { ...STOPPED, reason: "tripwire" } }));
      const res = await request(app({ isAdmin: true })).get("/api/admin/thing");
      assert.equal(res.status, 503);
      assert.match(res.body.error, /daily limit/);
      assert.match(res.body.error, /Costs page/);
    });

    it("leaves alone an answer already in the pause's shape, and a 5xx that never met the pause", async () => {
      __setPauseReaderForTest(async () => ({ state: STOPPED }));
      const own = await request(app()).get("/api/own");
      assert.deepEqual(own.body, { error: "ai_paused", message: "own words" });
      const other = await request(app()).get("/api/unrelated");
      assert.equal(other.status, 500);
    });

    it("running: nothing changes", async () => {
      __setPauseReaderForTest(async () => ({ state: RUNNING }));
      const res = await request(app()).get("/api/thing");
      assert.deepEqual(res.body, { ok: true });
    });
  });
});
