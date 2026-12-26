/**
 * The image's roles (lib/processRole.ts): which arguments name one, what each
 * needs before it starts, and what a process without the background work reads
 * of it. The roles running for real, on a real image, are the acceptance
 * tests' (e2e/acceptance/awsHosting.spec.ts).
 */
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { workerLaneHeartbeatsTable } from "@workspace/db/schema";
import { missingSettings, processRole, roleFrom, runsBackgroundWork, servesRequests, setProcessRole, type ProcessRole } from "../lib/processRole";
import { keepRunning } from "../lib/keepRunning";
import { graceSweepHealth } from "../lib/membershipSchedules";
import { TASK_INSTANCE_ID, taskLane } from "../lib/recurringTasks";
import { assertStripeMirrorCurrent, migrateStripeMirror } from "../lib/stripeMirrorSchema";

const PRODUCTION: NodeJS.ProcessEnv = {
  APP_ENVIRONMENT: "production",
  DATABASE_URL: "postgres://db",
  PORT: "8080",
  PRIVATE_OBJECT_DIR: "/b/private",
  PUBLIC_OBJECT_SEARCH_PATHS: "/b/public",
  SITE_BASE_URL: "https://overhype.me",
  IP_HASH_SALT: "s".repeat(16),
  ALLOWED_ORIGINS: "https://overhype.me",
  CRON_SECRET: "c",
  TURNSTILE_SECRET_KEY: "t",
  FAL_AI_API_KEY: "f",
  OPENAI_API_KEY: "o",
  RESEND_API_KEY_PROD: "r",
};
const without = (...names: string[]) => Object.fromEntries(Object.entries(PRODUCTION).filter(([name]) => !names.includes(name)));

describe("process roles", () => {
  afterEach(() => setProcessRole("all"));

  it("runs everything with no argument, one role when named, and refuses any other word", () => {
    assert.equal(roleFrom(undefined), "all");
    for (const role of ["api", "worker", "migrate"]) assert.equal(roleFrom(role), role);
    for (const wrong of ["web", "all", "", "API"]) assert.throws(() => roleFrom(wrong), /is not a role this server has/, wrong);
  });

  it("gives requests to api, background work to worker, and both to a process that is every role", () => {
    const does = (role: ProcessRole) => (setProcessRole(role), [servesRequests(), runsBackgroundWork()]);
    assert.deepEqual(does("api"), [true, false]);
    assert.deepEqual(does("worker"), [false, true]);
    assert.deepEqual(does("migrate"), [false, false]);
    assert.deepEqual(does("all"), [true, true]);
    assert.equal(processRole(), "all");
  });

  it("names every setting a role lacks, and asks no role for another's", () => {
    for (const role of ["api", "worker", "migrate"] as const) assert.deepEqual(missingSettings(role, PRODUCTION), [], role);
    assert.deepEqual(missingSettings("api", { APP_ENVIRONMENT: "preview" }), ["DATABASE_URL", "PORT", "PRIVATE_OBJECT_DIR", "PUBLIC_OBJECT_SEARCH_PATHS"]);
    assert.deepEqual(missingSettings("worker", without("PORT", "CRON_SECRET", "ALLOWED_ORIGINS", "TURNSTILE_SECRET_KEY")), []);
    assert.deepEqual(missingSettings("migrate", { APP_ENVIRONMENT: "production", DATABASE_URL: "postgres://db", IP_HASH_SALT: "s".repeat(16) }), []);
    assert.deepEqual(missingSettings("migrate", {}), ["APP_ENVIRONMENT", "DATABASE_URL"], "a role never runs without being told where it is");
    assert.deepEqual(missingSettings("all", {}), ["PORT"], "one process for everything is asked for what it was always asked for");
    assert.deepEqual(missingSettings("all", { REPLIT_DEPLOYMENT: "1", PORT: "1" }), ["CRON_SECRET"]);
    assert.deepEqual(missingSettings("api", { ...PRODUCTION, DATABASE_URL: "  " }), ["DATABASE_URL"], "blank is missing");
  });

  it("asks an open site for what a preview does without", () => {
    const needed = ["SITE_BASE_URL", "IP_HASH_SALT", "ALLOWED_ORIGINS", "CRON_SECRET", "TURNSTILE_SECRET_KEY"];
    for (const APP_ENVIRONMENT of ["production", "staging"]) {
      assert.deepEqual(missingSettings("api", { ...without(...needed), APP_ENVIRONMENT }), needed, APP_ENVIRONMENT);
    }
    assert.deepEqual(missingSettings("api", { ...without(...needed), APP_ENVIRONMENT: "preview" }), []);
  });

  it("asks for a vendor's key, by either of its names, unless a double stands in", () => {
    const keys = ["FAL_AI_API_KEY or FAL_KEY", "OPENAI_API_KEY"];
    assert.deepEqual(missingSettings("worker", without("FAL_AI_API_KEY", "OPENAI_API_KEY")), keys);
    assert.deepEqual(missingSettings("worker", { ...without("FAL_AI_API_KEY"), FAL_KEY: "f" }), []);
    assert.deepEqual(missingSettings("worker", { ...without("FAL_AI_API_KEY", "OPENAI_API_KEY"), APP_ENVIRONMENT: "staging", AI_BACKEND: "recorded-double" }), []);
  });

  it("stops a worker when told to, cleanly", () => {
    const exits: number[] = [];
    keepRunning((code) => exits.push(code))("SIGTERM");
    assert.deepEqual(exits, [0]);
  });
});

describe("what the api role reads of the worker's grace sweep", () => {
  const lane = taskLane("grace_sweep");
  const row = and(eq(workerLaneHeartbeatsTable.instanceId, TASK_INSTANCE_ID), eq(workerLaneHeartbeatsTable.lane, lane));
  let saved: (typeof workerLaneHeartbeatsTable.$inferSelect)[] = [];
  before(async () => { saved = await db.select().from(workerLaneHeartbeatsTable).where(row); });
  after(async () => {
    setProcessRole("all");
    await db.delete(workerLaneHeartbeatsTable).where(row);
    if (saved.length > 0) await db.insert(workerLaneHeartbeatsTable).values(saved);
  });

  it("is its durable record, not this process's own silence", async () => {
    // A record newer than this process, so the answer can only have come from it.
    const completed = new Date(Date.now() + 3_600_000);
    await db.delete(workerLaneHeartbeatsTable).where(row);
    setProcessRole("api");
    assert.equal((await graceSweepHealth()).neverRun, true, "no record yet");
    // Never completed: counted from when the sweep was first expected, so an api restart does not reset it.
    await db.insert(workerLaneHeartbeatsTable).values({ instanceId: TASK_INSTANCE_ID, lane, workerProtocolVersion: 1, lastScheduledAt: new Date(completed.getTime() - 60_000) });
    const waiting = await graceSweepHealth(completed.getTime());
    assert.deepEqual([waiting.staleSeconds, waiting.neverSucceeded], [60, true]);
    await db.update(workerLaneHeartbeatsTable).set({ lastTickCompletedAt: completed }).where(row);
    const health = await graceSweepHealth(completed.getTime() + 60_000);
    assert.equal(health.staleSeconds, 60);
    assert.equal(health.neverRun, false);
    assert.equal(health.alerting, false);
    assert.equal(health.lastSuccessAt, completed.toISOString());
    const late = await graceSweepHealth(completed.getTime() + (health.alertAfterSeconds + 1) * 1000);
    assert.equal(late.alerting, true, "a sweep that stopped is reported");
  });
});

describe("the Stripe tables' schema check", () => {
  it("accepts a database at this release's Stripe tables, and refuses one behind it or without them", async () => {
    await migrateStripeMirror({ databaseUrl: process.env.DATABASE_URL! });
    await assertStripeMirrorCurrent();
    // Undone at the end: other suites share these tables.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM stripe._migrations WHERE id = (SELECT max(id) FROM stripe._migrations)");
      await assert.rejects(assertStripeMirrorCurrent(client), /schema is older than this release: 1 migration\(s\) not applied/);
      await client.query("ALTER TABLE stripe._migrations RENAME TO gone");
      await assert.rejects(assertStripeMirrorCurrent(client), /schema is older than this release/);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
