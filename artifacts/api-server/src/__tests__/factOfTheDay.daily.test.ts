/**
 * Fact of the Day at most once per send period, for every instance, entry
 * point and retry (Issue #1092; jobs/factOfTheDay.ts, runDailyFactOfTheDay).
 * Against the test database with real queue rows and the real transaction,
 * since only those show a rollback. Recipients and the fact are injected; the
 * rows are written under the test key and counted, never delivered.
 */
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { db, pool } from "@workspace/db";
import { asyncJobsTable, factOfTheDaySendsTable, usersTable, workerLaneHeartbeatsTable } from "@workspace/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  currentSendMark,
  msUntilNextSend,
  sendDayOf,
  factOfTheDayStep,
  runDailyFactOfTheDay,
  type DailySendDeps,
} from "../jobs/factOfTheDay.js";
import { JOB_PRIORITY } from "../lib/asyncJobs.js";
import { sendEmail } from "../lib/email.js";
import { ADVISORY_LOCK_KEYS } from "../lib/advisoryLockKeys.js";
import { lastTaskCompletion, RETRY_AFTER_FAILURE_MS, TASK_INSTANCE_ID, taskLane } from "../lib/recurringTasks.js";
import { runStepsOnce } from "../lib/taskScheduler.js";

const DOMAIN = "fotd-daily.example.test";
const recipients = ["a", "b", "c"].map((n) => ({ id: `fotd-${n}`, email: `${n}@${DOMAIN}`, displayName: null, pronouns: null }));
// 08:00:05 in New York (EST) on 2026-11-20.
const NOW = new Date("2026-11-20T13:00:05Z");
// Every New York send day these tests write a send record for; each test starts without them.
const TEST_DAYS = ["2026-03-07", "2026-03-08", "2026-10-31", "2026-11-01", "2026-11-19", "2026-11-20"];

function deps(over: Partial<DailySendDeps> = {}): DailySendDeps {
  return {
    now: NOW,
    fact: async () => ({ id: 1, text: "{NAME} once out-stared the sun." }),
    recipients: async () => recipients,
    insertUnderTestKey: true,
    ...over,
  };
}

async function queued(): Promise<number> {
  const rows = await db.select({ n: sql<number>`count(*)::int` }).from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${"%@" + DOMAIN}`));
  return rows[0]!.n;
}

async function clean(): Promise<void> {
  await db.delete(factOfTheDaySendsTable).where(inArray(factOfTheDaySendsTable.sendDay, TEST_DAYS));
  await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${"%@" + DOMAIN}`));
  await db.delete(workerLaneHeartbeatsTable).where(and(
    eq(workerLaneHeartbeatsTable.instanceId, TASK_INSTANCE_ID),
    eq(workerLaneHeartbeatsTable.lane, taskLane("fact_of_the_day")),
  ));
}

describe("Fact of the Day, once per send period", () => {
  // Each recipient is a real account: a list email carries an unsubscribe
  // token issued for its member (launch Phase 12).
  before(async () => {
    await db.delete(usersTable).where(inArray(usersTable.id, recipients.map((r) => r.id)));
    await db.insert(usersTable).values(recipients.map((r) => ({ id: r.id, email: r.email })));
  });
  beforeEach(clean);
  after(async () => {
    await clean();
    await db.delete(usersTable).where(inArray(usersTable.id, recipients.map((r) => r.id)));
  });

  it("queues one email per recipient and writes the day's mark in the same commit; a second call queues nothing", async () => {
    assert.equal((await runDailyFactOfTheDay(deps())).outcome, "sent");
    assert.equal(await queued(), 3);
    assert.equal((await lastTaskCompletion("fact_of_the_day"))?.toISOString(), NOW.toISOString());
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-20T15:00:00Z") }))).outcome, "already-sent");
    assert.equal(await queued(), 3);
    const [record] = await db.select().from(factOfTheDaySendsTable).where(eq(factOfTheDaySendsTable.sendDay, "2026-11-20"));
    assert.equal(record?.queued, 3, "the day's send record, in the same commit");
  });

  it("a send record for the New York day refuses a second batch even without the mark", async () => {
    await db.insert(factOfTheDaySendsTable).values({ sendDay: "2026-11-20", factId: null, queued: 1, skipped: 0 });
    assert.equal((await runDailyFactOfTheDay(deps())).outcome, "already-sent");
    assert.equal(await queued(), 0);
  });

  it("a mark that fails to write leaves nothing queued, and the next call queues the full batch once", async () => {
    await assert.rejects(runDailyFactOfTheDay(deps({ beforeMark: async () => { throw new Error("mark write failed"); } })));
    assert.equal(await queued(), 0);
    assert.equal(await lastTaskCompletion("fact_of_the_day"), null);
    assert.equal((await runDailyFactOfTheDay(deps())).outcome, "sent");
    assert.equal(await queued(), 3);
  });

  it("a send stopped part-way leaves nothing queued, and the retry queues each member once", async () => {
    let fail = true;
    const third = {
      id: "fotd-c", displayName: null, pronouns: null,
      get email(): string {
        if (fail) throw new Error("process stopped mid-send");
        return `c@${DOMAIN}`;
      },
    };
    const partWay = deps({ recipients: async () => [recipients[0]!, recipients[1]!, third] });
    await assert.rejects(runDailyFactOfTheDay(partWay));
    assert.equal(await queued(), 0, "the two queued before the stop were rolled back with it");
    fail = false;
    assert.equal((await runDailyFactOfTheDay(partWay)).outcome, "sent");
    assert.equal(await queued(), 3);
  });

  it("two calls at once queue one batch between them", async () => {
    const results = await Promise.all([runDailyFactOfTheDay(deps()), runDailyFactOfTheDay(deps())]);
    const outcomes = results.map((r) => r.outcome).sort();
    assert.ok(outcomes.includes("sent"));
    assert.equal(await queued(), 3);
  });

  it("while another instance holds the send, it reports so and queues nothing; the scheduler looks again in minutes", async () => {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock($1)", [ADVISORY_LOCK_KEYS.factOfTheDay]);
      assert.equal((await runDailyFactOfTheDay(deps())).outcome, "another-instance-is-sending");
      assert.equal(await queued(), 0);
      const delay = await runStepsOnce({
        cadenceMs: 24 * 60 * 60 * 1000,
        nextMarkMs: () => msUntilNextSend(NOW),
        steps: [factOfTheDayStep(deps())],
      });
      assert.equal(delay, RETRY_AFTER_FAILURE_MS);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    assert.equal((await runDailyFactOfTheDay(deps())).outcome, "sent");
    assert.equal(await queued(), 3);
  });

  it("a start after 08:00 New York with no send recorded for today catches up; before 08:00 it waits", async () => {
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-19T13:00:04Z") }))).outcome, "sent");
    await clean();
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-19T13:00:04Z") }))).outcome, "sent");
    // 07:59 in New York the next day: still the 19th's period.
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-20T12:59:00Z") }))).outcome, "already-sent");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-20T13:20:00Z") }))).outcome, "sent");
  });

  it("each New York day sends exactly once across both daylight-saving changes", async () => {
    // Spring forward, Sunday 2026-03-08: the period from Saturday's 08:00 EST is 23 hours.
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-03-07T13:00:05Z") }))).outcome, "sent");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-03-08T11:59:00Z") }))).outcome, "already-sent", "07:59 EDT is still Saturday's period");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-03-08T12:00:05Z") }))).outcome, "sent", "08:00 EDT is Sunday's");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-03-08T20:00:00Z") }))).outcome, "already-sent");
    // Fall back, Sunday 2026-11-01: the period from Saturday's 08:00 EDT is 25 hours.
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-10-31T12:00:05Z") }))).outcome, "sent");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-01T12:30:00Z") }))).outcome, "already-sent", "07:30 EST is still Saturday's period");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-01T13:00:05Z") }))).outcome, "sent", "08:00 EST is Sunday's");
    assert.equal((await runDailyFactOfTheDay(deps({ now: new Date("2026-11-02T03:00:00Z") }))).outcome, "already-sent");
    const days = (await db.select({ d: factOfTheDaySendsTable.sendDay }).from(factOfTheDaySendsTable)
      .where(inArray(factOfTheDaySendsTable.sendDay, TEST_DAYS))).map((r) => r.d).sort();
    assert.deepEqual(days, ["2026-03-07", "2026-03-08", "2026-10-31", "2026-11-01"]);
  });

  it("the send period starts at the most recent 08:00 in New York, winter and summer, and the next is one New York day away", () => {
    // Winter (EST, UTC-5).
    assert.equal(currentSendMark(new Date("2026-11-20T12:59:59Z")).toISOString(), "2026-11-19T13:00:00.000Z");
    assert.equal(currentSendMark(new Date("2026-11-20T13:00:00Z")).toISOString(), "2026-11-20T13:00:00.000Z");
    assert.equal(msUntilNextSend(new Date("2026-11-20T12:59:00Z")), 60_000);
    assert.equal(msUntilNextSend(new Date("2026-11-20T13:00:00Z")), 24 * 60 * 60 * 1000);
    // Summer (EDT, UTC-4).
    assert.equal(currentSendMark(new Date("2026-07-04T12:00:00Z")).toISOString(), "2026-07-04T12:00:00.000Z");
    assert.equal(currentSendMark(new Date("2026-07-04T11:59:59Z")).toISOString(), "2026-07-03T12:00:00.000Z");
    // Late evening in New York is already the next UTC day: still that New York day's period.
    assert.equal(currentSendMark(new Date("2026-07-05T03:30:00Z")).toISOString(), "2026-07-04T12:00:00.000Z");
    assert.equal(sendDayOf(currentSendMark(new Date("2026-07-05T03:30:00Z"))), "2026-07-04");
    // The two daylight-saving days: 23 and 25 hours to the next send.
    assert.equal(msUntilNextSend(new Date("2026-03-07T13:00:00Z")), 23 * 60 * 60 * 1000);
    assert.equal(msUntilNextSend(new Date("2026-10-31T12:00:00Z")), 25 * 60 * 60 * 1000);
    // Month and year ends roll over.
    assert.equal(msUntilNextSend(new Date("2026-12-31T13:00:00Z")), 24 * 60 * 60 * 1000);
    assert.equal(sendDayOf(currentSendMark(new Date("2027-01-01T05:00:00Z"))), "2026-12-31");
  });

  it("queues the batch at background priority, so account mail queued after it is claimed first", async () => {
    assert.equal((await runDailyFactOfTheDay(deps())).outcome, "sent");
    await sendEmail({ to: `reset@${DOMAIN}`, kind: "password_reset", subject: "Reset", text: "reset" }, undefined, { insertUnderTestKey: true });
    const rows = await db.select({ to: sql<string>`${asyncJobsTable.payload}->>'to'`, priority: asyncJobsTable.priority })
      .from(asyncJobsTable)
      .where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${"%@" + DOMAIN}`));
    assert.equal(rows.length, 4);
    for (const r of rows) {
      assert.equal(r.priority, r.to === `reset@${DOMAIN}` ? JOB_PRIORITY.normal : JOB_PRIORITY.background, r.to);
    }
  });

  it("no caller reaches the raw send around the guard", async () => {
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join, dirname } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      return statSync(p).isDirectory() ? (n === "__tests__" ? [] : walk(p)) : /\.ts$/.test(n) ? [p] : [];
    });
    for (const f of walk(SRC)) {
      assert.ok(!readFileSync(f, "utf8").includes("runFactOfTheDayJob"), `${f} names the unguarded send`);
    }
  });
});
