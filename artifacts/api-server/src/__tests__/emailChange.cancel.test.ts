/**
 * Cancelling a pending email change (Issue #2083; plan PLAN_CANCEL_EMAIL_CHANGE.md)
 * and replacing one with a new request (Issue #2089; plan PLAN_NEWEST_EMAIL_CHANGE_LINK.md),
 * and ending one by a password reset or an admin's change of address (Issue #2088) or a password
 * change in Profile (Issue #2121).
 *
 * @purpose Proves, through the real app stack and database, that after a cancellation no link created before it can change the address, whichever way it overlaps with a confirmation, a request, a member's resend or an admin's; that it touches no sign-up link and no other account, uses no request allowance and queues no mail; who may cancel; and that after a new request is saved, and only then, no earlier request's link can change the address, on the same overlaps; and that a password reset, a password change and an admin's change of the address each end a waiting change the same way.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";

import bcrypt from "bcryptjs";
import request, { type Response } from "supertest";
import { db } from "@workspace/db";
import { adminConfigTable, asyncJobsTable, emailVerificationTokensTable, passwordResetTokensTable, rateLimitCountersTable, sessionsTable, usersTable } from "@workspace/db/schema";
import { and, eq, like, sql } from "drizzle-orm";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { startEmailChange } from "../lib/emailChange.js";
import { READ_ONLY_CONFIG_KEY, __resetReadOnlyForTests, setReadOnly } from "../lib/readOnlyMode.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const PREFIX = "t-emcancel-";
const CANCEL = "/api/users/me/email-change/cancel";
const app = createApp();

interface Member { id: string; email: string; auth: string }

async function member(opts: { isAdmin?: boolean; suspended?: boolean } = {}): Promise<Member> {
  const id = `${PREFIX}${randomUUID()}`;
  const email = `${id}@test.local`;
  await db.insert(usersTable).values({
    id, email, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", isAdmin: opts.isAdmin ?? false,
  });
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  const sid = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t", signedInAt: Date.now() } as SessionData, id);
  if (opts.suspended) await db.update(usersTable).set({ suspendedAt: new Date() }).where(eq(usersTable.id, id));
  return { id, email, auth: `Bearer ${sid}` };
}

const address = () => `${PREFIX}new-${randomUUID()}@test.local`;

/** A link as the product stores one: to a new address, or a sign-up link when none is named. */
async function link(userId: string, pendingEmail: string | null): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  await db.insert(emailVerificationTokensTable).values({
    userId, pendingEmail, tokenHash: createHash("sha256").update(raw).digest("hex"), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });
  return raw;
}

async function markUsed(raw: string): Promise<void> {
  await db.update(emailVerificationTokensTable).set({ usedAt: new Date() }).where(eq(emailVerificationTokensTable.tokenHash, createHash("sha256").update(raw).digest("hex")));
}

/** A change to `to` waiting on the account, with its link. */
async function waiting(m: Member, to = address()): Promise<{ to: string; raw: string }> {
  await db.update(usersTable).set({ pendingEmail: to }).where(eq(usersTable.id, m.id));
  return { to, raw: await link(m.id, to) };
}

const cancel = (m: Member, accountId = m.id) => request(app).post(CANCEL).set("authorization", m.auth).send({ accountId });
const open = (raw: string) => request(app).get("/api/auth/verify-email").query({ token: raw });
const change = (m: Member, to: string) => request(app).patch("/api/users/me").set("authorization", m.auth).send({ email: to });
const resend = (m: Member) => request(app).post("/api/auth/resend-verification").set("authorization", m.auth);
const adminResend = (admin: Member, m: Member) => request(app).post(`/api/admin/users/${m.id}/send-verification`).set("authorization", admin.auth).send({});

async function account(m: Member) {
  const [row] = await db.select({ email: usersTable.email, pendingEmail: usersTable.pendingEmail }).from(usersTable).where(eq(usersTable.id, m.id));
  return row!;
}
const links = (m: Member) => db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, m.id));
async function mailTo(to: string): Promise<number> {
  return (await db.select({ id: asyncJobsTable.id }).from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' = ${to}`))).length;
}

function refusedAsDead(res: Response): void {
  assert.equal(res.status, 400);
  assert.match(res.body.error ?? res.body.memberMessage, /invalid or has expired/);
}

/**
 * Runs the two requests so both are waiting for the account's row lock, in
 * this order, before either gets it: the test holds the row, starts the first,
 * sees it waiting, starts the second, sees it waiting too, then lets go.
 * PostgreSQL grants a row to its waiters in turn, so nothing rests on timing.
 */
async function inOrder(m: Member, first: () => PromiseLike<Response>, second: () => PromiseLike<Response>): Promise<[Response, Response]> {
  let release!: () => void;
  let locked!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const holding = new Promise<void>((r) => { locked = r; });
  const held = db.transaction(async (tx) => {
    await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, m.id)).for("update");
    locked();
    await gate;
  });
  await holding;
  try {
    const a = Promise.resolve(first());
    await waitForLockWaiters(1);
    const b = Promise.resolve(second());
    await waitForLockWaiters(2);
    release();
    await held;
    return await Promise.all([a, b]);
  } finally {
    release();
  }
}

async function cleanup(): Promise<void> {
  await db.delete(adminConfigTable).where(eq(adminConfigTable.key, READ_ONLY_CONFIG_KEY));
  await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'to' LIKE ${`${PREFIX}%`}`));
  await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE ${`%${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

const priorKey = process.env["RESEND_API_KEY_DEV"];
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("emailChange.cancel", () => {
before(async () => {
  // A key that is not the suite's test key, so every send reaches the outbox and can be counted; nothing here delivers it.
  process.env["RESEND_API_KEY_DEV"] = "re_producer_check";
  await cleanup();
});
after(async () => {
  if (priorKey === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = priorKey;
  await cleanup();
  __resetReadOnlyForTests();
});

describe("POST /users/me/email-change/cancel", () => {
  it("ends every unused change link, whichever address it went to, and keeps the current address", async () => {
    const m = await member();
    const earlier = await link(m.id, address());
    const { to, raw } = await waiting(m);
    const resent = await link(m.id, to);
    const res = await cancel(m);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { cancelled: true, email: m.email });
    for (const l of [earlier, raw, resent]) refusedAsDead(await open(l));
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
  });

  it("leaves a sign-up link, a used link and another account's change alone", async () => {
    const m = await member();
    const signUp = await link(m.id, null);
    const used = await link(m.id, address());
    await markUsed(used);
    await waiting(m);
    const other = await member();
    const theirs = await waiting(other);
    await cancel(m);
    assert.equal((await links(m)).length, 2, "the sign-up link and the used one");
    assert.equal((await open(signUp)).status, 200);
    assert.equal((await open(theirs.raw)).status, 200);
    assert.equal((await account(other)).email, theirs.to);
  });

  it("a second cancel changes nothing and does not say it cancelled", async () => {
    const m = await member();
    await waiting(m);
    await cancel(m);
    const again = await cancel(m);
    assert.deepEqual([again.status, again.body], [200, { cancelled: false, email: m.email }]);
  });

  it("queues no mail, and neither uses nor restores the request allowance", async () => {
    const m = await member();
    const addresses = Array.from({ length: 6 }, address);
    for (const to of addresses.slice(0, 2)) assert.equal((await change(m, to)).status, 200);
    // The request sends its two messages side by side and does not wait for either, so both are waited for: the old address's, and the new one's.
    for (const deadline = Date.now() + 5_000; Date.now() < deadline && ((await mailTo(m.email)) < 2 || (await mailTo(addresses[1]!)) < 1);) await new Promise((r) => setTimeout(r, 25));
    assert.equal(await mailTo(m.email), 2);
    assert.equal(await mailTo(addresses[1]!), 1);
    assert.equal((await cancel(m)).body.cancelled, true);
    assert.equal(await mailTo(m.email), 2);
    assert.equal(await mailTo(addresses[1]!), 1);
    for (const to of addresses.slice(2, 5)) assert.equal((await change(m, to)).status, 200);
    assert.equal((await change(m, addresses[5]!)).status, 429);
  });

  it("refuses when the account named is not the one signed in, and both changes still work", async () => {
    const a = await member();
    const b = await member();
    const [ofA, ofB] = [await waiting(a), await waiting(b)];
    const res = await cancel(b, a.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "ACCOUNT_CHANGED");
    assert.equal((await account(a)).pendingEmail, ofA.to);
    assert.equal((await account(b)).pendingEmail, ofB.to);
    assert.equal((await open(ofA.raw)).status, 200);
    assert.equal((await open(ofB.raw)).status, 200);
  });

  it("refuses a request that names no account", async () => {
    const m = await member();
    const { to } = await waiting(m);
    const res = await request(app).post(CANCEL).set("authorization", m.auth).send({});
    assert.equal(res.status, 400);
    assert.equal((await account(m)).pendingEmail, to);
  });

  it("refuses a signed-out caller and a suspended account; a pause lets it through", async () => {
    const m = await member();
    await waiting(m);
    assert.equal((await request(app).post(CANCEL).send({ accountId: m.id })).status, 401);
    const suspended = await member({ suspended: true });
    const { to } = await waiting(suspended);
    const res = await cancel(suspended);
    assert.ok(res.status === 401 || res.status === 403, `a suspended account answered ${res.status}`);
    assert.equal((await account(suspended)).pendingEmail, to);
    await setReadOnly(true, null);
    try {
      assert.equal((await cancel(m)).body.cancelled, true);
    } finally {
      await setReadOnly(false, null);
    }
  });
});

describe("a cancellation overlapping another step", () => {
  it("cancel, then a confirmation already in flight: the link changes nothing", async () => {
    const m = await member();
    const { raw } = await waiting(m);
    const [cancelled, confirmed] = await inOrder(m, () => cancel(m), () => open(raw));
    assert.equal(cancelled.body.cancelled, true);
    refusedAsDead(confirmed);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
  });

  it("a confirmation, then cancel: the new address stands and cancel does not claim otherwise", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    const [confirmed, cancelled] = await inOrder(m, () => open(raw), () => cancel(m));
    assert.equal(confirmed.status, 200);
    assert.deepEqual(cancelled.body, { cancelled: false, email: to });
    assert.deepEqual(await account(m), { email: to, pendingEmail: null });
  });

  it("the same link opened twice at once changes the address once", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    const [first, second] = await inOrder(m, () => open(raw), () => open(raw));
    assert.equal(first.body.success, true);
    assert.equal(second.body.status, "already_verified");
    assert.equal((await account(m)).email, to);
  });

  it("a request, then cancel: the change and its link both go", async () => {
    const m = await member();
    const [requested, cancelled] = await inOrder(m, () => change(m, address()), () => cancel(m));
    assert.equal(requested.status, 200);
    assert.equal(cancelled.body.cancelled, true);
    assert.equal((await links(m)).length, 0);
    assert.equal((await account(m)).pendingEmail, null);
  });

  it("cancel, then a request: the new change stands whole", async () => {
    const m = await member();
    await waiting(m);
    const to = address();
    await inOrder(m, () => cancel(m), () => change(m, to));
    assert.equal((await account(m)).pendingEmail, to);
    assert.deepEqual((await links(m)).map((l) => l.pendingEmail), [to]);
  });

  it("a confirmation, then a request: the notice goes to the address the account has by then", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    await inOrder(m, () => open(raw), () => change(m, address()));
    for (const deadline = Date.now() + 5_000; Date.now() < deadline && (await mailTo(to)) < 1;) await new Promise((r) => setTimeout(r, 25));
    assert.equal(await mailTo(to), 1);
    assert.equal(await mailTo(m.email), 0);
  });

  it("cancel, then a resend already in flight: no link, no mail, and no claim of either", async () => {
    const m = await member();
    const { to } = await waiting(m);
    const [, resent] = await inOrder(m, () => cancel(m), () => resend(m));
    assert.equal(resent.status, 409);
    assert.equal((await links(m)).length, 0);
    assert.equal(await mailTo(to), 0);
  });

  it("a resend, then cancel: the resent link goes too", async () => {
    const m = await member();
    const { to } = await waiting(m);
    const [resent, cancelled] = await inOrder(m, () => resend(m), () => cancel(m));
    assert.equal(resent.status, 200);
    assert.equal(await mailTo(to), 1);
    assert.equal(cancelled.body.cancelled, true);
    assert.equal((await links(m)).length, 0);
  });

  it("an admin's resend, on either side of a cancel, leaves no working link", async () => {
    const admin = await member({ isAdmin: true });
    const a = await member();
    await waiting(a);
    const [sent] = await inOrder(a, () => adminResend(admin, a), () => cancel(a));
    assert.equal(sent.status, 200);
    assert.equal((await links(a)).length, 0);
    const b = await member();
    await waiting(b);
    const [, refused] = await inOrder(b, () => cancel(b), () => adminResend(admin, b));
    assert.notEqual(refused.status, 200);
    assert.equal((await links(b)).length, 0);
  });
});

describe("a new email-change request", () => {
  const destinations = async (m: Member) => (await links(m)).map((l) => l.pendingEmail);

  it("ends every unused link from earlier requests, and leaves sign-up, used and other accounts' links alone", async () => {
    const m = await member();
    const signUp = await link(m.id, null);
    const used = await link(m.id, address());
    await markUsed(used);
    const older = await link(m.id, address());
    const { to: first, raw } = await waiting(m);
    const resent = await link(m.id, first);
    const other = await member();
    const theirs = await waiting(other);
    const to = address();
    assert.equal((await change(m, to)).status, 200);
    for (const l of [older, raw, resent]) refusedAsDead(await open(l));
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: to });
    assert.equal((await links(m)).length, 3, "the sign-up link, the used one and the new one");
    assert.equal((await open(signUp)).status, 200);
    assert.equal((await open(theirs.raw)).status, 200);
    assert.equal((await account(other)).email, theirs.to);
  });

  it("for the same address ends the earlier link too", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    assert.equal((await change(m, to)).status, 200);
    refusedAsDead(await open(raw));
    assert.deepEqual(await destinations(m), [to]);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: to });
  });

  it("ends nothing when it is refused", async () => {
    const taken = await member();
    const m = await member();
    const { to, raw } = await waiting(m);
    assert.equal((await change(m, taken.email)).status, 409);
    const malformed = await request(app).patch("/api/users/me").set("authorization", m.auth).send({ email: "not an address" });
    assert.equal(malformed.status, 400);
    const sid = await createSession({ user: { id: m.id } as unknown as SessionData["user"], access_token: "t", signedInAt: Date.now() - 60 * 60 * 1000 } as SessionData, m.id);
    assert.equal((await change({ ...m, auth: `Bearer ${sid}` }, address())).status, 401);
    assert.equal((await account(m)).pendingEmail, to);
    assert.equal((await open(raw)).status, 200);
    assert.equal((await account(m)).email, to);
  });

  it("ends nothing when it cannot be saved", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    // The new link is refused by the database, after the earlier links were ended in the same transaction.
    const unsaveable = { tokenHash: randomBytes(32).toString("hex"), expiresAt: null as unknown as Date, newEmail: address() };
    await assert.rejects(startEmailChange(m.id, m.auth.replace("Bearer ", ""), unsaveable, {}));
    assert.equal((await account(m)).pendingEmail, to);
    assert.equal((await open(raw)).status, 200);
  });

  it("then an earlier link's confirmation already in flight: the link changes nothing", async () => {
    const m = await member();
    const { raw } = await waiting(m);
    const to = address();
    const [requested, confirmed] = await inOrder(m, () => change(m, to), () => open(raw));
    assert.equal(requested.status, 200);
    refusedAsDead(confirmed);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: to });
  });

  it("after an earlier link's confirmation: that address stands and the new change waits", async () => {
    const m = await member();
    const { to: first, raw } = await waiting(m);
    const to = address();
    const [confirmed, requested] = await inOrder(m, () => open(raw), () => change(m, to));
    assert.equal(confirmed.status, 200);
    assert.equal(requested.status, 200);
    assert.deepEqual(await account(m), { email: first, pendingEmail: to });
  });

  it("and another at once: only the later one's link is left", async () => {
    const m = await member();
    const [a, b] = [address(), address()];
    await inOrder(m, () => change(m, a), () => change(m, b));
    assert.equal((await account(m)).pendingEmail, b);
    assert.deepEqual(await destinations(m), [b]);
  });

  it("after a resend in flight, the member's or an admin's: the resent link goes too", async () => {
    const admin = await member({ isAdmin: true });
    for (const send of [resend, (m: Member) => adminResend(admin, m)]) {
      const m = await member();
      await waiting(m);
      const to = address();
      const [sent] = await inOrder(m, () => send(m), () => change(m, to));
      assert.equal(sent.status, 200);
      assert.deepEqual(await destinations(m), [to]);
    }
  });

  it("then a resend already in flight: both links are for the new address", async () => {
    const m = await member();
    await waiting(m);
    const to = address();
    const [, resent] = await inOrder(m, () => change(m, to), () => resend(m));
    assert.equal(resent.status, 200);
    assert.deepEqual(await destinations(m), [to, to]);
  });
});

/** A reset link for the account, as the product stores the emailed one. */
async function resetLink(m: Member, opts: { used?: boolean } = {}): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  await db.insert(passwordResetTokensTable).values({
    userId: m.id, tokenHash: createHash("sha256").update(raw).digest("hex"), expiresAt: new Date(Date.now() + 60 * 60 * 1000), usedAt: opts.used ? new Date() : null,
  });
  return raw;
}
const reset = (token: string) => request(app).post("/api/auth/reset-password").send({ token, newPassword: "the-owners-new-password" });
const adminEdit = (admin: Member, m: Member, fields: Record<string, unknown>) => request(app).patch(`/api/admin/users/${m.id}`).set("authorization", admin.auth).send(fields);
const sessions = (m: Member) => db.select({ sid: sessionsTable.sid }).from(sessionsTable).where(eq(sessionsTable.userId, m.id));

describe("a password reset", () => {
  it("ends a waiting email change: its links, resent ones included, change nothing and sign nobody in", async () => {
    const m = await member();
    const signUp = await link(m.id, null);
    const { to, raw } = await waiting(m);
    const resent = await link(m.id, to);
    const other = await member();
    const theirs = await waiting(other);
    assert.equal((await reset(await resetLink(m))).status, 200);
    for (const l of [raw, resent]) refusedAsDead(await open(l));
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
    assert.equal((await sessions(m)).length, 0);
    assert.equal((await open(signUp)).status, 200);
    assert.equal((await account(other)).pendingEmail, theirs.to);
  });

  it("that is refused ends nothing", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    assert.equal((await reset(await resetLink(m, { used: true }))).status, 400);
    assert.equal((await account(m)).pendingEmail, to);
    assert.equal((await open(raw)).status, 200);
  });

  it("beats a confirmation already in flight behind it", async () => {
    const m = await member();
    const { raw } = await waiting(m);
    const token = await resetLink(m);
    const [done, confirmed] = await inOrder(m, () => reset(token), () => open(raw));
    assert.equal(done.status, 200);
    refusedAsDead(confirmed);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
    assert.equal((await sessions(m)).length, 0);
  });

  it("behind a confirmation completes without a deadlock", async () => {
    const m = await member();
    const { to, raw } = await waiting(m);
    const token = await resetLink(m);
    const [confirmed, done] = await inOrder(m, () => open(raw), () => reset(token));
    assert.equal(confirmed.status, 200);
    assert.equal(done.status, 200);
    assert.deepEqual(await account(m), { email: to, pendingEmail: null });
  });

  it("refuses a change request that was let in before it and saves after it", async () => {
    const m = await member();
    const token = await resetLink(m);
    const to = address();
    const [done, requested] = await inOrder(m, () => reset(token), () => change(m, to));
    assert.equal(done.status, 200);
    assert.equal(requested.status, 401);
    assert.equal((await links(m)).length, 0);
    assert.equal(await mailTo(to), 0);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
  });

  it("ends a change requested just before it", async () => {
    const m = await member();
    const token = await resetLink(m);
    const [requested, done] = await inOrder(m, () => change(m, address()), () => reset(token));
    assert.equal(requested.status, 200);
    assert.equal(done.status, 200);
    assert.equal((await links(m)).length, 0);
    assert.equal((await account(m)).pendingEmail, null);
  });
});

describe("an admin's edit of a member", () => {
  it("that changes or clears the address ends a waiting email change", async () => {
    const admin = await member({ isAdmin: true });
    for (const email of [address(), null]) {
      const m = await member();
      const { to, raw } = await waiting(m);
      const resent = await link(m.id, to);
      assert.equal((await adminEdit(admin, m, { email })).status, 200);
      for (const l of [raw, resent]) refusedAsDead(await open(l));
      assert.deepEqual(await account(m), { email, pendingEmail: null });
    }
  });

  it("that leaves the address as it was leaves a waiting change alone", async () => {
    const admin = await member({ isAdmin: true });
    for (const same of [false, true]) {
      const m = await member();
      const { to, raw } = await waiting(m);
      assert.equal((await adminEdit(admin, m, same ? { email: m.email, displayName: "Same Address" } : { displayName: "No Address" })).status, 200);
      assert.equal((await account(m)).pendingEmail, to);
      assert.equal((await open(raw)).status, 200);
      assert.equal((await account(m)).email, to);
    }
  });

  it("beats a confirmation already in flight behind it", async () => {
    const admin = await member({ isAdmin: true });
    const m = await member();
    const { raw } = await waiting(m);
    const corrected = address();
    const [edited, confirmed] = await inOrder(m, () => adminEdit(admin, m, { email: corrected }), () => open(raw));
    assert.equal(edited.status, 200);
    refusedAsDead(confirmed);
    assert.deepEqual(await account(m), { email: corrected, pendingEmail: null });
  });
});

describe("a password change in Profile", () => {
  const OLD = "the-old-password";
  const setPassword = (m: Member, body: Record<string, string>) => request(app).post("/api/auth/set-password").set("authorization", m.auth).send(body);
  const changePassword = (m: Member, currentPassword = OLD) => setPassword(m, { currentPassword, newPassword: "the-owners-new-password" });
  const passwordIs = async (m: Member, password: string) => {
    const [row] = await db.select({ hash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, m.id));
    return !!row?.hash && bcrypt.compare(password, row.hash);
  };
  async function withPassword(): Promise<Member> {
    const m = await member();
    await db.update(usersTable).set({ passwordHash: await bcrypt.hash(OLD, 4) }).where(eq(usersTable.id, m.id));
    return m;
  }

  it("ends a waiting email change, and keeps the member signed in", async () => {
    const m = await withPassword();
    const { to, raw } = await waiting(m);
    const resent = await link(m.id, to);
    assert.equal((await changePassword(m)).status, 200);
    for (const l of [raw, resent]) refusedAsDead(await open(l));
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
    assert.equal((await sessions(m)).length, 1);
  });

  it("does the same when it sets an account's first password", async () => {
    const m = await member();
    const { raw } = await waiting(m);
    assert.equal((await setPassword(m, { newPassword: "a-first-password" })).status, 200);
    refusedAsDead(await open(raw));
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });
  });

  it("that is refused ends nothing", async () => {
    const m = await withPassword();
    const { to, raw } = await waiting(m);
    assert.equal((await changePassword(m, "not-the-password")).status, 401);
    assert.equal((await account(m)).pendingEmail, to);
    assert.equal((await open(raw)).status, 200);
  });

  it("beats a confirmation already in flight behind it, and completes behind one", async () => {
    const m = await withPassword();
    const { raw } = await waiting(m);
    const [changed, confirmed] = await inOrder(m, () => changePassword(m), () => open(raw));
    assert.equal(changed.status, 200);
    refusedAsDead(confirmed);
    assert.deepEqual(await account(m), { email: m.email, pendingEmail: null });

    const n = await withPassword();
    const theirs = await waiting(n);
    const [first, second] = await inOrder(n, () => open(theirs.raw), () => changePassword(n));
    assert.deepEqual([first.status, second.status], [200, 200]);
    assert.deepEqual(await account(n), { email: theirs.to, pendingEmail: null });
  });

  it("let in before a reset and saved after it is refused: the reset's password stands", async () => {
    for (const first of [false, true]) {
      const m = first ? await member() : await withPassword();
      const token = await resetLink(m);
      const [done, changed] = await inOrder(m, () => reset(token), () =>
        setPassword(m, { ...(first ? {} : { currentPassword: OLD }), newPassword: "the-thiefs-password" }));
      assert.equal(done.status, 200);
      assert.equal(changed.status, 401);
      assert.equal(await passwordIs(m, "the-owners-new-password"), true);
    }
  });
});
});
