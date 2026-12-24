/**
 * Security regression tests for the local-auth surface (PR-1 auth hardening).
 *
 *   C4 — brute-force / credential-stuffing throttles on login (per-IP and
 *        per-email) and signup spam throttle on register.
 *   C8 — password reset invalidates ALL of a user's sessions, including legacy
 *        rows whose id lives only in the jsonb blob (no `userId` column), via a
 *        single DB-side delete rather than a full-table scan.
 *   C7 — admin set-password enforces an 8-char minimum (was 6).
 *
 * (The dev-admin-login backdoor, C1, is now hardened fail-closed — see
 * `localAuth.devAdminLogin.security.test.ts` and `lib/devAdminLogin.ts`.)
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";

import { db } from "@workspace/db";
import {
  usersTable,
  sessionsTable,
  passwordResetTokensTable,
  rateLimitCountersTable,
} from "@workspace/db/schema";
import { like, sql, inArray, eq } from "drizzle-orm";

import localAuthRouter from "../routes/localAuth.js";
import adminRouter from "../routes/admin.js";
import { createSession, SESSION_TTL, type SessionData } from "../lib/auth.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "tsec_la_";

// Plain app with NO auto-IP injection — these tests control CF-Connecting-IP
// explicitly to exercise the per-IP vs per-email limiter behaviour.
function plainApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(localAuthRouter);
  return app;
}

async function cleanup() {
  await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE 'rl|auth.local-login|%'`);
  await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE 'rl|auth.register|%'`);
  await db.delete(passwordResetTokensTable).where(like(passwordResetTokensTable.userId, `${PREFIX}%`));
  await db.delete(sessionsTable).where(like(sessionsTable.sid, `tsec-%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("local sign-in security", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("localAuth.security", () => {
  before(cleanup);
  after(cleanup);

  describe("C4: login/register throttling", () => {
    it("throttles local-login per IP after the limit", async () => {
      const app = plainApp();
      const ip = "203.0.113.7";
      let throttled = false;
      // Vary the email each attempt so the per-email limiter never fires first —
      // isolate the per-IP limiter.
      for (let i = 0; i < 13; i++) {
        const res = await request(app)
          .post("/auth/local-login")
          .set("CF-Connecting-IP", ip)
          .send({ email: `${PREFIX}ip${i}@nope.test`, password: "long-enough-pw" });
        if (res.status === 429) { throttled = true; break; }
      }
      assert.ok(throttled, "expected a 429 after exceeding the per-IP login limit");
    });

    // Q5 (Issue #1043): only FAILED password sign-ins count toward the per-address limit.
    it("lets many people on one shared address sign in: a correct password does not use up the per-address allowance", async () => {
      const app = plainApp();
      const ip = "203.0.113.21";
      const ids: string[] = [];
      try {
        for (let i = 0; i < 15; i++) {
          const id = `${PREFIX}shared${i}_${randomUUID().slice(0, 8)}`;
          ids.push(id);
          await db.insert(usersTable).values({ id, email: `${id}@nope.test`, passwordHash: await bcrypt.hash("right-password-x", 4), isActive: true });
        }
        for (const id of ids) {
          const res = await request(app).post("/auth/local-login").set("CF-Connecting-IP", ip)
            .send({ email: `${id}@nope.test`, password: "right-password-x" });
          assert.equal(res.status, 200, `sign-in ${id} from the shared address: ${res.status} ${JSON.stringify(res.body)}`);
        }
      } finally {
        if (ids.length) await db.delete(sessionsTable).where(inArray(sessionsTable.userId, ids));
      }
    });

    it("still caps wrong passwords from one address at the limit, and a right one does not reopen it", async () => {
      const app = plainApp();
      const ip = "203.0.113.22";
      const id = `${PREFIX}capped_${randomUUID().slice(0, 8)}`;
      await db.insert(usersTable).values({ id, email: `${id}@nope.test`, passwordHash: await bcrypt.hash("right-password-x", 4), isActive: true });
      try {
        // Ten wrong guesses (each a distinct email, so the per-email limit never fires) are refused as wrong.
        for (let i = 0; i < 10; i++) {
          const res = await request(app).post("/auth/local-login").set("CF-Connecting-IP", ip)
            .send({ email: `${PREFIX}guess${i}_${ip}@nope.test`, password: "wrong-password-x" });
          assert.equal(res.status, 401, `guess ${i + 1}`);
        }
        // The eleventh attempt from that address is refused before any password is checked, right or wrong.
        const wrong = await request(app).post("/auth/local-login").set("CF-Connecting-IP", ip)
          .send({ email: `${PREFIX}guess10_${ip}@nope.test`, password: "wrong-password-x" });
        assert.equal(wrong.status, 429);
        const right = await request(app).post("/auth/local-login").set("CF-Connecting-IP", ip)
          .send({ email: `${id}@nope.test`, password: "right-password-x" });
        assert.equal(right.status, 429, "past the limit, even a right password waits");
      } finally {
        await db.delete(sessionsTable).where(eq(sessionsTable.userId, id));
      }
    });

    it("throttles local-login per email across many IPs", async () => {
      const app = plainApp();
      const email = `${PREFIX}target@nope.test`;
      let throttled = false;
      for (let i = 0; i < 34; i++) {
        const res = await request(app)
          .post("/auth/local-login")
          .set("CF-Connecting-IP", `198.51.100.${i}`) // distinct IP each time
          .send({ email, password: "long-enough-pw" });
        if (res.status === 429) { throttled = true; break; }
      }
      assert.ok(throttled, "expected a 429 after exceeding the per-email login limit");
    });

    it("throttles register per IP after the limit", async () => {
      const app = plainApp();
      const ip = "203.0.113.9";
      let throttled = false;
      for (let i = 0; i < 13; i++) {
        const res = await request(app)
          .post("/auth/register")
          .set("CF-Connecting-IP", ip)
          .send({ email: `${PREFIX}reg${i}@nope.test`, password: "long-enough-pw", displayName: "Alex", firstName: "Alex", lastName: "Franklin" });
        if (res.status === 429) { throttled = true; break; }
      }
      assert.ok(throttled, "expected a 429 after exceeding the per-IP register limit");
    });
  });

  // Issue #1715: the API also answers on Replit's own address with no Cloudflare
  // in front, where a caller writes CF-Connecting-IP themselves. A request whose
  // connecting peer (the right-hand X-Forwarded-For entry the platform appends)
  // is not a Cloudflare address is counted by that peer, whatever the header says.
  describe("Issue #1715: per-address limits hold around Cloudflare", () => {
    const AROUND = "192.0.2.77"; // a non-Cloudflare peer (TEST-NET-1)
    const CLOUDFLARE_PEER = "173.245.48.5"; // inside Cloudflare's 173.245.48.0/20

    it("wrong sign-ins with a new CF-Connecting-IP each time still fill the per-address limit", async () => {
      const app = plainApp();
      const statuses: number[] = [];
      for (let i = 0; i < 13; i++) {
        const res = await request(app)
          .post("/auth/local-login")
          .set("X-Forwarded-For", `${AROUND}, 34.117.33.233, 35.191.4.4`)
          .set("CF-Connecting-IP", `198.51.100.${100 + i}`)
          .send({ email: `${PREFIX}around${i}@nope.test`, password: "long-enough-pw" });
        statuses.push(res.status);
      }
      assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401), statuses.join(","));
      assert.deepEqual(statuses.slice(10), [429, 429, 429], statuses.join(","));
    });

    it("a caller's own X-Forwarded-For entries to the left of the platform's are not read either", async () => {
      const app = plainApp();
      let throttled = false;
      for (let i = 0; i < 13; i++) {
        const res = await request(app)
          .post("/auth/register")
          .set("X-Forwarded-For", `198.51.100.${150 + i}, ${CLOUDFLARE_PEER}, 192.0.2.78`)
          .set("CF-Connecting-IP", `198.51.100.${150 + i}`)
          .send({ email: `${PREFIX}aroundreg${i}@nope.test`, password: "long-enough-pw", displayName: "Alex", firstName: "Alex", lastName: "Franklin" });
        if (res.status === 429) { throttled = true; break; }
      }
      assert.ok(throttled, "sign-ups around Cloudflare must hit the per-address limit");
    });

    it("through Cloudflare, visitors sharing Cloudflare's address are still counted apart", async () => {
      const app = plainApp();
      for (let i = 0; i < 13; i++) {
        const res = await request(app)
          .post("/auth/local-login")
          .set("X-Forwarded-For", `10.1.2.3, ${CLOUDFLARE_PEER}, 34.111.179.208, 35.191.4.4, 10.0.0.9`)
          .set("CF-Connecting-IP", `198.51.100.${200 + i}`)
          .send({ email: `${PREFIX}viacf${i}@nope.test`, password: "long-enough-pw" });
        assert.equal(res.status, 401, `visitor ${i + 1} through Cloudflare is not throttled by the others`);
      }
    });
  });

  describe("C8: password reset invalidates every session", () => {
    it("deletes both userId-column sessions and legacy jsonb-only sessions", async () => {
      const app = plainApp();
      const id = `${PREFIX}${randomUUID()}`;
      const email = `${id}@nope.test`;
      await db.insert(usersTable).values({
        id,
        email,
        passwordHash: await bcrypt.hash("old-password-x", 4),
        isActive: true,
      });

      // Modern session — userId column populated.
      const modernSid = await createSession({ user: { id } as SessionData["user"], access_token: "" }, id);
      // Legacy session — userId column NULL, id only in the jsonb blob.
      const legacySid = `tsec-legacy-${randomUUID().replace(/-/g, "")}`;
      await db.insert(sessionsTable).values({
        sid: legacySid,
        sess: { user: { id }, access_token: "" } as unknown as Record<string, unknown>,
        expire: new Date(Date.now() + SESSION_TTL),
        userId: null,
      });

      const rawToken = randomUUID().replace(/-/g, "");
      const tokenHash = createHash("sha256").update(rawToken).digest("hex");
      await db.insert(passwordResetTokensTable).values({
        userId: id,
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      });

      const res = await request(app)
        .post("/auth/reset-password")
        .send({ token: rawToken, newPassword: "brand-new-password-1" });
      assert.equal(res.status, 200);

      const remaining = await db
        .select({ sid: sessionsTable.sid })
        .from(sessionsTable)
        .where(inArray(sessionsTable.sid, [modernSid, legacySid]));
      assert.equal(remaining.length, 0, "both modern and legacy sessions must be invalidated");
    });
  });

  describe("C7 retired: an admin cannot set a member's password (Q4: 1, PLAN_ADMIN_USERS_SUPPORT.md)", () => {
    let adminId: string;
    before(async () => {
      adminId = `${PREFIX}${randomUUID()}`;
      await db.insert(usersTable).values({ id: adminId, email: `${adminId}@nope.test`, isActive: true, isAdmin: true });
    });

    it("the route is gone and the member's password is unchanged", async () => {
      const app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
      const id = `${PREFIX}${randomUUID()}`;
      const email = `${id}@nope.test`;
      await db.insert(usersTable).values({ id, email, passwordHash: await bcrypt.hash("old-password-x", 4), isActive: true });

      const res = await request(app).post("/api/admin/users/set-password").send({ email, password: "fresh-password-9" });
      assert.equal(res.status, 404);

      const [row] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, id));
      assert.equal(await bcrypt.compare("old-password-x", row!.passwordHash!), true, "the old password still verifies");
    });
  });
  });
});
