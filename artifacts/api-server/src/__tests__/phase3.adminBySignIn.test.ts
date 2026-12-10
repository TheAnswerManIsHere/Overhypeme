/**
 * Launch Phase 3, increment 3 (#770; plan docs/plans/PLAN_PHASE3_DATA_ENVIRONMENTS.md
 * §3, "admin access is proven the normal way"): on a database built from the
 * schema baseline, an account made through the ordinary sign-up reaches the
 * admin console once it holds the admin tick — and not before. No seeded
 * admin row, no dev-admin login: the path a freshly reset production offers.
 *
 * Since launch Phase 18 (Q38: 1) the tick is the only grant, set on the
 * database by whoever operates it; ADMIN_USER_IDS grants nothing, and the
 * sign-up itself needs an invite.
 */

import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { eq } from "drizzle-orm";

import { db, usersTable } from "@workspace/db";
import { seedInvitesTable } from "@workspace/db/schema";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import localAuthRouter from "../routes/localAuth.js";
import adminRouter from "../routes/admin.js";
import { INVITE_COOKIE } from "../lib/seedInvites.js";

const email = `t_p3signin_${randomUUID()}@test.local`;
const priorAdminIds = process.env.ADMIN_USER_IDS;
const inviteToken = randomBytes(32).toString("hex");

function makeApp() {
  const app = express();
  app.use((req, _res, next) => {
    req.headers["cf-connecting-ip"] ??= `172.31.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
    next();
  });
  app.use(express.json());
  // The invite cookie the sign-up consumes (launch Phase 18).
  app.use((req, _res, next) => {
    req.cookies = { [INVITE_COOKIE]: inviteToken };
    next();
  });
  app.use(authMiddleware);
  app.use(localAuthRouter);
  app.use(adminRouter);
  return app;
}

describe("admin by the ordinary sign-in", () => {
  after(async () => {
    if (priorAdminIds === undefined) delete process.env.ADMIN_USER_IDS;
    else process.env.ADMIN_USER_IDS = priorAdminIds;
    await db.delete(seedInvitesTable).where(eq(seedInvitesTable.tokenHash, createHash("sha256").update(inviteToken).digest("hex")));
    await db.delete(usersTable).where(eq(usersTable.email, email));
  });

  it("an account made by sign-up reaches the admin console through the admin tick, and not through ADMIN_USER_IDS", async () => {
    const now = new Date();
    await db.insert(seedInvitesTable).values({
      email, tokenHash: createHash("sha256").update(inviteToken).digest("hex"), status: "sent", sentAt: now,
      expiresAt: new Date(now.getTime() + 86_400_000), blockToken: randomUUID().replace(/-/g, ""),
    });
    const app = makeApp();
    const signup = await request(app).post("/auth/register").send({
      email,
      password: "a-long-enough-password",
      displayName: "Phase Three",
      firstName: "Phase",
      lastName: "Three",
      pronouns: "they/them",
    });
    assert.equal(signup.status, 201, JSON.stringify(signup.body));
    const id = (signup.body.user as { id: string }).id;
    // The session the sign-up set, carried as the bearer form the middleware also
    // accepts: the cookie is Secure, and this harness speaks plain HTTP.
    const raw = signup.headers["set-cookie"];
    const cookies: string[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const sid = /^sid=([^;]+)/.exec(cookies.find((c) => c.startsWith("sid=")) ?? "")?.[1];
    assert.ok(sid, "the sign-up set a session");
    const asUser = () => request(app).get("/admin/config").set("authorization", `Bearer ${sid}`);

    const before = await asUser();
    assert.equal(before.status, 403, "a new account is not an admin");

    process.env.ADMIN_USER_IDS = [priorAdminIds, id].filter(Boolean).join(",");
    assert.equal((await asUser()).status, 403, "the id list grants nothing (Q38: 1)");

    await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, id));
    const granted = await asUser();
    assert.equal(granted.status, 200, JSON.stringify(granted.body));
  });
});
