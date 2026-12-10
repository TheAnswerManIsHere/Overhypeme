/**
 * The health-transition record (launch Phase 18, increment 2; plan
 * docs/plans/PLAN_PHASE18_SEED.md, "The health-transition record";
 * lib/healthTransitions.ts):
 *  - a verdict that turns unhealthy for one evaluation leaves exactly one
 *    record naming the part, and the recovery leaves one more;
 *  - an unchanged verdict writes nothing; a second part failing is a new row;
 *  - with the table write forced to fail, the health answer is unchanged and
 *    the diagnosis goes once to the database-independent path;
 *  - the Operations API lists the record, and the retention-windows job
 *    deletes rows older than 30 days.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { asc, like } from "drizzle-orm";

import { db } from "@workspace/db";
import { healthTransitionsTable, usersTable } from "@workspace/db/schema";
import { RETENTION_SCHEDULE } from "@workspace/db/retention-schedule";

import {
  __lastHealthRecordingForTest,
  __setOperationalHealthDepsForTest,
  operationalHealthCached,
  type OperationalHealthDeps,
} from "../lib/operationalHealth.js";
import {
  HEALTH_TRANSITION_RETENTION_DAYS,
  __setHealthTransitionDepsForTest,
  healthSignature,
  lastUnstoredTransition,
  summarizeHealth,
} from "../lib/healthTransitions.js";
import { runRetentionWindowJobs } from "../lib/dataLifecycle.js";
import adminOperationsRouter, { __setOperationsLimiterForTest } from "../routes/adminOperations.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const quiet: OperationalHealthDeps = {
  lanes: async () => [],
  tasks: async () => [],
  jobs: async () => ({ unclaimedQueues: [], held: [] }),
  payments: async () => ({ status: "ok", expected: 0, unprocessed: 0, oldestUnprocessedAt: null, missing: [] }),
  reconciliation: async () => ({ open: 0, oldestOpenAt: null }),
};
const stalledBulk: Partial<OperationalHealthDeps> = { lanes: async () => [{ lane: "bulk", stalled: true } as never] };
const overdueTask: Partial<OperationalHealthDeps> = { tasks: async () => [{ id: "content_purge", overdue: true } as never] };
const lanesUnreadable: Partial<OperationalHealthDeps> = { lanes: async () => { throw new Error("db down"); } };

/** One evaluation, as the uptime check would cause it, and its record write settled. */
async function evaluate(parts: Partial<OperationalHealthDeps> = {}) {
  __setOperationalHealthDepsForTest({ ...quiet, ...parts }); // also drops the cached verdict
  const health = await operationalHealthCached();
  await __lastHealthRecordingForTest();
  return health;
}

const rows = () => db.select().from(healthTransitionsTable).orderBy(asc(healthTransitionsTable.id));

describe("the health-transition record", () => {
  beforeEach(async () => {
    __setHealthTransitionDepsForTest(null);
    await db.delete(healthTransitionsTable);
  });
  after(async () => {
    __setOperationalHealthDepsForTest(null);
    __setHealthTransitionDepsForTest(null);
    await db.delete(healthTransitionsTable);
  });

  it("an empty record reads as healthy: a healthy evaluation writes nothing", async () => {
    await evaluate();
    await evaluate();
    assert.equal((await rows()).length, 0);
  });

  it("one unhealthy evaluation leaves exactly one record naming the part, and the recovery one more", async () => {
    await evaluate();
    await evaluate(stalledBulk);
    await evaluate();
    const r = await rows();
    assert.equal(r.length, 2);
    assert.equal(r[0]!.verdict, "unhealthy");
    assert.deepEqual(r[0]!.failedParts, [{ part: "lanes", state: "unhealthy", reason: "stalled: bulk" }]);
    assert.equal(r[1]!.verdict, "healthy");
    assert.deepEqual(r[1]!.failedParts, []);
  });

  it("an unchanged verdict writes nothing more; a second part failing is a new row naming both", async () => {
    await evaluate(stalledBulk);
    await evaluate(stalledBulk);
    await evaluate({ ...stalledBulk, ...overdueTask });
    const r = await rows();
    assert.equal(r.length, 2);
    assert.deepEqual(r[1]!.failedParts.map((p) => p.part), ["lanes", "tasks"]);
  });

  it("a part that cannot be judged is recorded as unjudgeable, with its reason", async () => {
    await evaluate(lanesUnreadable);
    await evaluate({ payments: async () => ({ status: "unjudgeable", reason: "incomplete" }) });
    const r = await rows();
    assert.equal(r.length, 2);
    assert.equal(r[0]!.verdict, "unjudgeable");
    assert.deepEqual(r[0]!.failedParts, [{ part: "lanes", state: "unjudgeable", reason: "could not be read" }]);
    assert.deepEqual(r[1]!.failedParts, [{ part: "payments", state: "unjudgeable", reason: "incomplete" }]);
  });

  it("unhealthy outranks unjudgeable in the verdict; the reason text is not part of the comparison", () => {
    const base = { checkedAt: new Date(), healthy: false, tasks: { status: "ok", healthy: true, detail: [] }, jobs: { status: "ok", healthy: true, detail: { unclaimedQueues: [], held: [] } }, reconciliation: { status: "ok", healthy: true, detail: { open: 0 } } } as const;
    const mixed = summarizeHealth({ ...base, lanes: { status: "unjudgeable" }, payments: { status: "ok", healthy: false, detail: { unprocessed: 2 } } });
    assert.equal(mixed.verdict, "unhealthy");
    const more = summarizeHealth({ ...base, lanes: { status: "unjudgeable" }, payments: { status: "ok", healthy: false, detail: { unprocessed: 9 } } });
    assert.notEqual(mixed.failedParts[1]!.reason, more.failedParts[1]!.reason);
    assert.equal(healthSignature(mixed), healthSignature(more));
  });

  it("when the write fails, the answer is unchanged and the diagnosis goes once to the database-independent path", async () => {
    const reports: Array<{ kind: string; detail: unknown }> = [];
    __setHealthTransitionDepsForTest({
      db: { transaction: async () => { throw new Error("the database is down"); } } as never,
      report: (kind, _title, detail) => { reports.push({ kind, detail }); },
    });
    const health = await evaluate(stalledBulk);
    assert.equal(health.healthy, false, "the verdict is the evaluation's, untouched");
    assert.equal(health.lanes.status, "ok");
    await evaluate(stalledBulk); // the same change again: not reported twice
    assert.equal(reports.length, 1);
    assert.equal(reports[0]!.kind, "health_transition_unstored");
    const detail = reports[0]!.detail as Record<string, unknown>;
    assert.equal(detail["verdict"], "unhealthy");
    assert.match(String(detail["failedParts"]), /stalled: bulk/);
    assert.equal(lastUnstoredTransition()?.verdict, "unhealthy");
    await evaluate(); // a different change while still failing: reported
    assert.equal(reports.length, 2);
    assert.equal((await rows()).length, 0);
  });

  it("a reporter that throws still leaves the answer and the caller unharmed", async () => {
    __setHealthTransitionDepsForTest({
      db: { transaction: async () => { throw new Error("down"); } } as never,
      report: () => { throw new Error("Sentry is down too"); },
    });
    const health = await evaluate(stalledBulk);
    assert.equal(health.healthy, false);
  });

  it("the retention-windows job deletes rows older than 30 days and keeps the rest", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - (HEALTH_TRANSITION_RETENTION_DAYS + 1) * 24 * 60 * 60_000);
    const recent = new Date(now.getTime() - (HEALTH_TRANSITION_RETENTION_DAYS - 1) * 24 * 60 * 60_000);
    await db.insert(healthTransitionsTable).values([
      { recordedAt: old, verdict: "unhealthy", failedParts: [] },
      { recordedAt: recent, verdict: "healthy", failedParts: [] },
    ]);
    const result = await runRetentionWindowJobs(now);
    assert.equal(result.oldHealthTransitionsDeleted, 1);
    const left = await rows();
    assert.equal(left.length, 1);
    assert.equal(left[0]!.verdict, "healthy");
  });

  it("the retention schedule states the window the job uses", () => {
    const rule = RETENTION_SCHEDULE["health_transitions"]!.rules.find((r) => r.kind === "job");
    assert.ok(rule && rule.kind === "job");
    assert.equal(`${rule.job}: ${rule.window}`, `retention-windows: ${HEALTH_TRANSITION_RETENTION_DAYS} days`);
  });
});

describe("/admin/operations: the health record", () => {
  const PREFIX = "tht-";
  let adminId: string;
  before(async () => {
    adminId = `${PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@example.test`, profileImageUrl: null, isAdmin: true });
    __setOperationsLimiterForTest(async () => ({ allowed: true }) as never);
  });
  after(async () => {
    __setOperationsLimiterForTest(null);
    __setOperationalHealthDepsForTest(null);
    __setHealthTransitionDepsForTest(null);
    await db.delete(healthTransitionsTable);
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  });

  it("lists the changes newest first, and says when one could not be stored", async () => {
    __setHealthTransitionDepsForTest(null);
    await db.delete(healthTransitionsTable);
    await evaluate(stalledBulk);
    await evaluate();
    const app = buildTestApp({ kind: "authenticated", userId: adminId }, adminOperationsRouter);
    const res = await request(app).get("/api/admin/operations");
    assert.equal(res.status, 200);
    assert.equal(res.body.healthRecord.status, "ok");
    assert.deepEqual(res.body.healthRecord.transitions.map((t: { verdict: string }) => t.verdict), ["healthy", "unhealthy"]);
    assert.equal(res.body.healthRecord.unstored, null);
    assert.equal(res.body.healthRecord.sentryLink, null);

    __setHealthTransitionDepsForTest({ db: { transaction: async () => { throw new Error("down"); } } as never, report: () => {} });
    await evaluate(overdueTask);
    const after = await request(app).get("/api/admin/operations");
    assert.equal(after.body.healthRecord.unstored.verdict, "unhealthy");
    assert.match(after.body.healthRecord.sentryLink, /operational_diagnosis%3Ahealth_transition_unstored/);
  });
});
