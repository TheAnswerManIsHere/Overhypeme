/**
 * @purpose Proves Admit (issue #1828; plan docs/plans/PLAN_SEED_ADMIT_EXISTING.md, *Testing Plan*): an admin lets in an account registered before the invite gate by recording a joined invite and a History row, and nothing else. The admitted account takes part in the session it already had; every refusal (invalid, no account, more than one, admin, already invited by any address, being deleted) writes nothing; two admissions at once make one; an address changed while an admission waits admits no one; a failed History write keeps no invite; no email is queued (against a Send as the positive control); the real Account and History reads name the admission; a live invite to the same address is left alone; only an admin may call it.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { db } from "@workspace/db";
import { adminActionsTable, asyncJobsTable, seedInvitesTable, usersTable } from "@workspace/db/schema";
import { and, eq, inArray, like, or, sql } from "drizzle-orm";

import { createApp } from "../app.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import seedInvitesRouter from "../routes/seedInvites.js";
import adminMemberSupportRouter from "../routes/adminMemberSupport.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptAccountDeletion } from "../lib/accountDeletion.js";
import { admitExistingAccount, openSeedInvite, sendSeedInvite } from "../lib/seedInvites.js";
import type { EmailJobPayload } from "../lib/email.js";
import { newToken } from "../lib/emailChoices.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

const RUN = randomUUID().slice(0, 8);
const PREFIX = `t-p18admit-${RUN}-`;
let n = 0;
let admin: string;
let adminSid: string;

async function account(values: Partial<typeof usersTable.$inferInsert> = {}): Promise<{ id: string; email: string; sid: string }> {
  const id = `${PREFIX}${n++}`;
  const email = values.email ?? `${id}@test.local`;
  await db.insert(usersTable).values({
    id, isActive: true, isAdmin: false,
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
    ...values, email,
  } as typeof usersTable.$inferInsert);
  await acceptCurrentLegal(id);
  const sid = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  return { id, email, sid };
}

const write = (sid: string) => request(createApp()).patch("/api/users/me").set("authorization", `Bearer ${sid}`).send({ pronouns: "they/them" });

function memberApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(adminMemberSupportRouter);
  return app;
}

const invitesOf = (userId: string) => db.select().from(seedInvitesTable).where(eq(seedInvitesTable.joinedUserId, userId));
const admissionsOf = (userId: string) => db.select().from(adminActionsTable)
  .where(and(eq(adminActionsTable.action, "member_admitted"), eq(adminActionsTable.subjectMemberId, userId)));

/** The email kinds queued to `to` by `producer`, run under a non-test key so a real send writes its job (emailSuspension.test.ts's approach). */
async function kindsQueuedBy(to: string, producer: () => Promise<unknown>): Promise<(string | null)[]> {
  const prior = process.env["RESEND_API_KEY_DEV"];
  process.env["RESEND_API_KEY_DEV"] = "re_producer_check";
  try {
    await producer();
  } finally {
    if (prior === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = prior;
  }
  const rows = await db.select().from(asyncJobsTable).where(sql`${asyncJobsTable.queue} = 'email' AND ${asyncJobsTable.payload}->>'to' = ${to}`);
  if (rows.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.id, rows.map((r) => r.id)));
  return rows.map((r) => (r.payload as EmailJobPayload).kind ?? null);
}

describe("Admit: an account registered before the invite gate (issue #1828)", () => {
  before(async () => {
    const a = await account({ isAdmin: true });
    admin = a.id;
    adminSid = a.sid;
  });

  after(async () => {
    const ids = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((r) => r.id);
    await db.delete(seedInvitesTable).where(or(like(seedInvitesTable.email, `${PREFIX}%`), ids.length ? inArray(seedInvitesTable.joinedUserId, ids) : sql`false`));
    if (ids.length) {
      await db.delete(adminActionsTable).where(or(inArray(adminActionsTable.subjectMemberId, ids), inArray(adminActionsTable.actorId, ids)));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    }
  });

  it("admits an uninvited account, which then takes part in the session it already had", async () => {
    const m = await account();
    assert.equal((await write(m.sid)).body.code, "INVITE_REQUIRED", "refused before");
    const r = await admitExistingAccount(admin, `  ${m.email.toUpperCase()} `);
    assert.equal(r.outcome, "admitted");
    assert.ok(r.inviteId);
    const after = await write(m.sid);
    assert.notEqual(after.body?.code, "INVITE_REQUIRED", JSON.stringify(after.body));
    const [row] = await invitesOf(m.id);
    assert.equal(row!.id, r.inviteId);
    assert.equal(row!.status, "joined");
    assert.equal(row!.email, m.email.toLowerCase());
    assert.equal(row!.sentBy, admin);
    assert.ok(row!.joinedAt);
    assert.equal(await openSeedInvite(randomBytes(32).toString("hex"), { record: false }), "unknown", "nothing about the row is reachable by a link");
    const history = await admissionsOf(m.id);
    assert.equal(history.length, 1);
    assert.equal(history[0]!.actorId, admin);
    assert.deepEqual(history[0]!.detail, { inviteId: r.inviteId });
  });

  it("every refusal writes no invite and no History row", async () => {
    const plain = await account();
    const adminAcct = await account({ isAdmin: true });
    const invitedElsewhere = await account();
    await joinBySeedInvite(invitedElsewhere.id); // its invite was to another address (email null)
    const leaving = await account();
    await acceptAccountDeletion(leaving.id, { requestedBy: "self", kick: false });
    const upper = await account({ email: `${PREFIX}Twin@test.local` });
    const lower = await account({ email: `${PREFIX}twin@test.local` });

    const cases: Array<[string, string, string]> = [
      ["not an address", "not-an-address", "invalid"],
      ["no account", `${PREFIX}nobody@test.local`, "no_account"],
      ["more than one account", `${PREFIX}twin@test.local`, "ambiguous"],
      ["an admin", adminAcct.email, "admin"],
      ["brought in by an invite to another address", invitedElsewhere.email, "already_in"],
      ["being deleted", leaving.email, "leaving"],
    ];
    for (const [what, address, outcome] of cases) {
      assert.equal((await admitExistingAccount(admin, address)).outcome, outcome, what);
    }
    for (const id of [plain.id, adminAcct.id, leaving.id, upper.id, lower.id]) {
      assert.deepEqual(await invitesOf(id), [], `no invite for ${id}`);
      assert.deepEqual(await admissionsOf(id), [], `no History for ${id}`);
    }
    assert.equal((await invitesOf(invitedElsewhere.id)).length, 1, "only the invite it joined with");
  });

  it("leaves the account's other requirements in place: an unverified account admitted is still asked to verify", async () => {
    const m = await account({ emailVerifiedAt: null });
    assert.equal((await admitExistingAccount(admin, m.email)).outcome, "admitted");
    const res = await write(m.sid);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.notEqual(res.body.code, "INVITE_REQUIRED");
  });

  it("two admissions of one account at once make one", async () => {
    const m = await account();
    // Hold the account's row until both are waiting for it, so they truly overlap.
    const both = await db.transaction(async (tx) => {
      await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, m.id)).for("update");
      const admissions = Promise.all([admitExistingAccount(admin, m.email), admitExistingAccount(admin, m.email)]);
      await waitForLockWaiters(2);
      return { admissions };
    });
    const outcomes = (await both.admissions).map((r) => r.outcome).sort();
    assert.deepEqual(outcomes, ["admitted", "already_in"]);
    assert.equal((await invitesOf(m.id)).length, 1);
    assert.equal((await admissionsOf(m.id)).length, 1);
  });

  it("an address changed while the admission waits admits no one", async () => {
    const m = await account();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let held!: () => void;
    const holding = new Promise<void>((r) => { held = r; });
    const changer = db.transaction(async (tx) => {
      await tx.update(usersTable).set({ email: `${PREFIX}moved-${RUN}@test.local` }).where(eq(usersTable.id, m.id));
      held();
      await gate;
    });
    await holding;
    const admitting = admitExistingAccount(admin, m.email);
    await new Promise((r) => setTimeout(r, 300));
    release();
    await changer;
    assert.equal((await admitting).outcome, "no_account");
    assert.deepEqual(await invitesOf(m.id), []);
  });

  it("a History row that cannot be written keeps no invite", async () => {
    const m = await account();
    const fn = `tadmit_fail_${RUN.replace(/-/g, "")}`;
    await db.execute(sql.raw(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action = 'member_admitted' AND NEW.subject_member_id = '${m.id}' THEN RAISE EXCEPTION 'forced'; END IF; RETURN NEW; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER ${fn} BEFORE INSERT ON admin_actions FOR EACH ROW EXECUTE FUNCTION ${fn}()`));
    try {
      await assert.rejects(admitExistingAccount(admin, m.email));
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER IF EXISTS ${fn} ON admin_actions`));
      await db.execute(sql.raw(`DROP FUNCTION IF EXISTS ${fn}()`));
    }
    assert.deepEqual(await invitesOf(m.id), []);
    assert.equal((await write(m.sid)).body.code, "INVITE_REQUIRED", "still uninvited");
  });

  it("sends no email, where a Send to a fresh address in the same way does", async () => {
    const fresh = `${PREFIX}fresh-${RUN}@test.local`;
    assert.deepEqual(await kindsQueuedBy(fresh, () => sendSeedInvite(admin, { firstName: "Sam", lastName: "Lee", email: fresh })), ["seed_invite"], "the observation sees a real send");
    const m = await account();
    assert.deepEqual(await kindsQueuedBy(m.email, () => admitExistingAccount(admin, m.email)), []);
    assert.equal((await invitesOf(m.id)).length, 1);
  });

  it("leaves a live invite to the same address untouched", async () => {
    const m = await account();
    const token = randomBytes(32).toString("hex");
    const now = Date.now();
    const [live] = await db.insert(seedInvitesTable).values({
      email: m.email, tokenHash: createHash("sha256").update(token).digest("hex"), status: "sent",
      sentAt: new Date(now), expiresAt: new Date(now + 86_400_000), sentBy: admin, blockToken: newToken(),
    }).returning({ id: seedInvitesTable.id });
    assert.equal((await admitExistingAccount(admin, m.email)).outcome, "admitted");
    const [still] = await db.select().from(seedInvitesTable).where(eq(seedInvitesTable.id, live!.id));
    assert.equal(still!.status, "sent");
    assert.equal(await openSeedInvite(token, { record: false }), "valid");
  });

  it("the real Account and History reads name it as an admission, with its invite and admin", async () => {
    const m = await account();
    const r = await admitExistingAccount(admin, m.email);
    const app = memberApp();
    const acct = await request(app).get(`/admin/users/${m.id}/account`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(acct.status, 200, JSON.stringify(acct.body));
    const invite = (acct.body.invite ?? acct.body.data?.invite) as Record<string, unknown>;
    assert.equal(invite["admitted"], true, JSON.stringify(acct.body));
    assert.equal(invite["id"], r.inviteId);
    assert.ok(typeof invite["sentByName"] === "string" && invite["sentByName"].length > 0, "names the admitting admin");
    const hist = await request(app).get(`/admin/users/${m.id}/lists/history`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(hist.status, 200, JSON.stringify(hist.body));
    const text = JSON.stringify(hist.body);
    assert.match(text, /member_admitted/);
    assert.match(text, new RegExp(`"inviteId":${r.inviteId}`));
    assert.match(text, new RegExp(admin));

    // An ordinary invited sign-up reads as not admitted.
    const signUp = await account();
    await joinBySeedInvite(signUp.id);
    const other = await request(app).get(`/admin/users/${signUp.id}/account`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(((other.body.invite ?? other.body.data?.invite) as Record<string, unknown>)["admitted"], false);
  });

  it("the route answers each outcome in words, and refuses a non-admin and the signed-out", async () => {
    const adminApp = buildTestApp({ kind: "authenticated", userId: admin }, seedInvitesRouter);
    const m = await account();
    const ok = await request(adminApp).post("/api/admin/invites/admit").send({ address: m.email });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(typeof ok.body.inviteId, "number");
    const again = await request(adminApp).post("/api/admin/invites/admit").send({ address: m.email });
    assert.equal(again.status, 409);
    assert.equal(again.body.outcome, "already_in");
    assert.match(again.body.error, /already has an invite recorded/);
    const none = await request(adminApp).post("/api/admin/invites/admit").send({ address: `${PREFIX}none@test.local` });
    assert.equal(none.status, 404);
    assert.equal(none.body.outcome, "no_account");
    assert.equal((await request(adminApp).post("/api/admin/invites/admit").send({ address: "" })).status, 400);

    const target = await account();
    const nonAdmin = await account();
    const userApp = buildTestApp({ kind: "authenticated", userId: nonAdmin.id }, seedInvitesRouter);
    assert.ok([401, 403].includes((await request(userApp).post("/api/admin/invites/admit").send({ address: target.email })).status));
    const anonApp = buildTestApp({ kind: "unauthenticated" }, seedInvitesRouter);
    assert.ok([401, 403].includes((await request(anonApp).post("/api/admin/invites/admit").send({ address: target.email })).status));
    assert.deepEqual(await invitesOf(target.id), []);
  });
});
