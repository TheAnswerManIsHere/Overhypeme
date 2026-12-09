/**
 * Integration tests for routes/users.ts.
 *
 * Covers the public-shape, validation, and DB-write surface of every
 * endpoint that doesn't require an external service (Stripe, ObjectStorage
 * for delete success, Turnstile-prod). Talks to the real test DB; isolates
 * via per-test UUIDs and cleans up at the end.
 */

import { recordPhotoConfirmation } from "../lib/photoConfirmation.js";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import express, { type Express } from "express";
import bcrypt from "bcryptjs";
import request from "supertest";

import { db } from "@workspace/db";
import {
  usersTable,
  factsTable,
  searchHistoryTable,
  commentsTable,
  pendingReviewsTable,
  memesTable,
  emailVerificationTokensTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  userGenerationCostsTable,
  asyncJobsTable,
  rateLimitCountersTable,
} from "@workspace/db/schema";
import { eq, like, sql, and, inArray, desc } from "drizzle-orm";

import usersRouter from "../routes/users.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { isEnabled } from "../lib/email.js";


const USER_PREFIX = "t_routes_um_";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(usersRouter);
  return app;
}

interface CreateUserOpts {
  isAdmin?: boolean;
  membershipTier?: "unregistered" | "registered" | "legendary";
  displayName?: string | null;
  email?: string;
}

async function createTestUser(opts: CreateUserOpts = {}): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email: opts.email ?? `${id}@test.local`,
    isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.membershipTier ?? "registered",
    displayName: opts.displayName ?? null,
  });
  return id;
}

async function bearerForUser(userId: string): Promise<string> {
  const sessionData: SessionData = {
    user: { id: userId } as unknown as SessionData["user"],
    access_token: "test-token",
  };
  return createSession(sessionData, userId);
}

async function deleteFactsBy(userId: string) {
  await db.delete(factsTable).where(eq(factsTable.submittedById, userId));
}

async function cleanupOutbox() {
  await db.delete(asyncJobsTable).where(and(
    eq(asyncJobsTable.queue, "email"),
    sql`${asyncJobsTable.payload}->>'to' LIKE ${`${USER_PREFIX}%`}`,
  ));
}

async function cleanupUsers() {
  // Find every test user and clear their dependent rows that don't cascade,
  // then delete the users themselves.
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    await db.delete(commentsTable).where(eq(commentsTable.authorId, u.id));
    await db.delete(memesTable).where(eq(memesTable.createdById, u.id));
    await db.delete(pendingReviewsTable).where(eq(pendingReviewsTable.submittedById, u.id));
    await deleteFactsBy(u.id);
    await db.delete(userGenerationCostsTable).where(eq(userGenerationCostsTable.userId, u.id));
    await db.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, u.id));
  }
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

before(async () => { await cleanupOutbox(); await cleanupUsers(); });
after(async () => { await cleanupOutbox(); await cleanupUsers(); });

describe("GET /users/me", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).get("/users/me");
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, { error: "Unauthorized" });
  });

  it("returns the canonical empty-state shape for a fresh user", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me")
      .set("authorization", `Bearer ${sid}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.id, userId);
    assert.equal(res.body.email, `${userId}@test.local`);
    assert.equal(res.body.emailVerified, false);
    assert.equal(res.body.membershipTier, "registered");
    assert.equal("isPremium" in res.body, false);
    assert.equal(res.body.hasPassword, false);
    // The avatar system is removed (plan PLAN_PHOTO_IS_YOUR_PICTURE.md).
    assert.equal("avatarStyle" in res.body, false);
    assert.equal("avatarSource" in res.body, false);
    assert.deepEqual(res.body.likedFacts, []);
    assert.deepEqual(res.body.favoriteHashtags, []);
    assert.deepEqual(res.body.searchHistory, []);
    // The submission lists moved to GET /users/me/submissions (routes.users.submissions.test.ts).
    assert.equal("submittedFacts" in res.body, false);
    assert.equal("pendingSubmissions" in res.body, false);
    assert.equal("myComments" in res.body, false);
    // Non-admin users do NOT get the notification fields.
    assert.equal("adminNotifications" in res.body, false);
  });

  it("includes admin notification flags only for admin users", async () => {
    const userId = await createTestUser({ isAdmin: true });
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me")
      .set("authorization", `Bearer ${sid}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.adminNotifications, true);
    assert.equal(res.body.disputeNotifications, true);
  });

  it("says whether the caller has a billing account, exactly when the Stripe customer column is set, and never sends the id (plan PLAN_PROFILE_REDESIGN.md)", async () => {
    // Free and admin-granted Legendary with no customer: false. Free and Legendary with one: true.
    const cases: Array<{ tier: "registered" | "legendary"; customer: string | null; expected: boolean }> = [
      { tier: "registered", customer: null, expected: false },
      { tier: "legendary", customer: null, expected: false },
      { tier: "registered", customer: `cus_${randomUUID().slice(0, 8)}`, expected: true },
      { tier: "legendary", customer: `cus_${randomUUID().slice(0, 8)}`, expected: true },
    ];
    for (const c of cases) {
      const userId = await createTestUser({ membershipTier: c.tier });
      if (c.customer) await db.update(usersTable).set({ stripeCustomerId: c.customer }).where(eq(usersTable.id, userId));
      const sid = await bearerForUser(userId);
      const res = await request(makeApp()).get("/users/me").set("authorization", `Bearer ${sid}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.hasBillingAccount, c.expected, `${c.tier}, customer ${c.customer ? "set" : "unset"}`);
      assert.equal("stripeCustomerId" in res.body, false);
      if (c.customer) assert.doesNotMatch(JSON.stringify(res.body), new RegExp(c.customer));
    }
  });

  it("returns membershipTier='legendary' for legendary users (no isPremium field)", async () => {
    const userId = await createTestUser({ membershipTier: "legendary" });
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.body.membershipTier, "legendary");
    assert.equal("isPremium" in res.body, false);
  });

  it("dedupes searchHistory keeping the most-recent occurrence", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    // Insert with explicit createdAt so we know the order.
    await db.insert(searchHistoryTable).values([
      { userId, query: "alpha", createdAt: new Date(Date.now() - 3000) },
      { userId, query: "beta",  createdAt: new Date(Date.now() - 2000) },
      { userId, query: "alpha", createdAt: new Date(Date.now() - 1000) },
    ]);

    const res = await request(makeApp())
      .get("/users/me")
      .set("authorization", `Bearer ${sid}`);

    // 'alpha' (most recent) comes first; 'beta' second; the older 'alpha' is dropped.
    assert.deepEqual(res.body.searchHistory, ["alpha", "beta"]);
  });
});

describe("PATCH /users/me — validation", () => {

  async function authedPatch(body: Record<string, unknown>) {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    return { userId, res: await request(makeApp())
      .patch("/users/me")
      .set("authorization", `Bearer ${sid}`)
      .send(body) };
  }

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).patch("/users/me").send({ displayName: "x" });
    assert.equal(res.status, 401);
  });

  it("rejects an empty displayName", async () => {
    const { res } = await authedPatch({ displayName: "   " });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Name cannot be empty");
  });

  // The shared name rule (identity-flow Phase 2): 50 visible characters.
  it("rejects a displayName over 50 characters", async () => {
    const { res } = await authedPatch({ displayName: "x".repeat(51) });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /50 characters or fewer/);
  });

  it("rejects firstName / lastName over 50 characters", async () => {
    let r = await authedPatch({ firstName: "f".repeat(51) });
    assert.equal(r.res.status, 400);
    assert.match(r.res.body.error, /50 characters or fewer/);
    r = await authedPatch({ lastName: "l".repeat(51) });
    assert.equal(r.res.status, 400);
    assert.match(r.res.body.error, /50 characters or fewer/);
  });

  it("rejects empty pronouns", async () => {
    const { res } = await authedPatch({ pronouns: "  " });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Pronouns cannot be empty");
  });

  it("rejects pronouns exceeding the per-word cap", async () => {
    const { res } = await authedPatch({ pronouns: "p".repeat(21) });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /20 characters or fewer/);
  });

  it("rejects an email without an @", async () => {
    const { res } = await authedPatch({ email: "not-an-email" });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "A valid email address is required" });
  });

  it("refuses any picture: the picture is chosen only from your own photos (POST /users/me/profile-image)", async () => {
    for (const url of ["https://images.unsplash.com/photo-1", "https://evil.example.com/x.png", "/api/storage/objects/uploads/x.jpg", "ftp://example.com/x.png"]) {
      const { res, userId } = await authedPatch({ profileImageUrl: url });
      assert.equal(res.status, 400, url);
      assert.match(res.body.error, /Choose your picture from your photos/);
      const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
      assert.equal(row.profileImageUrl, null, `${url} is not stored`);
    }
  });
});

describe("PATCH /users/me — success", () => {

  it("trims and persists string fields", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    const res = await request(makeApp())
      .patch("/users/me")
      .set("authorization", `Bearer ${sid}`)
      .send({
        displayName: "  Alex  ",
        firstName: "  Alex  ",
        lastName: "  Franklin  ",
        pronouns: "  they/them  ",
      });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.displayName, "Alex");
    assert.equal(row.firstName, "Alex");
    assert.equal(row.lastName, "Franklin");
    assert.equal(row.pronouns, "they/them");
  });

  it("treats whitespace-only firstName/lastName as null", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    await request(makeApp())
      .patch("/users/me")
      .set("authorization", `Bearer ${sid}`)
      .send({ firstName: "   ", lastName: "   " });
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.firstName, null);
    assert.equal(row.lastName, null);
  });

  it("shows no picture in /users/me for a stored value that is not a first-party photo", async () => {
    const userId = await createTestUser({ membershipTier: "legendary" });
    await db.update(usersTable).set({ profileImageUrl: "https://images.unsplash.com/photo-1" }).where(eq(usersTable.id, userId));
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.profileImageUrl, null);
  });

  it("rejects an email already in use by another user", async () => {
    const otherId = await createTestUser({ email: `${USER_PREFIX}taken@test.local` });
    void otherId; // reserved
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    const res = await request(makeApp())
      .patch("/users/me")
      .set("authorization", `Bearer ${sid}`)
      .send({ email: `${USER_PREFIX}taken@test.local` });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body, { error: "Email is already in use" });
  });

  it("changes the email by storing pendingEmail and creating a verification token", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    const newEmail = `${USER_PREFIX}new-${randomUUID()}@test.local`;
    const res = await request(makeApp())
      .patch("/users/me")
      .set("authorization", `Bearer ${sid}`)
      .send({ email: newEmail });

    assert.equal(res.status, 200);
    assert.equal(res.body.emailVerificationPending, true);

    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.pendingEmail, newEmail);

    const tokens = await db
      .select()
      .from(emailVerificationTokensTable)
      .where(eq(emailVerificationTokensTable.userId, userId));
    assert.equal(tokens.length, 1);
    assert.equal(tokens[0].pendingEmail, newEmail);
    assert.ok(tokens[0].expiresAt > new Date());
  });
});

// Issue #1717: an email change asks the password (or, for an account without
// one, a sign-in this recent), is limited per account, and tells the address
// the account has now.
describe("PATCH /users/me — an email change proves it is the owner", () => {
  const PASSWORD = "right-password-x";

  /** A password account whose session signed in `signedInAgoMs` ago (11 minutes by default: not recent). */
  async function passwordUser(signedInAgoMs = 11 * 60 * 1000, linked = false): Promise<{ userId: string; sid: string; oldEmail: string }> {
    const userId = await createTestUser();
    await db.update(usersTable).set({ passwordHash: await bcrypt.hash(PASSWORD, 4), googleLinked: linked }).where(eq(usersTable.id, userId));
    const sid = await createSession({
      user: { id: userId } as unknown as SessionData["user"],
      access_token: "test-token",
      signedInAt: Date.now() - signedInAgoMs,
    } as SessionData, userId);
    return { userId, sid, oldEmail: `${userId}@test.local` };
  }

  async function providerUser(signedInAgoMs: number): Promise<{ userId: string; sid: string }> {
    const userId = await createTestUser();
    await db.update(usersTable).set({ googleLinked: true }).where(eq(usersTable.id, userId));
    const sid = await createSession({
      user: { id: userId } as unknown as SessionData["user"],
      access_token: "test-token",
      signedInAt: Date.now() - signedInAgoMs,
    } as SessionData, userId);
    return { userId, sid };
  }

  function patch(sid: string, body: Record<string, unknown>) {
    return request(makeApp()).patch("/users/me").set("authorization", `Bearer ${sid}`).send(body);
  }

  async function nothingChanged(userId: string) {
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.pendingEmail, null, "no pending address is stored");
    const tokens = await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, userId));
    assert.equal(tokens.length, 0, "no link is issued");
  }

  /** Runs the request with a non-test key so its sends reach the outbox, then reads what was queued (Resend itself is stubbed). */
  async function queuedFor(addresses: string[], run: () => Promise<unknown>): Promise<Record<string, string[]>> {
    const prior = process.env["RESEND_API_KEY_DEV"];
    process.env["RESEND_API_KEY_DEV"] = "re_producer_check";
    try {
      await run();
      // The route sends after answering; give the enqueue a moment.
      const deadline = Date.now() + 3000;
      let rows: (typeof asyncJobsTable.$inferSelect)[] = [];
      while (Date.now() < deadline) {
        rows = await db.select().from(asyncJobsTable).where(and(
          eq(asyncJobsTable.queue, "email"),
          inArray(sql`${asyncJobsTable.payload}->>'to'`, addresses),
        ));
        if (rows.length >= addresses.length) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const out: Record<string, string[]> = {};
      for (const r of rows) {
        const payload = r.payload as { to: string; kind: string };
        (out[payload.to] ??= []).push(payload.kind);
      }
      return out;
    } finally {
      if (prior === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = prior;
    }
  }

  before(() => assert.equal(isEnabled(), true, "an email transport must exist (RESEND_API_KEY is set above) for the sends to be read"));

  after(async () => {
    await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE ${`%${USER_PREFIX}%`}`);
  });

  it("a password account with no password and no recent sign-in is refused, offered both ways, and nothing is sent or stored", async () => {
    const { userId, sid } = await passwordUser(11 * 60 * 1000, true);
    const res = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "REAUTH_REQUIRED");
    assert.equal(res.body.hasPassword, true);
    assert.deepEqual(res.body.providers, ["google"]);
    await nothingChanged(userId);
  });

  // UAT T1 of PR #1741 (David): a member who signs in with Google or Apple
  // may not know the account's password, so a recent sign-in is proof too.
  it("a password account that signed in in the last 10 minutes needs no password", async () => {
    const { sid } = await passwordUser(60 * 1000, true);
    const res = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(res.status, 200);
    assert.equal(res.body.emailVerificationPending, true);
  });

  it("a wrong password is refused even on a recent sign-in", async () => {
    const { userId, sid } = await passwordUser(60 * 1000);
    const res = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local`, password: "wrong-password-x" });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "REAUTH_FAILED");
    await nothingChanged(userId);
  });

  it("a wrong password is refused, and nothing is sent or stored", async () => {
    const { userId, sid } = await passwordUser();
    const res = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local`, password: "wrong-password-x" });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "REAUTH_FAILED");
    await nothingChanged(userId);
  });

  it("the right password sends the link to the new address and a notice to the current one", async () => {
    const { userId, sid, oldEmail } = await passwordUser();
    const newEmail = `${USER_PREFIX}new-${randomUUID()}@test.local`;
    let status = 0;
    const queued = await queuedFor([newEmail, oldEmail], async () => {
      status = (await patch(sid, { email: newEmail, password: PASSWORD })).status;
    });
    assert.equal(status, 200);
    assert.deepEqual(queued[newEmail], ["email_change_verification"]);
    assert.deepEqual(queued[oldEmail], ["email_change_requested"]);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.pendingEmail, newEmail);
  });

  it("an account without a password needs a sign-in in the last 10 minutes, and is told which", async () => {
    const stale = await providerUser(11 * 60 * 1000);
    const refused = await patch(stale.sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(refused.status, 401);
    assert.equal(refused.body.code, "REAUTH_REQUIRED");
    assert.deepEqual(refused.body.providers, ["google"]);
    await nothingChanged(stale.userId);

    const fresh = await providerUser(60 * 1000);
    const accepted = await patch(fresh.sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.emailVerificationPending, true);
  });

  it("change requests are limited per account, wrong passwords included", async () => {
    const { userId, sid } = await passwordUser();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await patch(sid, { email: `${USER_PREFIX}l${i}-${randomUUID()}@test.local`, password: "wrong-password-x" })).status);
    statuses.push((await patch(sid, { email: `${USER_PREFIX}l4-${randomUUID()}@test.local`, password: PASSWORD })).status);
    const over = await patch(sid, { email: `${USER_PREFIX}l5-${randomUUID()}@test.local`, password: PASSWORD });
    assert.deepEqual(statuses, [401, 401, 401, 401, 200]);
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers["retry-after"]) > 0);
    const tokens = await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, userId));
    assert.equal(tokens.length, 1, "only the one accepted request issued a link");
  });

  // UAT of PR #1748 (David): the card must know whether a fresh sign-in is
  // needed, not ask the member to guess.
  it("GET /users/me/email-change says until when this session's sign-in confirms a change, and the other ways", async () => {
    const fresh = await passwordUser(60 * 1000, true);
    const a = await request(makeApp()).get("/users/me/email-change").set("authorization", `Bearer ${fresh.sid}`);
    assert.equal(a.status, 200);
    assert.equal(a.body.hasPassword, true);
    assert.deepEqual(a.body.providers, ["google"]);
    const until = new Date(a.body.confirmedUntil).getTime();
    assert.ok(until > Date.now() + 8 * 60 * 1000 && until <= Date.now() + 9 * 60 * 1000 + 5000, `confirmedUntil ${a.body.confirmedUntil}`);
    assert.equal(a.headers["cache-control"], "no-store");

    const stale = await passwordUser(11 * 60 * 1000);
    const b = await request(makeApp()).get("/users/me/email-change").set("authorization", `Bearer ${stale.sid}`);
    assert.equal(b.status, 200);
    assert.equal(b.body.confirmedUntil, null);
    assert.deepEqual(b.body.providers, []);

    const signedOut = await request(makeApp()).get("/users/me/email-change");
    assert.equal(signedOut.status, 401);
  });

  it("what GET /users/me/email-change says is what the change accepts", async () => {
    for (const ago of [60 * 1000, 11 * 60 * 1000]) {
      const { sid } = await passwordUser(ago);
      const read = await request(makeApp()).get("/users/me/email-change").set("authorization", `Bearer ${sid}`);
      const change = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
      assert.equal(change.status === 200, read.body.confirmedUntil !== null, `signed in ${ago} ms ago`);
    }
  });

  // UAT T1 of PR #1758 (David): never send a member off to sign out — every
  // account can confirm in place with a code emailed to its current address.
  async function emailedCode(to: string, run: () => Promise<unknown>): Promise<string> {
    const prior = process.env["RESEND_API_KEY_DEV"];
    process.env["RESEND_API_KEY_DEV"] = "re_producer_check";
    try {
      await run();
      const [row] = await db.select().from(asyncJobsTable).where(and(
        eq(asyncJobsTable.queue, "email"),
        sql`${asyncJobsTable.payload}->>'to' = ${to}`,
        sql`${asyncJobsTable.payload}->>'kind' = 'email_change_code'`,
      )).orderBy(desc(asyncJobsTable.createdAt)).limit(1);
      assert.ok(row, "a code email is queued to the current address");
      const m = /Your code is (\d{6})/.exec((row.payload as { text: string }).text);
      assert.ok(m, "the email carries a six-digit code");
      return m![1]!;
    } finally {
      if (prior === undefined) delete process.env["RESEND_API_KEY_DEV"]; else process.env["RESEND_API_KEY_DEV"] = prior;
    }
  }

  it("an account with no password and no Google or Apple confirms an email change with an emailed code, in place", async () => {
    const userId = await createTestUser();
    const sid = await createSession({
      user: { id: userId } as unknown as SessionData["user"],
      access_token: "test-token",
      signedInAt: Date.now() - 11 * 60 * 1000,
    } as SessionData, userId);
    const auth = { authorization: `Bearer ${sid}` };

    const read = await request(makeApp()).get("/users/me/email-change").set(auth);
    assert.equal(read.body.confirmedUntil, null);
    assert.equal(read.body.codeTo, `${userId.slice(0, 2)}***@test.local`);

    const refused = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(refused.status, 401);

    let sent: request.Response | undefined;
    const code = await emailedCode(`${userId}@test.local`, async () => {
      sent = await request(makeApp()).post("/users/me/email-change/code").set(auth).send({});
    });
    assert.equal(sent!.status, 200);
    assert.equal(sent!.body.sentTo, `${userId.slice(0, 2)}***@test.local`);

    const wrongCode = code === "000000" ? "111111" : "000000";
    const wrong = await request(makeApp()).post("/users/me/email-change/code/verify").set(auth).send({ code: wrongCode });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, "CODE_WRONG");

    const right = await request(makeApp()).post("/users/me/email-change/code/verify").set(auth).send({ code });
    assert.equal(right.status, 200);
    assert.ok(new Date(right.body.confirmedUntil).getTime() > Date.now() + 9 * 60 * 1000);

    const accepted = await patch(sid, { email: `${USER_PREFIX}x-${randomUUID()}@test.local` });
    assert.equal(accepted.status, 200);

    const reused = await request(makeApp()).post("/users/me/email-change/code/verify").set(auth).send({ code });
    assert.equal(reused.status, 400, "a code works once");
  });

  it("five wrong tries end the code, even before the right one", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const auth = { authorization: `Bearer ${sid}` };
    const code = await emailedCode(`${userId}@test.local`, () => request(makeApp()).post("/users/me/email-change/code").set(auth).send({}));
    const wrongCode = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const res = await request(makeApp()).post("/users/me/email-change/code/verify").set(auth).send({ code: wrongCode });
      assert.equal(res.body.code, "CODE_WRONG", `try ${i + 1}`);
    }
    const late = await request(makeApp()).post("/users/me/email-change/code/verify").set(auth).send({ code });
    assert.equal(late.status, 400);
    assert.equal(late.body.code, "CODE_EXPIRED");
  });

  it("codes sent are limited per account", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await request(makeApp()).post("/users/me/email-change/code").set({ authorization: `Bearer ${sid}` }).send({})).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  });

  it("the name fields still save without a password", async () => {
    const { userId, sid } = await passwordUser();
    const res = await patch(sid, { displayName: "Alex" });
    assert.equal(res.status, 200);
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(row.displayName, "Alex");
  });
});

describe("PATCH /users/me/notifications", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp())
      .patch("/users/me/notifications")
      .send({ adminNotifications: true });
    assert.equal(res.status, 401);
  });

  it("returns 403 for non-admin users", async () => {
    const userId = await createTestUser({ isAdmin: false });
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .patch("/users/me/notifications")
      .set("authorization", `Bearer ${sid}`)
      .send({ adminNotifications: false });
    assert.equal(res.status, 403);
  });

  it("returns 400 when no valid fields are supplied", async () => {
    const userId = await createTestUser({ isAdmin: true });
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .patch("/users/me/notifications")
      .set("authorization", `Bearer ${sid}`)
      .send({ unrelated: "field" });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "No valid fields to update" });
  });

  it("updates both flags for admin users", async () => {
    const userId = await createTestUser({ isAdmin: true });
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .patch("/users/me/notifications")
      .set("authorization", `Bearer ${sid}`)
      .send({ adminNotifications: false, disputeNotifications: false });
    assert.equal(res.status, 200);
    assert.equal(res.body.adminNotifications, false);
    assert.equal(res.body.disputeNotifications, false);
  });
});

describe("POST /users/me/search-history", () => {

  it("silently 204s for unauthenticated callers", async () => {
    const res = await request(makeApp())
      .post("/users/me/search-history")
      .send({ query: "anything" });
    assert.equal(res.status, 204);
  });

  it("silently 204s when the body fails Zod validation", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`)
      .send({ query: "" });
    assert.equal(res.status, 204);
    const rows = await db
      .select()
      .from(searchHistoryTable)
      .where(eq(searchHistoryTable.userId, userId));
    assert.equal(rows.length, 0);
  });

  it("inserts a new search history row on first use", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`)
      .send({ query: "cats" });
    assert.equal(res.status, 204);
    const rows = await db
      .select()
      .from(searchHistoryTable)
      .where(eq(searchHistoryTable.userId, userId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].query, "cats");
  });

  it("dedupes against the immediately-previous query", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    await request(makeApp()).post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`).send({ query: "cats" });
    await request(makeApp()).post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`).send({ query: "cats" });
    const rows = await db
      .select()
      .from(searchHistoryTable)
      .where(eq(searchHistoryTable.userId, userId));
    assert.equal(rows.length, 1, "second hit with same query should be deduped");
  });

  it("inserts again when the query differs from the last", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    await request(makeApp()).post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`).send({ query: "cats" });
    await request(makeApp()).post("/users/me/search-history")
      .set("authorization", `Bearer ${sid}`).send({ query: "dogs" });
    const rows = await db
      .select()
      .from(searchHistoryTable)
      .where(eq(searchHistoryTable.userId, userId));
    assert.equal(rows.length, 2);
  });
});

describe("GET /users/me/uploads", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).get("/users/me/uploads");
    assert.equal(res.status, 401);
  });

  it("returns empty arrays + the configured limits for a fresh user", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me/uploads")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.uploads, []);
    assert.equal(res.body.uploadCount, 0);
    assert.equal(typeof res.body.maxUploads, "number");
    assert.equal(typeof res.body.displayLimit, "number");
  });

  it("returns the uploaded rows for the user, ordered newest-first", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    await db.insert(uploadImageMetadataTable).values([
      { objectPath: `t/${randomUUID()}/old.png`, width: 100, height: 100, fileSizeBytes: 1, userId, createdAt: new Date(Date.now() - 5000) },
      { objectPath: `t/${randomUUID()}/new.png`, width: 200, height: 200, fileSizeBytes: 2, userId, createdAt: new Date() },
    ]);

    const res = await request(makeApp())
      .get("/users/me/uploads")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.uploads.length, 2);
    assert.match(res.body.uploads[0].objectPath, /new\.png$/);
    assert.equal(res.body.uploadCount, 2);
    // Task #507: every row now carries an `isProfile` flag.
    assert.equal(typeof res.body.uploads[0].isProfile, "boolean");
  });

  // Task #507: the profile photo is sorted first regardless of createdAt.
  it("sorts is_profile=true rows ahead of older raw uploads", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const profilePath = `/objects/uploads/${randomUUID()}-profile.jpg`;
    const newerPath = `/objects/uploads/${randomUUID()}-newer.jpg`;
    await db.insert(uploadImageMetadataTable).values([
      { objectPath: profilePath, width: 100, height: 100, fileSizeBytes: 1, userId, isProfile: true,  createdAt: new Date(Date.now() - 10000) },
      { objectPath: newerPath,   width: 100, height: 100, fileSizeBytes: 1, userId, isProfile: false, createdAt: new Date() },
    ]);
    const res = await request(makeApp())
      .get("/users/me/uploads")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.uploads[0].objectPath, profilePath);
    assert.equal(res.body.uploads[0].isProfile, true);
    assert.equal(res.body.uploads[1].isProfile, false);
  });
});

describe("POST /users/me/profile-image — task #507", () => {
  // The photo exists in storage (the local double), because the endpoint makes
  // it public before it saves anything (Launch Phase 3, increment 5).
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "users-profile-image-"));
  const storageEnv: Record<string, string> = {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: storageRoot,
    PRIVATE_OBJECT_DIR: "/users-test-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/users-test-bucket/public",
  };
  const savedEnv: Record<string, string | undefined> = {};
  before(() => {
    for (const [k, v] of Object.entries(storageEnv)) {
      savedEnv[k] = process.env[k];
      process.env[k] = v;
    }
  });
  after(() => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });
  async function storePhoto(objectPath: string, owner: string): Promise<void> {
    const { ObjectStorageService } = await import("../lib/objectStorage.js");
    await new ObjectStorageService().uploadObjectBuffer({
      subPath: objectPath.replace(/^\/objects\//, ""),
      buffer: Buffer.from("photo"),
      contentType: "image/jpeg",
      aclPolicy: { owner, visibility: "private" },
    });
  }
  async function visibilityOf(objectPath: string): Promise<string | undefined> {
    const { ObjectStorageService } = await import("../lib/objectStorage.js");
    const { getObjectAclPolicy } = await import("../lib/objectAcl.js");
    return (await getObjectAclPolicy(await new ObjectStorageService().getObjectEntityFile(objectPath)))?.visibility;
  }

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp())
      .post("/users/me/profile-image")
      .send({ objectPath: "/objects/uploads/x.jpg" });
    assert.equal(res.status, 401);
  });

  it("rejects a missing or malformed objectPath", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res1 = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({});
    assert.equal(res1.status, 400);
    const res2 = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({ objectPath: "https://example.com/x.png" });
    assert.equal(res2.status, 400);
  });

  it("returns 404 when the upload row does not exist", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({ objectPath: `/objects/uploads/${randomUUID()}-missing.jpg` });
    assert.equal(res.status, 404);
  });

  it("returns 403 when the upload belongs to a different user", async () => {
    const ownerId = await createTestUser();
    const otherId = await createTestUser();
    const sid = await bearerForUser(otherId);
    const path = `/objects/uploads/${randomUUID()}-foreign.jpg`;
    await db.insert(uploadImageMetadataTable).values({
      objectPath: path, width: 100, height: 100, fileSizeBytes: 1, userId: ownerId,
    });
    const res = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({ objectPath: path });
    assert.equal(res.status, 403);
  });

  it("tags the row is_profile=true, clears any prior tag, and makes it the member's picture", async () => {
    const userId = await createTestUser({ membershipTier: "registered" });
    const sid = await bearerForUser(userId);

    const oldPath = `/objects/uploads/${randomUUID()}-old.jpg`;
    const newPath = `/objects/uploads/${randomUUID()}-new.jpg`;
    await db.insert(uploadImageMetadataTable).values([
      { objectPath: oldPath, width: 100, height: 100, fileSizeBytes: 1, userId, isProfile: true },
      { objectPath: newPath, width: 100, height: 100, fileSizeBytes: 1, userId, isProfile: false },
    ]);
    await storePhoto(newPath, userId);
    await recordPhotoConfirmation(userId, newPath, "photo");

    const res = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({ objectPath: newPath });
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.profileImageUrl, `/api/storage${newPath}`);

    const rows = await db
      .select({ objectPath: uploadImageMetadataTable.objectPath, isProfile: uploadImageMetadataTable.isProfile })
      .from(uploadImageMetadataTable)
      .where(eq(uploadImageMetadataTable.userId, userId));
    const oldRow = rows.find((r) => r.objectPath === oldPath);
    const newRow = rows.find((r) => r.objectPath === newPath);
    assert.equal(oldRow?.isProfile, false);
    assert.equal(newRow?.isProfile, true);

    const [user] = await db
      .select({ profileImageUrl: usersTable.profileImageUrl })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    assert.equal(user.profileImageUrl, `/api/storage${newPath}`);
    assert.equal(await visibilityOf(newPath), "public", "the profile photo is public");
    // The shown photo, the Profile-marked photo and the deletion-protected
    // photo are one (plan PLAN_PHOTO_IS_YOUR_PICTURE.md, C1).
    const me = await request(makeApp()).get("/users/me").set("authorization", `Bearer ${sid}`);
    assert.equal(me.body.profileImageUrl, `/api/storage${newPath}`, "a free member is pictured by it");
    const del = await request(makeApp()).delete(`/users/me/uploads?path=${encodeURIComponent(newPath)}`).set("authorization", `Bearer ${sid}`);
    assert.equal(del.status, 409, "and it cannot be deleted while it is the picture");
  });

  it("saves nothing when the photo is missing from storage, rather than reporting a photo nobody can see", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const path = `/objects/uploads/${randomUUID()}-gone.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, width: 1, height: 1, fileSizeBytes: 1, userId, isProfile: false });
    await recordPhotoConfirmation(userId, path, "photo");
    const res = await request(makeApp()).post("/users/me/profile-image").set("authorization", `Bearer ${sid}`).send({ objectPath: path });
    assert.equal(res.status, 400);
    const [row] = await db.select({ isProfile: uploadImageMetadataTable.isProfile }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, path));
    assert.equal(row.isProfile, false);
    const [user] = await db.select({ profileImageUrl: usersTable.profileImageUrl }).from(usersTable).where(eq(usersTable.id, userId));
    assert.notEqual(user.profileImageUrl, `/api/storage${path}`);
  });

  it("answers 'try again shortly' and saves nothing when the private photo cannot be backed up first", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const path = `/objects/uploads/${randomUUID()}-unbacked.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, width: 1, height: 1, fileSizeBytes: 1, userId, isProfile: false });
    await recordPhotoConfirmation(userId, path, "photo");
    await storePhoto(path, userId);
    // A backup bucket the double cannot write: its data directory is a file.
    fs.mkdirSync(`${storageRoot}/data`, { recursive: true });
    fs.writeFileSync(`${storageRoot}/data/broken-backup`, "");
    process.env.MEDIA_BACKUP_BUCKET = "broken-backup";
    try {
      const res = await request(makeApp()).post("/users/me/profile-image").set("authorization", `Bearer ${sid}`).send({ objectPath: path });
      assert.equal(res.status, 503);
      assert.match(res.body.error, /try again shortly/);
    } finally {
      delete process.env.MEDIA_BACKUP_BUCKET;
    }
    assert.equal(await visibilityOf(path), "private", "the photo stays private");
    const [row] = await db.select({ isProfile: uploadImageMetadataTable.isProfile }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, path));
    assert.equal(row.isProfile, false, "and is not the profile photo");
  });

  it("refuses a photo the member never confirmed, naming it, and changes nothing (launch Phase 14, increment 5)", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const path = `/objects/uploads/${randomUUID()}-unconfirmed.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, width: 1, height: 1, fileSizeBytes: 1, userId, isProfile: false });
    await storePhoto(path, userId);
    const res = await request(makeApp()).post("/users/me/profile-image").set("authorization", `Bearer ${sid}`).send({ objectPath: path });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body, { error: "photo_confirmation_required", message: "Confirm this photo before using it.", uploadKey: path });
    const [row] = await db.select({ isProfile: uploadImageMetadataTable.isProfile }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, path));
    assert.equal(row.isProfile, false, "it is not the profile photo");
    assert.equal(await visibilityOf(path), "private", "and stays private");
  });

  it("refuses an upload no member owns (#810)", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const path = `/objects/uploads/${randomUUID()}-ownerless.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, width: 1, height: 1, fileSizeBytes: 1, userId: null });
    await storePhoto(path, "someone-else");
    const res = await request(makeApp()).post("/users/me/profile-image").set("authorization", `Bearer ${sid}`).send({ objectPath: path });
    assert.equal(res.status, 403);
    assert.equal(await visibilityOf(path), "private", "the photo stays private");
  });

  it("is idempotent — re-posting the same path keeps the row tagged", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const path = `/objects/uploads/${randomUUID()}-only.jpg`;
    await db.insert(uploadImageMetadataTable).values({
      objectPath: path, width: 100, height: 100, fileSizeBytes: 1, userId, isProfile: true,
    });
    await storePhoto(path, userId);
    await recordPhotoConfirmation(userId, path, "photo");
    const res = await request(makeApp())
      .post("/users/me/profile-image")
      .set("authorization", `Bearer ${sid}`)
      .send({ objectPath: path });
    assert.equal(res.status, 200);
    const [row] = await db
      .select({ isProfile: uploadImageMetadataTable.isProfile })
      .from(uploadImageMetadataTable)
      .where(eq(uploadImageMetadataTable.objectPath, path));
    assert.equal(row.isProfile, true);
  });
});

describe("GET /users/me/memes", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).get("/users/me/memes");
    assert.equal(res.status, 401);
  });

  it("returns the user's non-deleted memes newest-first", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    // Need a fact to attach the memes to (factId is non-null in schema).
    const [fact] = await db.insert(factsTable).values({
      text: "test fact",
      submittedById: userId,
    }).returning();

    const slug = () => randomUUID().replace(/-/g, "").slice(0, 12);
    await db.insert(memesTable).values([
      { factId: fact.id, templateId: "tpl", imageUrl: "https://e/a.jpg",
        permalinkSlug: slug(), createdById: userId, createdAt: new Date(Date.now() - 5000) },
      { factId: fact.id, templateId: "tpl", imageUrl: "https://e/b.jpg",
        permalinkSlug: slug(), createdById: userId, createdAt: new Date() },
      // soft-deleted: should NOT appear
      { factId: fact.id, templateId: "tpl", imageUrl: "https://e/c.jpg",
        permalinkSlug: slug(), createdById: userId, deletedAt: new Date() },
    ]);

    const res = await request(makeApp())
      .get("/users/me/memes")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.memes.length, 2);
    assert.match(res.body.memes[0].imageUrl, /b\.jpg$/);
  });
});

describe("GET /users/me/ai-images", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).get("/users/me/ai-images");
    assert.equal(res.status, 401);
  });

  it("returns 400 for a non-numeric factId", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me/ai-images")
      .set("authorization", `Bearer ${sid}`)
      .query({ factId: "abc" });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "Invalid factId" });
  });

  it("returns the user's AI images filtered by imageType (default 'reference')", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    const [fact] = await db.insert(factsTable).values({
      text: "test fact",
      submittedById: userId,
    }).returning();

    await db.insert(userAiImagesTable).values([
      { userId, factId: fact.id, gender: "male",   storagePath: "p/a.png", imageType: "reference" },
      { userId, factId: fact.id, gender: "female", storagePath: "p/b.png", imageType: "generic" },
    ]);

    const res = await request(makeApp())
      .get("/users/me/ai-images")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.images.length, 1);
    assert.equal(res.body.images[0].imageType, "reference");
  });
});

describe("DELETE /users/me/uploads", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).delete("/users/me/uploads");
    assert.equal(res.status, 401);
  });

  it("returns 400 when path query parameter is missing", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .delete("/users/me/uploads")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "path query parameter is required" });
  });

  it("returns 404 when the path doesn't belong to the user", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .delete("/users/me/uploads")
      .set("authorization", `Bearer ${sid}`)
      .query({ path: "does/not/exist.png" });
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "Upload not found or does not belong to you" });
  });
});

describe("GET /users/me/spend", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).get("/users/me/spend");
    assert.equal(res.status, 401);
  });

  it("returns the canonical empty-state shape when the user has no costs", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .get("/users/me/spend")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.history, []);
    assert.equal(res.body.lifetimeTotal, 0);
    assert.equal(res.body.current.totalUsd, 0);
    assert.equal(res.body.current.isCurrent, true);
  });

  it("aggregates costs by year/month and computes lifetimeTotal", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);

    const now = new Date();
    const baseCost = {
      jobType: "test",
      endpointId: "test/endpoint",
      unitPriceAtCreation: "0.001",
      billingUnits: "1",
      pricingFetchedAt: now,
    };
    await db.insert(userGenerationCostsTable).values([
      { userId, ...baseCost, computedCostUsd: "1.50", createdAt: now },
      { userId, ...baseCost, computedCostUsd: "0.50", createdAt: now },
    ]);

    const res = await request(makeApp())
      .get("/users/me/spend")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.lifetimeTotal, 2);
    assert.equal(res.body.current.totalUsd, 2);
    assert.equal(res.body.current.isCurrent, true);
  });
});
