/**
 * @purpose Admin → Users as a support desk, increment 1 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md): search lists no one until something is typed and then matches every identifying field from the first character, wildcards literal, paged so every match appears exactly once; the single-member read; the response boundary (no admin member response carries a credential, its hash, the set-up draft or a session, at any depth); and the member history — one row per operator action naming the actor and the member, written in the change's own transaction so a failed record fails the change.
 * @subsystem accounts-auth
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { and, desc, eq, like, or } from "drizzle-orm";

import { db } from "@workspace/db";
import { adminActionsTable, membershipEntitlementsTable, membershipHistoryTable, usersTable } from "@workspace/db/schema";

import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminRouter from "../routes/admin.js";
import ageCorrectionRouter from "../routes/ageCorrection.js";
import accountSuspensionRouter from "../routes/accountSuspension.js";
import accountDeletionRouter from "../routes/accountDeletion.js";
import adminMemberSupportRouter from "../routes/adminMemberSupport.js";
import { createSession, type SessionData } from "../lib/auth.js";
/**
 * Keys no admin response may carry, at any depth: a credential, a credential's
 * hash or an in-flight secret. `sess` and `sid` are a session's blob and id.
 */
const ADMIN_FORBIDDEN_KEYS = ["passwordHash", "password_hash", "onboardingDraft", "onboarding_draft", "sess", "sid", "tokenHash", "token_hash"] as const;
import { acceptAccountDeletion } from "../lib/accountDeletion.js";
import { recordMemberAction, scrubMemberActionsAtPurge } from "../lib/memberAudit.js";

const RUN = randomUUID().slice(0, 8);
const PREFIX = `tams-${RUN}-`;
let n = 0;

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(adminRouter);
  app.use(ageCorrectionRouter);
  app.use(accountSuspensionRouter);
  app.use(accountDeletionRouter);
  app.use(adminMemberSupportRouter);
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
    passwordHash: "$2a$04$not-a-real-hash-but-a-secret",
    onboardingDraft: { secret: "draft" },
    ...values,
  } as typeof usersTable.$inferInsert);
  return id;
}

async function sidFor(id: string): Promise<string> {
  return createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
}

/** Every path in `body` whose key is forbidden. */
function forbiddenPaths(body: unknown, path = "$"): string[] {
  if (Array.isArray(body)) return body.flatMap((v, i) => forbiddenPaths(v, `${path}[${i}]`));
  if (body && typeof body === "object") {
    return Object.entries(body as Record<string, unknown>).flatMap(([k, v]) => [
      ...((ADMIN_FORBIDDEN_KEYS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
      ...forbiddenPaths(v, `${path}.${k}`),
    ]);
  }
  return [];
}

const actionsAbout = (memberId: string) =>
  db.select().from(adminActionsTable).where(eq(adminActionsTable.subjectMemberId, memberId)).orderBy(desc(adminActionsTable.id));

let app: Express;
let admin: string;
let adminSid: string;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("adminMemberSupport", () => {
before(async () => {
  app = makeApp();
  admin = await member({ isAdmin: true, displayName: `Admin ${RUN}` });
  adminSid = await sidFor(admin);
});

after(async () => {
  const ids = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((r) => r.id);
  for (const id of ids) {
    await db.delete(adminActionsTable).where(or(eq(adminActionsTable.subjectMemberId, id), eq(adminActionsTable.actorId, id)));
  }
  // grant-lifetime writes membership history and an entitlement for the member.
  await db.delete(membershipHistoryTable).where(or(like(membershipHistoryTable.userId, `${PREFIX}%`), like(membershipHistoryTable.performedByAdminId, `${PREFIX}%`)));
  await db.delete(membershipEntitlementsTable).where(like(membershipEntitlementsTable.userId, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
});

const asAdmin = (req: request.Test) => req.set("authorization", `Bearer ${adminSid}`);

describe("search", () => {
  it("a blank search lists no one", async () => {
    for (const q of ["", "   "]) {
      const res = await asAdmin(request(app).get(`/admin/users?search=${encodeURIComponent(q)}`));
      assert.equal(res.status, 200, res.text);
      assert.deepEqual({ users: res.body.users, total: res.body.total }, { users: [], total: 0 });
    }
    const none = await asAdmin(request(app).get("/admin/users"));
    assert.deepEqual(none.body.users, []);
  });

  it("matches every identifying field from its first character, case-insensitively", async () => {
    const tag = `z${RUN}`;
    const id = await member({
      email: `${tag}mail@test.local`,
      pendingEmail: `${tag}pend@test.local`,
      displayName: `${tag}Display`,
      firstName: `${tag}First`,
      lastName: `${tag}Last`,
      handle: `${tag}handle`,
      stripeCustomerId: `cus_${tag}stripe`,
    });
    const probes = [`${tag}mail`, `${tag}PEND`, `${tag}display`, `${tag}first`, `${tag}last`, `@${tag}handle`, `${tag}handle`, `cus_${tag}stripe`, id, tag.slice(0, 1) + RUN.slice(0, 3)];
    for (const q of probes) {
      const res = await asAdmin(request(app).get(`/admin/users?search=${encodeURIComponent(q)}`));
      assert.equal(res.status, 200, res.text);
      assert.ok(res.body.users.some((u: { id: string }) => u.id === id), `"${q}" finds the member`);
    }
  });

  it("treats % and _ as the characters they are", async () => {
    const lit = await member({ displayName: `pct${RUN}%_x` });
    const other = await member({ displayName: `pct${RUN}ab` });
    const res = await asAdmin(request(app).get(`/admin/users?search=${encodeURIComponent(`pct${RUN}%_`)}`));
    const found = res.body.users.map((u: { id: string }) => u.id);
    assert.ok(found.includes(lit));
    assert.ok(!found.includes(other), "a wildcard is not a wildcard");
  });

  it("finds a suspended member and one whose deletion is pending, and says so", async () => {
    const suspended = await member({ displayName: `state${RUN}a`, suspendedAt: new Date(), suspendedReason: "test" });
    const leaving = await member({ displayName: `state${RUN}b` });
    await acceptAccountDeletion(leaving, { requestedBy: "self", kick: false });
    const res = await asAdmin(request(app).get(`/admin/users?search=state${RUN}`));
    const byId = new Map((res.body.users as Array<{ id: string; deletionPending: boolean; suspendedAt: string | null }>).map((u) => [u.id, u]));
    assert.ok(byId.get(suspended)?.suspendedAt, "the suspended member is listed");
    assert.equal(byId.get(leaving)?.deletionPending, true, "the leaving member is listed and tagged");
  });

  it("pages so every match appears exactly once", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await member({ displayName: `page${RUN}` }));
    const seen: string[] = [];
    let offset = 0;
    let total = -1;
    for (;;) {
      const res = await asAdmin(request(app).get(`/admin/users?search=page${RUN}&limit=3&offset=${offset}`));
      assert.equal(res.status, 200, res.text);
      total = res.body.total;
      seen.push(...res.body.users.map((u: { id: string }) => u.id));
      if (res.body.users.length < 3) break;
      offset += 3;
    }
    assert.equal(total, 7);
    assert.deepEqual([...seen].sort(), [...ids].sort());
  });
});

describe("the single-member read", () => {
  it("returns the member through the admin view, and 404 for no one", async () => {
    const id = await member({ displayName: `read${RUN}` });
    const res = await asAdmin(request(app).get(`/admin/users/${id}`));
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.user.id, id);
    assert.equal(res.body.user.hasPassword, true);
    const missing = await asAdmin(request(app).get(`/admin/users/${PREFIX}nobody`));
    assert.equal(missing.status, 404);
  });

  it("is refused to a member who is not an admin", async () => {
    const plain = await member();
    const res = await request(app).get(`/admin/users/${plain}`).set("authorization", `Bearer ${await sidFor(plain)}`);
    assert.equal(res.status, 403);
  });
});

describe("the response boundary", () => {
  it("no admin member response carries a credential, its hash, the set-up draft or a session", async () => {
    // A pending change of address, so the verification send has somewhere to go.
    const id = await member({ displayName: `bound${RUN}`, handle: `bound${RUN}`, pendingEmail: `bound-new-${RUN}@test.local` });
    await sidFor(id); // a live session, so the export has one to leave out
    const responses: Array<[string, request.Response]> = [
      ["search", await asAdmin(request(app).get(`/admin/users?search=bound${RUN}`))],
      ["read", await asAdmin(request(app).get(`/admin/users/${id}`))],
      ["administrators", await asAdmin(request(app).get("/admin/administrators"))],
      ["membership", await asAdmin(request(app).get(`/admin/users/${id}/membership`))],
      ["spend", await asAdmin(request(app).get(`/admin/users/${id}/spend`))],
      ["data export", await asAdmin(request(app).get(`/admin/users/${id}/data-export`))],
      ["deletions", await asAdmin(request(app).get("/admin/account-deletions"))],
      ["edit", await asAdmin(request(app).patch(`/admin/users/${id}`).send({ displayName: `bound${RUN} edited` }))],
      ["verify email", await asAdmin(request(app).post(`/admin/users/${id}/verify-email`).send({}))],
      ["grant lifetime", await asAdmin(request(app).post(`/admin/users/${id}/grant-lifetime`).send({ reason: "test" }))],
      ["correct date of birth", await asAdmin(request(app).post(`/admin/users/${id}/correct-date-of-birth`).send({ dateOfBirth: "1985-02-03" }))],
      // Increment 3: the Account, Sign-in, and Email and support reads, every
      // named list, and the sign-in and email tools, sessions and all.
      ["account", await asAdmin(request(app).get(`/admin/users/${id}/account`))],
      ["sign-in", await asAdmin(request(app).get(`/admin/users/${id}/sign-in`))],
      ["email", await asAdmin(request(app).get(`/admin/users/${id}/email`))],
      // Increment 4: the Content and safety read and its lists.
      ["content", await asAdmin(request(app).get(`/admin/users/${id}/content`))],
      ...await Promise.all(["handles", "legal", "identities", "sessions", "choice-history", "contact-requests", "history",
        "pictures", "uploads", "overhypes", "attempts", "reports-about", "reports-by", "strikes", "quarantines", "cases"].map(async (list) =>
        [`list ${list}`, await asAdmin(request(app).get(`/admin/users/${id}/lists/${list}`))] as [string, request.Response])),
      ["send verification", await asAdmin(request(app).post(`/admin/users/${id}/send-verification`).send({ }))],
      ["send reset", await asAdmin(request(app).post(`/admin/users/${id}/send-password-reset`).send({}))],
      ["clear throttle", await asAdmin(request(app).post(`/admin/users/${id}/clear-sign-in-throttle`).send({}))],
      ["sign out everywhere", await asAdmin(request(app).post(`/admin/users/${id}/sign-out-everywhere`).send({}))],
    ];
    for (const [name, res] of responses) {
      assert.ok(res.status < 400, `${name}: ${res.status} ${res.text.slice(0, 300)}`);
      assert.deepEqual(forbiddenPaths(res.body), [], `${name} carries a forbidden key`);
    }
    const exported = responses.find(([name]) => name === "data export")![1].body;
    assert.ok(exported.sessions.length >= 1, "the export lists the session");
    assert.deepEqual(Object.keys(exported.sessions[0]), ["expire"], "a session is exported as its expiry alone");
  });
});

describe("member history", () => {
  it("an edit records one row with the actor and each changed field's before and after", async () => {
    const id = await member({ displayName: "Old Name" });
    const res = await asAdmin(request(app).patch(`/admin/users/${id}`).send({ displayName: "New Name", pronouns: undefined }));
    assert.equal(res.status, 200, res.text);
    const rows = await actionsAbout(id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.action, "member_edit");
    assert.equal(rows[0]!.actorId, admin);
    assert.deepEqual((rows[0]!.detail as { changes: unknown }).changes, { displayName: { from: "Old Name", to: "New Name" } }, "an unchanged field is not recorded");

    const noop = await asAdmin(request(app).patch(`/admin/users/${id}`).send({ displayName: "New Name" }));
    assert.equal(noop.status, 200);
    assert.equal((await actionsAbout(id)).length, 1, "an edit that changes nothing records nothing");
  });

  it("verify-email, a date-of-birth correction, suspend and unsuspend each record one row naming the actor", async () => {
    const id = await member({ emailVerifiedAt: null });
    const steps: Array<[string, () => request.Test]> = [
      ["member_email_verified", () => asAdmin(request(app).post(`/admin/users/${id}/verify-email`).send({}))],
      ["member_date_of_birth_corrected", () => asAdmin(request(app).post(`/admin/users/${id}/correct-date-of-birth`).send({ dateOfBirth: "1980-05-06" }))],
      ["member_suspended", () => asAdmin(request(app).post(`/admin/users/${id}/suspend`).send({ reason: "support test" }))],
      ["member_unsuspended", () => asAdmin(request(app).post(`/admin/users/${id}/unsuspend`).send({}))],
    ];
    for (const [action, step] of steps) {
      const res = await step();
      assert.equal(res.status, 200, `${action}: ${res.text}`);
      const [latest] = await actionsAbout(id);
      assert.equal(latest?.action, action);
      assert.equal(latest?.actorId, admin);
    }
    assert.equal((await actionsAbout(id)).length, steps.length, "one row per operation");

    const again = await asAdmin(request(app).post(`/admin/users/${id}/verify-email`).send({}));
    assert.equal(again.status, 200);
    assert.equal((await actionsAbout(id)).length, steps.length, "verifying an already-verified address records nothing and keeps its date");
  });

  it("an admin keeping an account on its owner's behalf records it", async () => {
    const id = await member();
    await acceptAccountDeletion(id, { requestedBy: "self", kick: false });
    const res = await asAdmin(request(app).post(`/admin/users/${id}/deletion/cancel`).send({}));
    assert.equal(res.status, 200, res.text);
    const [latest] = await actionsAbout(id);
    assert.equal(latest?.action, "member_deletion_cancelled");
    assert.equal(latest?.actorId, admin);
  });

  it("a record that cannot be written fails the change it records", async () => {
    const id = await member({ firstName: "Kept" });
    await assert.rejects(db.transaction(async (tx) => {
      await tx.update(usersTable).set({ firstName: "Lost" }).where(eq(usersTable.id, id));
      await recordMemberAction(tx, { memberId: id, actorId: `${PREFIX}no-such-actor`, action: "member_edit", detail: {} });
    }));
    const [row] = await db.select({ firstName: usersTable.firstName }).from(usersTable).where(eq(usersTable.id, id));
    assert.equal(row?.firstName, "Kept", "the change rolled back with its record");
  });

  it("the purge keeps who acted, the action and the changed field names, and nothing about the member", async () => {
    const id = await member({ firstName: "Personal" });
    await db.transaction((tx) => recordMemberAction(tx, {
      memberId: id, actorId: admin, action: "member_edit", detail: { changes: { firstName: { from: "Personal", to: "Value" }, email: { from: "a@b", to: "c@d" } } },
    }));
    await db.transaction((tx) => recordMemberAction(tx, { memberId: id, actorId: admin, action: "member_suspended", detail: { reason: "personal reason" } }));
    const scrubbed = await db.transaction((tx) => scrubMemberActionsAtPurge(tx, id));
    assert.equal(scrubbed, 2);
    assert.equal((await actionsAbout(id)).length, 0, "no row names the member");
    const rows = await db.select().from(adminActionsTable)
      .where(and(eq(adminActionsTable.actorId, admin), or(eq(adminActionsTable.action, "member_edit"), eq(adminActionsTable.action, "member_suspended"))))
      .orderBy(desc(adminActionsTable.id)).limit(2);
    const byAction = new Map(rows.map((r) => [r.action, r.detail]));
    assert.deepEqual(byAction.get("member_edit"), { fields: ["email", "firstName"], memberPurged: true });
    assert.deepEqual(byAction.get("member_suspended"), { fields: [], memberPurged: true });
    assert.equal(await db.transaction((tx) => scrubMemberActionsAtPurge(tx, id)), 0, "a re-run finds nothing");
  });
});

describe("retired routes", () => {
  it("Add User and setting a member's password from the console are gone", async () => {
    const id = await member();
    const add = await asAdmin(request(app).post("/admin/users").send({ email: `${PREFIX}new@test.local`, displayName: "New" }));
    assert.equal(add.status, 404);
    const setPw = await asAdmin(request(app).post("/admin/users/set-password").send({ userId: id, password: "a-new-password-1234" }));
    assert.equal(setPw.status, 404);
  });
});
});
