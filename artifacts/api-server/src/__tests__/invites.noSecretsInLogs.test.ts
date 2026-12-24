/**
 * @purpose Proves a Seed invite's link and the invitee's names reach no log line and no stored error when its writes fail (#1600; docs/plans/PLAN_INVITE_NAMES_PREFILL.md §6): the invite row's insert on send and update on resend, the email's queue insert, the delivery record's write, and the development log of an email not sent. drizzle quotes every bound value in its error message, so each failure is induced for real (a trigger raising inside the statement) and every logger call is read whole, error causes included.
 * @subsystem accounts-auth
 */
import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import request from "supertest";
import { db, usersTable } from "@workspace/db";
import { asyncJobsTable, seedInvitesTable } from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";

import seedInvitesRouter from "../routes/seedInvites.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { logger } from "../lib/logger.js";
import { deliveryUpdate, wouldHaveSentLogFields, buildEmailVerificationEmail, buildSeedInviteEmail } from "../lib/email.js";
import { newToken } from "../lib/emailChoices.js";
import { SafeDbError } from "../lib/safeDbError.js";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

const PREFIX = "t_inv_nolog_";
const addr = () => `${PREFIX}${randomUUID()}@test.local`;
let admin: string;
let adminApp: ReturnType<typeof buildTestApp>;
const cleanups: Array<() => Promise<void>> = [];

/** Everything a logger call would print: messages, stacks, own properties and causes, as text. */
function dump(value: unknown, seen = new Set<unknown>()): string {
  if (value == null || typeof value !== "object") return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const parts: string[] = [];
  if (value instanceof Error) parts.push(value.message, value.stack ?? "");
  for (const key of Object.getOwnPropertyNames(value)) parts.push(key, dump((value as Record<string, unknown>)[key], seen));
  return parts.join(" ");
}

/** Every logger call made while `run` runs, as text. */
async function logsDuring(run: () => Promise<unknown>): Promise<string> {
  const methods = (["trace", "debug", "info", "warn", "error", "fatal"] as const).map((m) => mock.method(logger, m));
  try {
    await run();
  } finally {
    for (const m of methods) m.mock.restore();
  }
  return methods.flatMap((m) => m.mock.calls.map((c) => c.arguments.map((a) => dump(a)).join(" "))).join("\n");
}

/** A trigger that makes one statement on `table` fail for rows matching `when`; dropped after the suite. */
async function failWrites(table: string, timing: "INSERT" | "UPDATE", when: string): Promise<void> {
  const name = `test_nolog_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await db.execute(sql.raw(`
    CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'write refused for the test'; END $$;
    CREATE TRIGGER ${name} BEFORE ${timing} ON ${table} FOR EACH ROW WHEN (${when}) EXECUTE FUNCTION ${name}();`));
  cleanups.push(async () => {
    await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${name} ON ${table}; DROP FUNCTION IF EXISTS ${name}();`));
  });
}

/** Runs `producer` with a key that makes the send really queue its email (the test key suppresses the insert). */
async function withRealQueue<T>(producer: () => Promise<T>): Promise<T> {
  const prior = process.env["RESEND_API_KEY_DEV"];
  process.env["RESEND_API_KEY_DEV"] = "re_producer_check";
  try {
    return await producer();
  } finally {
    if (prior === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = prior;
  }
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("invites.noSecretsInLogs", () => {
before(async () => {
  admin = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: admin, email: `${admin}@test.local`, isAdmin: true, isActive: true });
  adminApp = buildTestApp({ kind: "authenticated", userId: admin }, seedInvitesRouter);
});

after(async () => {
  for (const c of cleanups) await c();
  await db.delete(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' LIKE ${`${PREFIX}%`}`);
  await db.delete(seedInvitesTable).where(like(seedInvitesTable.email, `${PREFIX}%`));
  await db.delete(seedInvitesTable).where(inArray(seedInvitesTable.sentBy, [admin]));
  await db.delete(usersTable).where(eq(usersTable.id, admin));
});

describe("a Seed invite's link and names stay out of logs and stored errors", () => {
  it("a failed insert of the invite row: the person's outcome is failed, and no log holds the names or address", async () => {
    await failWrites("seed_invites", "INSERT", "NEW.first_name = 'Zebedee'");
    const email = addr();
    let res!: request.Response;
    const logs = await logsDuring(async () => {
      res = await request(adminApp).post("/api/admin/invites").send({ people: [{ firstName: "Zebedee", lastName: "Quirkworth", email }] });
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.results[0].outcome, "failed");
    assert.match(logs, /SafeDbError/, "the failure is still reported");
    for (const secret of ["Zebedee", "Quirkworth", email]) assert.ok(!logs.includes(secret), `no log holds ${secret}`);
  });

  it("a failed update of the invite row on resend: refused, and no log holds the names", async () => {
    await failWrites("seed_invites", "UPDATE", "NEW.first_name = 'Ottoline'");
    const token = randomBytes(32).toString("hex");
    const now = Date.now();
    const email = addr();
    const [row] = await db.insert(seedInvitesTable).values({
      email, tokenHash: createHash("sha256").update(token).digest("hex"), status: "sent",
      sentAt: new Date(now), expiresAt: new Date(now + 86_400_000), sentBy: admin, blockToken: newToken(),
    }).returning({ id: seedInvitesTable.id });
    let res!: request.Response;
    const logs = await logsDuring(async () => {
      res = await request(adminApp).post(`/api/admin/invites/${row!.id}/resend`).send({ firstName: "Ottoline", lastName: "Fenwhistle" });
    });
    assert.equal(res.status, 500);
    assert.ok(!JSON.stringify(res.body).includes("Ottoline"), "the response holds no name");
    for (const secret of ["Ottoline", "Fenwhistle", email]) assert.ok(!logs.includes(secret), `no log holds ${secret}`);
  });

  it("a failed queue insert of the email: no log holds the link, the greeting or the names", async () => {
    const email = addr();
    await failWrites("async_jobs", "INSERT", `NEW.queue = 'email' AND NEW.payload->>'to' = '${email}'`);
    let res!: request.Response;
    const logs = await logsDuring(() => withRealQueue(async () => {
      res = await request(adminApp).post("/api/admin/invites").send({ people: [{ firstName: "Peregrine", lastName: "Ashdown", email }] });
    }));
    assert.equal(res.body.results[0].outcome, "failed");
    assert.equal((await db.select().from(seedInvitesTable).where(eq(seedInvitesTable.email, email))).length, 0, "the invite rolled back with its email");
    for (const secret of ["Peregrine", "Ashdown", "/invite#t=", email]) assert.ok(!logs.includes(secret), `no log holds ${secret}`);
  });

  it("the queued email greets by first name, and a failed write of its delivery record quotes neither the link nor the greeting", async () => {
    const email = addr();
    const res = await withRealQueue(() => request(adminApp).post("/api/admin/invites").send({ people: [{ firstName: "Wilhelmina", lastName: "Strand", email }] }));
    assert.equal(res.body.results[0].outcome, "sent", JSON.stringify(res.body));
    const [job] = await db.select().from(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' = ${email}`);
    const payload = job!.payload as { kind: string; text: string; html: string };
    assert.equal(payload.kind, "seed_invite");
    assert.match(payload.text, /^Hi Wilhelmina,/);
    assert.match(payload.html, /Hi Wilhelmina,/);

    await failWrites("async_jobs", "UPDATE", `OLD.id = ${job!.id}`);
    let caught: unknown;
    const logs = await logsDuring(async () => {
      try {
        await db.transaction((tx) => deliveryUpdate(tx, job!.id, { message: { to: email, subject: "s", text: payload.text, html: payload.html } } as never, true));
      } catch (err) {
        caught = err;
      }
    });
    assert.ok(caught instanceof SafeDbError, `the error is the safe one: ${String(caught)}`);
    assert.equal((caught as SafeDbError).code, "P0001", "the SQLSTATE survives for retry classification");
    const all = `${dump(caught)}\n${logs}`;
    for (const secret of ["Wilhelmina", "/invite#t=", email]) assert.ok(!all.includes(secret), `the error holds no ${secret}`);
  });

  it("the development log of an invite or a sign-in link not sent shows no body; other kinds keep theirs", () => {
    // A verification link signs its holder in (Issue #2104).
    const verify = wouldHaveSentLogFields({ to: "a@b.c", kind: "email_verification", ...buildEmailVerificationEmail("https://overhype.me/verify-email?token=abc") }, "f", null);
    assert.ok(!dump(verify).includes("token=abc"));
    const built = buildSeedInviteEmail("Bartholomew", "https://overhype.me/invite#t=abc", 30, null);
    const invite = wouldHaveSentLogFields({ to: "a@b.c", kind: "seed_invite", ...built }, "f", null);
    assert.ok(!dump(invite).includes("Bartholomew") && !dump(invite).includes("#t=abc"));
    assert.equal((wouldHaveSentLogFields({ to: "a@b.c", kind: "support_ack", subject: "s", text: "hello" }, "f", null) as { body: string }).body, "hello");
  });
});
});
