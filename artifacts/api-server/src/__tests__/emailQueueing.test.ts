/**
 * Mail queued by a process that cannot send it. The api role holds no Resend
 * key: the worker sends, and refuses to start in production without one. The
 * runner's shared process has a dummy key, so that half runs in a child.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { asyncJobsTable, passwordResetTokensTable, usersTable } from "@workspace/db/schema";
import { getResendApiKey } from "../lib/email.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

describe("the Resend key a process sends with", () => {
  it("is production's own in production alone", () => {
    const answers = ["production", "staging", "preview", "development", "test"]
      .map((name) => getResendApiKey({ RESEND_API_KEY_PROD: "prod", RESEND_API_KEY_DEV: "", APP_ENVIRONMENT: name }));
    assert.deepEqual(answers, ["prod", undefined, undefined, undefined, undefined]);
    assert.equal(getResendApiKey({ APP_ENVIRONMENT: "development", RESEND_API_KEY_DEV: "dev", RESEND_API_KEY: "either" }), "dev");
    assert.equal(getResendApiKey({ APP_ENVIRONMENT: "development", RESEND_API_KEY: "either" }), "either");
  });
});

describe("mail in a process with no Resend key", () => {
  const id = `email_queue_${randomUUID().slice(0, 12)}`;
  const email = `${id}@example.test`;
  const toThem = sql`${asyncJobsTable.payload}->>'to' = ${email}`;

  before(async () => { await db.insert(usersTable).values({ id, email, membershipTier: "registered", isActive: true }); });
  after(async () => {
    await db.delete(asyncJobsTable).where(toThem);
    await db.delete(passwordResetTokensTable).where(eq(passwordResetTokensTable.userId, id));
    await db.delete(usersTable).where(eq(usersTable.id, id));
  });

  it("is queued by production's api role, whose worker is known to hold the key, and by no other", async () => {
    const env = { ...process.env };
    for (const key of ["RESEND_API_KEY", "RESEND_API_KEY_DEV", "RESEND_API_KEY_PROD"]) delete env[key];
    const run = spawnSync(process.execPath, ["--import", "tsx/esm", path.join(HERE, "fixtures/emailQueueProbe.ts"), id, email], { env, encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    const probe = JSON.parse(run.stdout.trim().split("\n").filter((l) => l.startsWith("{\"enabled\"")).pop() ?? "null");
    assert.equal(probe?.enabled, false, "the probe must have no transport");
    assert.deepEqual(Object.keys(probe.answers).filter((k) => probe.answers[k]), ["api production"]);

    assert.equal(probe.verification, "sent");
    const queued = await db.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable).where(toThem);
    assert.deepEqual(queued.map((j) => (j.payload as { kind: string }).kind).sort(), ["email_verification", "password_reset"]);
  });
});
