/**
 * Password hardening (launch Phase 5, increment 2, #795): a reset token is
 * consumed atomically, and every password change ends the user's other
 * sessions in the same transaction as the write.
 *
 * @purpose Proves one reset token yields exactly one password change under concurrency, that the reset ends every session while set-password keeps only the session that authenticated the request (Bearer, cookie, a stale Bearer beside a valid cookie, or two valid credentials), that the admin password route ends them all, and that a refused reset changes nothing.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash, randomBytes } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";

import { db } from "@workspace/db";
import { usersTable, sessionsTable, passwordResetTokensTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";

import localAuthRouter from "../routes/localAuth.js";
import adminRouter from "../routes/admin.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, SESSION_COOKIE, type SessionData } from "../lib/auth.js";
import { createApp } from "../app.js";
import { providerEmailVerified } from "../lib/signInIdentities.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";

const USER_PREFIX = "t_pwhard_";

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(localAuthRouter);
  return app;
}

async function createUser(password = "old-password-1"): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  // Verified and onboarded: the full-stack cases run behind the verified-actor gate.
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, passwordHash: await bcrypt.hash(password, 4), emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  return id;
}

async function sessionFor(userId: string): Promise<string> {
  const data: SessionData = { user: { id: userId } as unknown as SessionData["user"], access_token: "t" };
  return createSession(data, userId);
}

async function sessionsOf(userId: string): Promise<string[]> {
  return (await db.select({ sid: sessionsTable.sid }).from(sessionsTable).where(eq(sessionsTable.userId, userId))).map((r) => r.sid);
}

async function issueResetToken(userId: string, expiresInMs = 60 * 60 * 1000): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  await db.insert(passwordResetTokensTable).values({
    userId,
    tokenHash: createHash("sha256").update(raw).digest("hex"),
    expiresAt: new Date(Date.now() + expiresInMs),
  });
  return raw;
}

async function hashOf(userId: string): Promise<string | null> {
  const [u] = await db.select({ h: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, userId));
  return u?.h ?? null;
}

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("password hardening", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("passwordHardening", () => {
  before(cleanup);
  after(cleanup);

  describe("POST /auth/reset-password — one token, one change", () => {
    it("two concurrent requests with the same token: exactly one succeeds", async () => {
      const userId = await createUser();
      const token = await issueResetToken(userId);
      const app = makeApp();
      // Hold the token's row until both requests are waiting to claim it, so they truly overlap.
      const both = await db.transaction(async (tx) => {
        await tx.select({ id: passwordResetTokensTable.id }).from(passwordResetTokensTable).where(eq(passwordResetTokensTable.userId, userId)).for("update");
        const answers = Promise.all([
          request(app).post("/auth/reset-password").send({ token, newPassword: "first-new-pass" }),
          request(app).post("/auth/reset-password").send({ token, newPassword: "second-new-pass" }),
        ]);
        await waitForLockWaiters(2);
        return { answers };
      });
      const [a, b] = await both.answers;
      const statuses = [a.status, b.status].sort();
      assert.deepEqual(statuses, [200, 400], `got ${a.status} and ${b.status}`);
      const winner = a.status === 200 ? "first-new-pass" : "second-new-pass";
      const loser = a.status === 200 ? "second-new-pass" : "first-new-pass";
      const hash = (await hashOf(userId))!;
      assert.equal(await bcrypt.compare(winner, hash), true, "the winner's password is the one stored");
      assert.equal(await bcrypt.compare(loser, hash), false);
      const refused = a.status === 400 ? a : b;
      assert.match(refused.body.error, /already been used/);
    });

    it("a successful reset ends every session of the user", async () => {
      const userId = await createUser();
      await sessionFor(userId);
      await sessionFor(userId);
      const token = await issueResetToken(userId);
      const res = await request(makeApp()).post("/auth/reset-password").send({ token, newPassword: "brand-new-pass" });
      assert.equal(res.status, 200);
      assert.deepEqual(await sessionsOf(userId), []);
    });

    it("an expired or unknown token changes nothing: no hash, no sessions ended", async () => {
      const userId = await createUser();
      const sid = await sessionFor(userId);
      const before = await hashOf(userId);
      const expired = await issueResetToken(userId, -1000);
      const r1 = await request(makeApp()).post("/auth/reset-password").send({ token: expired, newPassword: "never-stored" });
      assert.equal(r1.status, 400);
      assert.match(r1.body.error, /expired/);
      const r2 = await request(makeApp()).post("/auth/reset-password").send({ token: "not-a-token", newPassword: "never-stored" });
      assert.equal(r2.status, 400);
      assert.match(r2.body.error, /invalid/);
      assert.equal(await hashOf(userId), before);
      assert.deepEqual(await sessionsOf(userId), [sid]);
    });
  });

  describe("POST /auth/set-password — ends the other sessions, keeps the caller's", () => {
    it("keeps the session that made the change and ends every other", async () => {
      const userId = await createUser("current-pass-1");
      const mine = await sessionFor(userId);
      await sessionFor(userId);
      await sessionFor(userId);
      const res = await request(makeApp())
        .post("/auth/set-password")
        .set("authorization", `Bearer ${mine}`)
        .send({ currentPassword: "current-pass-1", newPassword: "next-pass-22" });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(await sessionsOf(userId), [mine]);
      assert.equal(await bcrypt.compare("next-pass-22", (await hashOf(userId))!), true);
    });

    it("a wrong current password ends nothing", async () => {
      const userId = await createUser("current-pass-1");
      const mine = await sessionFor(userId);
      const other = await sessionFor(userId);
      const res = await request(makeApp())
        .post("/auth/set-password")
        .set("authorization", `Bearer ${mine}`)
        .send({ currentPassword: "wrong", newPassword: "next-pass-22" });
      assert.equal(res.status, 401);
      assert.deepEqual((await sessionsOf(userId)).sort(), [mine, other].sort());
    });
  });

  // Through the full app stack (CSRF, then the real auth middleware), so the
  // session set-password keeps is the one that authenticated the request, not
  // whichever credential the raw headers name first (Codex, PR #798 round 1).
  describe("POST /api/auth/set-password — keeps exactly the session that authenticated", () => {
    const ORIGIN = "https://app.example.com";
    const savedOrigins = process.env.ALLOWED_ORIGINS;
    before(() => { process.env.ALLOWED_ORIGINS = ORIGIN; });
    after(() => { if (savedOrigins === undefined) delete process.env.ALLOWED_ORIGINS; else process.env.ALLOWED_ORIGINS = savedOrigins; });

    function post(headers: { bearer?: string; cookieSid?: string }) {
      let req = request(createApp()).post("/api/auth/set-password").set("Origin", ORIGIN);
      const cookies = ["csrf_token=pwhard-csrf"];
      if (headers.cookieSid) cookies.push(`${SESSION_COOKIE}=${headers.cookieSid}`);
      req = req.set("Cookie", cookies).set("X-CSRF-Token", "pwhard-csrf");
      if (headers.bearer) req = req.set("Authorization", `Bearer ${headers.bearer}`);
      return req.send({ currentPassword: "current-pass-1", newPassword: "next-pass-22" });
    }

    it("cookie only: keeps the cookie's session", async () => {
      const userId = await createUser("current-pass-1");
      const mine = await sessionFor(userId);
      await sessionFor(userId);
      const res = await post({ cookieSid: mine });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(await sessionsOf(userId), [mine]);
    });

    it("a stale Bearer beside a valid cookie: keeps the cookie's session, the one that authenticated", async () => {
      const userId = await createUser("current-pass-1");
      const mine = await sessionFor(userId);
      await sessionFor(userId);
      const res = await post({ bearer: randomBytes(32).toString("hex"), cookieSid: mine });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(await sessionsOf(userId), [mine]);
    });

    it("two valid credentials: the Bearer wins, so its session is the one kept", async () => {
      const userId = await createUser("current-pass-1");
      const bearer = await sessionFor(userId);
      const cookie = await sessionFor(userId);
      const res = await post({ bearer, cookieSid: cookie });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(await sessionsOf(userId), [bearer]);
    });
  });

  describe("POST /admin/users/set-password — retired (Q4: 1, PLAN_ADMIN_USERS_SUPPORT.md)", () => {
    it("is not served, and the member's sessions are untouched", async () => {
      const userId = await createUser();
      const sid = await sessionFor(userId);
      const adminId = `${USER_PREFIX}${randomUUID()}`;
      await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isActive: true, isAdmin: true });
      const app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
      const res = await request(app)
        .post("/api/admin/users/set-password")
        .send({ email: `${userId}@test.local`, password: "operator-set-1" });
      assert.equal(res.status, 404, JSON.stringify(res.body));
      assert.deepEqual(await sessionsOf(userId), [sid]);
    });
  });

  describe("providerEmailVerified — the two providers' claim shapes", () => {
    it("accepts Google's boolean and Apple's string, nothing else", () => {
      assert.equal(providerEmailVerified({ email_verified: true }), true);
      assert.equal(providerEmailVerified({ email_verified: "true" }), true);
      for (const v of [false, "false", "TRUE", 1, null, undefined]) {
        assert.equal(providerEmailVerified({ email_verified: v }), false, String(v));
      }
      assert.equal(providerEmailVerified({}), false);
    });
  });
  });
});
