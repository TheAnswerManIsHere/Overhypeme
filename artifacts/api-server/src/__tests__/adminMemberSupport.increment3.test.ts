/**
 * @purpose Admin → Users as a support desk, increment 3 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md): the Sign-in tab's tools — a reset or verification email queued to the account's address and recorded as queued, refused while suspended or already verified; sign out everywhere; clearing only the address's sign-in counter, which the Overview's flag reads through the same key — each recording one History row in its own transaction and nothing when it changes nothing; an email choice switched off, never on, with the admin source and a record; contact requests by the account and from its address signed out; the History merge, one entry per operator operation, newest first, paged so each appears once; the password sign-in's time, kept without touching updated_at; and the address-block flag.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";
import { and, desc, eq, inArray, like, or } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  adminActionsTable,
  creditLedgerTable,
  emailListChoiceHistoryTable,
  emailListChoicesTable,
  emailSuppressionsTable,
  emailVerificationTokensTable,
  handleHistoryTable,
  membershipHistoryTable,
  passwordResetTokensTable,
  rateLimitCountersTable,
  sessionsTable,
  supportRequestsTable,
  userSignInIdentitiesTable,
  usersTable,
} from "@workspace/db/schema";

import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminRouter from "../routes/admin.js";
import adminMemberSupportRouter from "../routes/adminMemberSupport.js";
import localAuthRouter from "../routes/localAuth.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { checkSharedRateLimit, normalizeRateLimitKey } from "../lib/sharedRateLimiter.js";
import { LOGIN_EMAIL_MAX, LOGIN_EMAIL_WINDOW_MS, signInAddressScope } from "../lib/signInThrottle.js";

const RUN = randomUUID().slice(0, 8);
const PREFIX = `tam3-${RUN}-`;
let n = 0;

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(adminRouter);
  app.use(adminMemberSupportRouter);
  app.use(localAuthRouter);
  return app;
}

async function member(values: Partial<typeof usersTable.$inferInsert> = {}): Promise<string> {
  const id = `${PREFIX}${n++}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
    emailVerifiedAt: new Date(),
    onboardingCompletedAt: new Date(),
    dateOfBirth: "1990-01-01",
    ...values,
  } as typeof usersTable.$inferInsert);
  return id;
}

async function sidFor(id: string, method?: "password" | "google"): Promise<string> {
  return createSession({ user: { id } as unknown as SessionData["user"], access_token: "t", ...(method ? { signInMethod: method } : {}) }, id);
}

const actionsAbout = (memberId: string) =>
  db.select().from(adminActionsTable).where(eq(adminActionsTable.subjectMemberId, memberId)).orderBy(desc(adminActionsTable.id));

let app: Express;
let admin: string;
let adminSid: string;
const asAdmin = (req: request.Test) => req.set("authorization", `Bearer ${adminSid}`);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("adminMemberSupport.increment3", () => {
before(async () => {
  app = makeApp();
  admin = await member({ isAdmin: true, displayName: `Admin ${RUN}` });
  adminSid = await sidFor(admin);
});

after(async () => {
  const ids = (await db.select({ id: usersTable.id, email: usersTable.email }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`)));
  const userIds = ids.map((r) => r.id);
  for (const id of userIds) {
    await db.delete(adminActionsTable).where(or(eq(adminActionsTable.subjectMemberId, id), eq(adminActionsTable.actorId, id)));
  }
  await db.delete(membershipHistoryTable).where(or(like(membershipHistoryTable.userId, `${PREFIX}%`), like(membershipHistoryTable.performedByAdminId, `${PREFIX}%`)));
  // credit_ledger is append-only; its rows go with their member by the cascade.
  await db.delete(handleHistoryTable).where(like(handleHistoryTable.userId, `${PREFIX}%`));
  await db.delete(supportRequestsTable).where(like(supportRequestsTable.email, `${PREFIX}%`));
  await db.delete(emailSuppressionsTable).where(like(emailSuppressionsTable.addressNormalized, `${PREFIX}%`));
  await db.delete(rateLimitCountersTable).where(like(rateLimitCountersTable.keyRaw, `%${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
});

describe("sign-in tools", () => {
  it("a reset email is queued with its link saved, recorded as queued, and refused while suspended", async () => {
    const id = await member();
    const res = await asAdmin(request(app).post(`/admin/users/${id}/send-password-reset`).send({}));
    assert.equal(res.status, 200, res.text);
    assert.match(res.body.message, /queued to/);
    assert.equal(res.body.user.id, id);
    assert.equal((await db.select().from(passwordResetTokensTable).where(eq(passwordResetTokensTable.userId, id))).length, 1);
    const [row] = await actionsAbout(id);
    assert.equal(row?.action, "member_password_reset_sent");
    assert.equal(row?.actorId, admin);
    assert.deepEqual(row?.detail, { to: `${id}@test.local`, queued: true });

    const suspended = await member({ suspendedAt: new Date(), suspendedReason: "test" });
    const refused = await asAdmin(request(app).post(`/admin/users/${suspended}/send-password-reset`).send({}));
    assert.equal(refused.status, 409);
    assert.equal((await db.select().from(passwordResetTokensTable).where(eq(passwordResetTokensTable.userId, suspended))).length, 0, "no link is saved");
    assert.equal((await actionsAbout(suspended)).length, 0, "a refusal records nothing");
  });

  it("a verification email goes to a pending new address when there is one, and is refused for a verified address with none", async () => {
    const pending = await member({ pendingEmail: `${PREFIX}new@test.local` });
    const res = await asAdmin(request(app).post(`/admin/users/${pending}/send-verification`).send({}));
    assert.equal(res.status, 200, res.text);
    const [token] = await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, pending));
    assert.equal(token?.pendingEmail, `${PREFIX}new@test.local`);
    const [row] = await actionsAbout(pending);
    assert.deepEqual(row?.detail, { to: `${PREFIX}new@test.local`, pendingChange: true, queued: true });

    const verified = await member();
    const refused = await asAdmin(request(app).post(`/admin/users/${verified}/send-verification`).send({}));
    assert.equal(refused.status, 409);
    assert.equal((await actionsAbout(verified)).length, 0);
  });

  it("the Sign-in read lists live sign-ins by when, how and until when, never a credential", async () => {
    const id = await member();
    await sidFor(id, "password");
    const res = await asAdmin(request(app).get(`/admin/users/${id}/sign-in`));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.sessions.total, 1);
    const s = res.body.sessions.rows[0];
    assert.deepEqual(Object.keys(s).sort(), ["expiresAt", "method", "signedInAt"]);
    assert.equal(s.method, "password");
    assert.ok(!Number.isNaN(Date.parse(s.signedInAt)));
  });

  it("sign out everywhere ends every sign-in and records how many; with none it records nothing; never the admin's own", async () => {
    const id = await member();
    await sidFor(id);
    await sidFor(id);
    const res = await asAdmin(request(app).post(`/admin/users/${id}/sign-out-everywhere`).send({}));
    assert.equal(res.status, 200, res.text);
    assert.equal((await db.select().from(sessionsTable).where(eq(sessionsTable.userId, id))).length, 0);
    const [row] = await actionsAbout(id);
    assert.equal(row?.action, "member_signed_out_everywhere");
    assert.deepEqual(row?.detail, { sessionsEnded: 2 });

    const again = await asAdmin(request(app).post(`/admin/users/${id}/sign-out-everywhere`).send({}));
    assert.equal(again.status, 200);
    assert.equal((await actionsAbout(id)).length, 1, "nothing ended, nothing recorded");

    const self = await asAdmin(request(app).post(`/admin/users/${admin}/sign-out-everywhere`).send({}));
    assert.equal(self.status, 409);
  });

  it("clearing the throttle removes only the address's sign-in counter, and the Overview flag follows it", async () => {
    const id = await member();
    const address = `${id}@test.local`;
    for (let i = 0; i < LOGIN_EMAIL_MAX; i++) await checkSharedRateLimit(signInAddressScope(address), { limit: LOGIN_EMAIL_MAX, windowMs: LOGIN_EMAIL_WINDOW_MS });
    // A per-network-address counter carrying the same address in its key: never touched.
    const other = { endpoint: "auth.local-login", ip: `${PREFIX}ip`, recipientEmail: address };
    await checkSharedRateLimit(other, { limit: 10, windowMs: 60_000 });

    const before = await asAdmin(request(app).get(`/admin/users/${id}`));
    assert.equal(before.body.user.signInThrottled, true, "the SQL key matches the counter the sign-in route writes");
    const read = await asAdmin(request(app).get(`/admin/users/${id}/sign-in`));
    assert.deepEqual({ attempts: read.body.throttle.attempts, throttled: read.body.throttle.throttled }, { attempts: LOGIN_EMAIL_MAX, throttled: true });

    const res = await asAdmin(request(app).post(`/admin/users/${id}/clear-sign-in-throttle`).send({}));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.user.signInThrottled, false);
    const [row] = await actionsAbout(id);
    assert.equal(row?.action, "member_sign_in_throttle_cleared");
    assert.deepEqual(row?.detail, { attempts: LOGIN_EMAIL_MAX });
    const left = await db.select().from(rateLimitCountersTable).where(eq(rateLimitCountersTable.keyRaw, normalizeRateLimitKey(other)));
    assert.equal(left.length, 1, "the other counter stays");

    const again = await asAdmin(request(app).post(`/admin/users/${id}/clear-sign-in-throttle`).send({}));
    assert.equal(again.status, 200);
    assert.equal((await actionsAbout(id)).length, 1, "nothing to clear, nothing recorded");
  });

  it("a password sign-in keeps its time on the account and leaves updated_at alone", async () => {
    const id = await member({ passwordHash: await bcrypt.hash("correct horse 1", 4), updatedAt: new Date("2026-01-01T00:00:00Z") });
    const res = await request(app).post("/auth/local-login").send({ email: `${id}@test.local`, password: "correct horse 1" });
    assert.equal(res.status, 200, res.text);
    const [row] = await db.select({ at: usersTable.lastPasswordSignInAt, updatedAt: usersTable.updatedAt }).from(usersTable).where(eq(usersTable.id, id));
    assert.ok(row?.at && Date.now() - row.at.getTime() < 60_000);
    assert.equal(row?.updatedAt.toISOString(), "2026-01-01T00:00:00.000Z");

    // Overlapping correct sign-ins for one account all succeed (PR #1660 round 1): the
    // timestamp's write lock is taken before the session's share lock, so none deadlocks.
    const results = await Promise.all(Array.from({ length: 6 }, () =>
      request(app).post("/auth/local-login").send({ email: `${id}@test.local`, password: "correct horse 1" })));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200, 200], results.map((r) => r.text).join(" | "));

    const wrong = await member({ passwordHash: await bcrypt.hash("correct horse 1", 4) });
    await request(app).post("/auth/local-login").send({ email: `${wrong}@test.local`, password: "wrong" });
    const [none] = await db.select({ at: usersTable.lastPasswordSignInAt }).from(usersTable).where(eq(usersTable.id, wrong));
    assert.equal(none?.at, null, "a failed sign-in records no time");
  });
});

describe("email and support", () => {
  it("a choice is switched off with the admin source and one record; an off one records nothing; there is no way to switch one on", async () => {
    const id = await member();
    await db.insert(emailListChoicesTable).values({ userId: id, topic: "fact_of_the_day", subscribed: true, source: "signup" });
    const res = await asAdmin(request(app).post(`/admin/users/${id}/email-choices/fact_of_the_day/off`).send({}));
    assert.equal(res.status, 200, res.text);
    const [choice] = await db.select().from(emailListChoicesTable).where(and(eq(emailListChoicesTable.userId, id), eq(emailListChoicesTable.topic, "fact_of_the_day")));
    assert.deepEqual({ subscribed: choice?.subscribed, source: choice?.source }, { subscribed: false, source: "admin" });
    // Reading the choices first copies any sign-up answer not yet copied (as the member's own screen does); the admin's change is one row.
    const history = await db.select().from(emailListChoiceHistoryTable).where(and(eq(emailListChoiceHistoryTable.userId, id), eq(emailListChoiceHistoryTable.source, "admin")));
    assert.deepEqual(history.map((h) => [h.topic, h.subscribed, h.source]), [["fact_of_the_day", false, "admin"]]);
    const [row] = await actionsAbout(id);
    assert.equal(row?.action, "member_email_choice_off");
    assert.equal(row?.actorId, admin);

    const again = await asAdmin(request(app).post(`/admin/users/${id}/email-choices/fact_of_the_day/off`).send({}));
    assert.equal(again.body.message, "Already off.");
    assert.equal((await actionsAbout(id)).length, 1);
    assert.equal((await asAdmin(request(app).post(`/admin/users/${id}/email-choices/fact_of_the_day/on`).send({}))).status, 404);
    assert.equal((await asAdmin(request(app).post(`/admin/users/${id}/email-choices/nope/off`).send({}))).status, 400);
  });

  it("contact requests come by the account and from its address signed out, and the address block is shown and flagged", async () => {
    const id = await member();
    const address = `${id}@test.local`;
    await db.insert(supportRequestsTable).values([
      { email: address, category: "billing", message: "signed in", userId: id, inboxDelivery: "queued" },
      { email: address.toUpperCase(), category: "account", message: "signed out", userId: null, inboxDelivery: "queued" },
      { email: `${PREFIX}someone-else@test.local`, category: "other", message: "not theirs", userId: null, inboxDelivery: "queued" },
    ]);
    await db.insert(emailSuppressionsTable).values({ addressNormalized: address, reason: "hard_bounce" });
    const res = await asAdmin(request(app).get(`/admin/users/${id}/email`));
    assert.equal(res.status, 200, res.text);
    const msgs = res.body.contactRequests.rows.map((r: { message: string; sameAddress: boolean }) => [r.message, r.sameAddress]).sort();
    assert.deepEqual(msgs, [["signed in", false], ["signed out", true]]);
    assert.deepEqual(res.body.blocks.map((b: { reason: string }) => b.reason), ["hard_bounce"]);
    assert.equal((await asAdmin(request(app).get(`/admin/users/${id}`))).body.user.addressBlocked, true);
  });
});

describe("History", () => {
  it("merges the audit trail and the domain histories, one entry per operation, newest first, each page once", async () => {
    const id = await member();
    const at = (min: number) => new Date(Date.UTC(2026, 11, 5, 10, min));
    await db.insert(membershipHistoryTable).values({ userId: id, event: "admin_grant", performedByAdminId: admin, createdAt: at(1) });
    await db.insert(membershipHistoryTable).values({ userId: id, event: "invoice_paid", createdAt: at(2) }); // no admin: not History
    const [grant] = await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 10, ref: `${PREFIX}r1`, note: "goodwill", actorId: admin, actorLabel: "Admin", createdAt: at(3) }).returning({ id: creditLedgerTable.id });
    const [freeLot] = await db.insert(creditLedgerTable).values({ userId: id, kind: "free_grant", credits: 5, ref: `${PREFIX}free`, createdAt: at(0) }).returning({ id: creditLedgerTable.id });
    // One debit across two lots: two rows, one operation.
    await db.insert(creditLedgerTable).values([
      { userId: id, kind: "admin_debit", credits: -3, ref: `${PREFIX}r2`, lotId: grant!.id, note: "mistake", actorId: admin, actorLabel: "Admin", createdAt: at(4) },
      { userId: id, kind: "admin_debit", credits: -2, ref: `${PREFIX}r2`, lotId: freeLot!.id, note: "mistake", actorId: admin, actorLabel: "Admin", createdAt: at(4) },
    ]);
    await db.insert(handleHistoryTable).values({ handle: `old${RUN}`.slice(0, 20), userId: id, kind: "admin", actorId: admin, releasedAt: at(5), heldUntil: at(50) });
    await db.insert(handleHistoryTable).values({ handle: `mine${RUN}`.slice(0, 20), userId: id, kind: "changed", releasedAt: at(6), heldUntil: at(50) }); // their own: not History
    for (let i = 0; i < 26; i++) await db.insert(adminActionsTable).values({ subjectMemberId: id, actorId: admin, action: "member_edit", detail: { changes: { firstName: { from: `${i}`, to: `${i + 1}` } } }, createdAt: at(10 + i) });

    const first = await asAdmin(request(app).get(`/admin/users/${id}/lists/history`));
    assert.equal(first.status, 200, first.text);
    assert.equal(first.body.total, 30, "26 edits, a grant, two credit adjustments, a handle replaced");
    const second = await asAdmin(request(app).get(`/admin/users/${id}/lists/history?offset=25`));
    const all = [...first.body.rows, ...second.body.rows] as Array<{ id: string; source: string; action: string; actorName: string; createdAt: string; detail: Record<string, unknown> }>;
    assert.equal(all.length, 30);
    assert.equal(new Set(all.map((e) => e.id)).size, 30, "each entry once");
    const times = all.map((e) => Date.parse(e.createdAt));
    assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
    const tail = all.slice(26).map((e) => [e.source, e.action]);
    assert.deepEqual(tail, [["handle", "handle_reassigned"], ["credits", "admin_debit"], ["credits", "admin_grant"], ["membership", "admin_grant"]]);
    assert.equal(all.find((e) => e.action === "admin_debit")!.detail["credits"], -5, "the debit's lots sum to one entry");
    assert.ok(all.every((e) => e.actorName === `Admin ${RUN}`));
  });

  it("keeps a Legendary grant or revoke whose admin was later deleted (PR #1660 round 1)", async () => {
    const id = await member();
    // The account purge clears performed_by_admin_id on the admin's operations (lib/accountDeletion.ts).
    await db.insert(membershipHistoryTable).values({ userId: id, event: "admin_revoke", performedByAdminId: null });
    const res = await asAdmin(request(app).get(`/admin/users/${id}/lists/history`));
    assert.deepEqual(res.body.rows.map((e: { action: string; actorName: string | null }) => [e.action, e.actorName]), [["admin_revoke", null]]);
  });

  it("an unknown list is a 404", async () => {
    const id = await member();
    assert.equal((await asAdmin(request(app).get(`/admin/users/${id}/lists/__proto__`))).status, 404);
    assert.equal((await asAdmin(request(app).get(`/admin/users/${id}/lists/nope`))).status, 404);
  });
});

describe("Account and Sign-in sources", () => {
  it("the set-up email answer is each list's signup record, not the frozen account columns (PR #1660 round 1)", async () => {
    const id = await member({ marketingConsentMethod: null });
    await db.insert(emailListChoiceHistoryTable).values([
      { userId: id, topic: "fact_of_the_day", subscribed: true, source: "signup", signupMethod: "ticked", wordingVersion: "w1" },
      { userId: id, topic: "product_news", subscribed: false, source: "signup", signupMethod: "declined", wordingVersion: "w1" },
      { userId: id, topic: "product_news", subscribed: true, source: "profile" },
    ]);
    const res = await asAdmin(request(app).get(`/admin/users/${id}/account`));
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.body.signupAnswers.map((a: { topic: string; method: string }) => [a.topic, a.method]), [["fact_of_the_day", "ticked"], ["product_news", "declined"]]);
  });

  it("a provider connected by the older link alone is listed as connected (PR #1660 round 1)", async () => {
    const legacy = await member({ googleLinked: true });
    assert.deepEqual((await asAdmin(request(app).get(`/admin/users/${legacy}/sign-in`))).body.legacyProviders, ["google"]);
    const dated = await member({ googleLinked: true });
    await db.insert(userSignInIdentitiesTable).values({ userId: dated, provider: "google", subject: `${PREFIX}sub` });
    assert.deepEqual((await asAdmin(request(app).get(`/admin/users/${dated}/sign-in`))).body.legacyProviders, [], "a dated connection is listed by itself");
  });
});

describe("authority", () => {
  it("every increment-3 route refuses a member who is not an admin", async () => {
    const id = await member();
    const sid = await sidFor(id);
    const as = (req: request.Test) => req.set("authorization", `Bearer ${sid}`);
    // Built one at a time: a request made and never sent keeps the file from finishing.
    const routes: Array<() => request.Test> = [
      () => as(request(app).get(`/admin/users/${id}/account`)),
      () => as(request(app).get(`/admin/users/${id}/sign-in`)),
      () => as(request(app).get(`/admin/users/${id}/email`)),
      () => as(request(app).get(`/admin/users/${id}/lists/history`)),
      () => as(request(app).post(`/admin/users/${id}/send-password-reset`).send({})),
      () => as(request(app).post(`/admin/users/${id}/send-verification`).send({})),
      () => as(request(app).post(`/admin/users/${id}/sign-out-everywhere`).send({})),
      () => as(request(app).post(`/admin/users/${id}/clear-sign-in-throttle`).send({})),
      () => as(request(app).post(`/admin/users/${id}/email-choices/fact_of_the_day/off`).send({})),
    ];
    for (const r of routes) assert.equal((await r()).status, 403);
    assert.equal((await db.select().from(passwordResetTokensTable).where(inArray(passwordResetTokensTable.userId, [id]))).length, 0);
  });
});
});
