/**
 * @purpose Sign in as a member (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 5), through the real app stack: the ask, replaced by a newer one and refused for an administrator by each recognition path or a member whose deletion is requested; the Allow link, where opening changes nothing and submitting once approves, and a used, expired, replaced or unknown token is refused alike; the start, only under the asking admin's own live approval; the confirmation that parks the admin's session; rule 1 (a support credential is the member with no admin standing, and an invalid, ended or expired one is refused beside a valid admin cookie or Bearer); rule 2 (every route off the allow-list refused, early-mounted token endpoints, action GETs and mixed case included); rule 3 (every allow-listed route answers a real member's read and changes no row under conditional-write fixtures); rule 4 (each ending condition ends it on the next request, a start racing a stop never goes live); rule 5; rule 6 (no session, no sign-in fact); restoration (the parked session authenticates nothing by the ordinary path, Exit restores once, a second tab's write after Exit is refused and never lands on the operator, a start whose credential never arrives leaves the operator signed in, an end by time or Stop serves nothing as the operator before Exit, signing the operator out everywhere or removing their admin destroys the restoration); History's entries; and the purge's removal.
 * @subsystem accounts-auth
 */
import { describe, it, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { eq, inArray, like, or, sql } from "drizzle-orm";
import express, { type Express } from "express";
import { authMiddleware } from "../middlewares/authMiddleware.js";

import { db } from "@workspace/db";
import {
  accountDeletionRequestsTable,
  asyncJobsTable,
  activityFeedTable,
  adminActionsTable,
  emailListChoicesTable,
  factsTable,
  imagePromptAttemptsTable,
  imageProvenanceTable,
  uploadImageMetadataTable,
  overhypesTable,
  sessionsTable,
  userAiImagesTable,
  supportAccessGrantsTable as grants,
  supportViewingsTable as viewings,
  usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import { createApp } from "../app.js";
import { createSession, revokeUserSessions, type SessionData } from "../lib/auth.js";
import { hashToken, removeSupportAccessAtPurge } from "../lib/supportViewing.js";
import { buildSupportAccessRequestEmail } from "../lib/supportAccessEmails.js";
import { buildPasswordResetEmail } from "../lib/email.js";
import { SUPPORT_ALLOW_LIST } from "../middlewares/supportGate.js";
import { MEMBER_LISTS } from "../lib/adminMemberSupport.js";
import { withCast } from "./helpers/gagCast.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const RUN = randomUUID().slice(0, 8);
const PREFIX = `tsv-${RUN}-`;
let n = 0;
const factIds: number[] = [];
const jobIds: number[] = [];
const H = "x-support-viewing";

let app: Express;

async function account(values: Partial<typeof usersTable.$inferInsert> = {}): Promise<string> {
  const id = `${PREFIX}${n++}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", ...values,
  } as typeof usersTable.$inferInsert);
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  return id;
}

async function sidFor(id: string): Promise<string> {
  return createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
}

const bearer = (sid: string) => ({ authorization: `Bearer ${sid}` });

/** Asks as `adminSid`, then rewrites the Allow token to one the test knows (the email is not captured). */
async function ask(adminSid: string, memberId: string): Promise<{ grantId: number; token: string }> {
  const res = await request(app).post(`/api/admin/users/${memberId}/support-access`).set(bearer(adminSid));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const [g] = await db.select().from(grants).where(eq(grants.memberId, memberId)).orderBy(sql`${grants.id} DESC`).limit(1);
  const token = `allow-${randomUUID()}`;
  await db.update(grants).set({ allowTokenHash: hashToken(token) }).where(eq(grants.id, g!.id));
  return { grantId: g!.id, token };
}

async function allow(token: string) {
  return request(app).post("/api/support-access/allow").send({ token, approve: true });
}

/** A known Stop token on a grant (the confirmation email is not captured). */
async function stopTokenFor(grantId: number): Promise<string> {
  const token = `stop-${randomUUID()}`;
  await db.update(grants).set({ stopTokenHash: hashToken(token) }).where(eq(grants.id, grantId));
  return token;
}

async function start(adminSid: string, memberId: string): Promise<request.Response> {
  return request(app).post(`/api/admin/users/${memberId}/viewings`).set(bearer(adminSid));
}

async function confirm(credential: string, extra: Record<string, string> = {}) {
  return request(app).post("/api/support-viewing/confirm").set({ [H]: credential, ...extra });
}

/** An admin with a live viewing of a fresh member, end to end. */
async function liveViewing(opts: { member?: Partial<typeof usersTable.$inferInsert> } = {}) {
  const admin = await account({ isAdmin: true, displayName: `Admin ${n}` });
  const adminSid = await sidFor(admin);
  const member = await account({ displayName: `Member ${n}`, ...opts.member });
  const { grantId, token } = await ask(adminSid, member);
  assert.equal((await allow(token)).body.state, "allowed");
  const started = await start(adminSid, member);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const credential = started.body.credential as string;
  const confirmed = await confirm(credential, bearer(adminSid));
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return { admin, adminSid, member, grantId, credential };
}

async function whoAmI(headers: Record<string, string>) {
  return request(app).get("/api/auth/user").set(headers);
}

async function viewingRow(credential: string) {
  const [v] = await db.select().from(viewings).where(eq(viewings.credentialHash, hashToken(credential)));
  return v!;
}

// One describe around the whole file, so its cleanup runs when these tests
// finish rather than with every other file's at the end of a shared-process
// shard, where concurrent cleanups contend (PR #1671, CI on e37bbc2).
describe("sign in as a member", () => {
before(async () => {
  app = createApp();
});

// A fresh app per test: the link endpoints' per-address limit is in memory, per app, and every request here comes from one address.
beforeEach(() => {
  app = createApp();
});

after(async () => {
  const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((r) => r.id);
  if (users.length) {
    await db.delete(adminActionsTable).where(or(inArray(adminActionsTable.subjectMemberId, users), inArray(adminActionsTable.actorId, users)));
    await db.delete(viewings).where(inArray(viewings.memberId, users));
    await db.delete(grants).where(inArray(grants.memberId, users));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, users));
    await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, users));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, users));
    await db.delete(accountDeletionRequestsTable).where(inArray(accountDeletionRequestsTable.userId, users));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, users));
    await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.actorUserId, users));
    await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.userId, users));
  }
  if (jobIds.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.id, jobIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
});

describe("the permission", () => {
  it("an ask emails a request; a newer ask replaces an older unanswered one", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const first = await ask(adminSid, member);
    const second = await ask(adminSid, member);
    const [old] = await db.select().from(grants).where(eq(grants.id, first.grantId));
    assert.equal(old!.stoppedBy, "replaced");
    const read = await request(app).post("/api/support-access/allow").send({ token: first.token });
    assert.deepEqual(read.body, { state: "unavailable" });
    const fresh = await request(app).post("/api/support-access/allow").send({ token: second.token });
    assert.equal(fresh.body.state, "pending");
  });

  it("opening the Allow link changes nothing; submitting once approves; a used token is used", async () => {
    const admin = await account({ isAdmin: true, displayName: "Sam Support" });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { grantId, token } = await ask(adminSid, member);
    const opened = await request(app).post("/api/support-access/allow").send({ token });
    assert.equal(opened.body.state, "pending");
    assert.equal(opened.body.adminName, "Sam Support");
    const [before] = await db.select().from(grants).where(eq(grants.id, grantId));
    assert.equal(before!.approvedAt, null);
    const approved = await allow(token);
    assert.equal(approved.body.state, "allowed");
    const [after] = await db.select().from(grants).where(eq(grants.id, grantId));
    assert.ok(after!.approvedAt && after!.accessExpiresAt && after!.stopTokenHash);
    assert.equal((await allow(token)).body.state, "used");
  });

  it("an expired or unknown token is refused, and says nothing about an account", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { grantId, token } = await ask(adminSid, member);
    await db.update(grants).set({ requestExpiresAt: new Date(Date.now() - 1000) }).where(eq(grants.id, grantId));
    assert.deepEqual((await allow(token)).body, { state: "unavailable" });
    assert.deepEqual((await allow("no-such-token")).body, { state: "unavailable" });
    const [g] = await db.select().from(grants).where(eq(grants.id, grantId));
    assert.equal(g!.approvedAt, null);
  });

  it("an administrator target is refused; an account named only in ADMIN_USER_IDS is not one (Q38: 1); so is a member whose deletion is requested refused; a suspended member can be asked", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const byFlag = await account({ isAdmin: true });
    assert.equal((await request(app).post(`/api/admin/users/${byFlag}/support-access`).set(bearer(adminSid))).status, 409);
    // The id list and the coded address grant nothing since launch Phase 18.
    const { isRealAdminRow } = await import("../lib/adminIdentity.js");
    const prior = process.env["ADMIN_USER_IDS"];
    process.env["ADMIN_USER_IDS"] = "x";
    try {
      assert.equal(isRealAdminRow({ isAdmin: false }), false);
    } finally {
      if (prior === undefined) delete process.env["ADMIN_USER_IDS"]; else process.env["ADMIN_USER_IDS"] = prior;
    }
    const leaving = await account();
    await db.insert(accountDeletionRequestsTable).values({ userId: leaving, requestedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000), requestedBy: "self" } as never);
    assert.equal((await request(app).post(`/api/admin/users/${leaving}/support-access`).set(bearer(adminSid))).status, 409);
    const suspended = await account({ suspendedAt: new Date() });
    assert.equal((await request(app).post(`/api/admin/users/${suspended}/support-access`).set(bearer(adminSid))).status, 200);
  });

  it("a start needs the asking admin's own live approval", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const other = await account({ isAdmin: true });
    const otherSid = await sidFor(other);
    const member = await account();
    const { token } = await ask(adminSid, member);
    assert.equal((await start(adminSid, member)).status, 409, "not yet allowed");
    await allow(token);
    assert.equal((await start(otherSid, member)).status, 409, "bound to the admin who asked");
    assert.equal((await start(adminSid, member)).status, 200);
  });
});

describe("rule 1 and the parked session", () => {
  it("an empty credential is still a support request, and is refused rather than passed through", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const res = await whoAmI({ [H]: "", ...bearer(adminSid) });
    assert.equal(res.status, 401);
  });

  it("resolves as the member; the parked session authenticates nothing by the ordinary path", async () => {
    const { adminSid, member, credential, admin } = await liveViewing();
    const asMember = await whoAmI({ [H]: credential, ...bearer(adminSid) });
    assert.equal(asMember.status, 200);
    assert.equal(asMember.body.user.id, member);
    assert.equal(asMember.body.user.isAdmin, false);
    assert.equal(asMember.body.user.isRealAdmin, false);
    assert.equal(asMember.body.user.userRole === "admin", false);
    // The pre-increment path: the admin's own credential alone, as earlier code reads it.
    const ordinary = await whoAmI(bearer(adminSid));
    assert.equal(ordinary.body.user, null, "the parked admin session is not the administrator");
    const cookie = await whoAmI({ cookie: `sid=${adminSid}` });
    assert.equal(cookie.body.user, null);
    const rows = await db.select().from(sessionsTable).where(eq(sessionsTable.userId, admin));
    assert.equal(rows.length, 0, "the authorising session is out of sessions");
  });

  it("an invalid, ended or expired credential is refused beside a valid admin Bearer or cookie", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    for (const headers of [bearer(adminSid), { cookie: `sid=${adminSid}` }]) {
      const res = await whoAmI({ [H]: "not-a-credential", ...headers });
      assert.equal(res.status, 401);
      assert.equal(res.body.code, "SUPPORT_VIEWING_INVALID");
    }
    const { credential, adminSid: s2 } = await liveViewing();
    await db.update(viewings).set({ hardEndAt: new Date(Date.now() - 1000) }).where(eq(viewings.credentialHash, hashToken(credential)));
    const ended = await whoAmI({ [H]: credential, ...bearer(s2) });
    assert.equal(ended.status, 401);
    assert.equal(ended.body.code, "SUPPORT_VIEWING_ENDED");
  });
  it("the auth middleware alone never falls through to the admin's Bearer for a refused credential", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const bare = express();
    bare.use(authMiddleware);
    bare.get("/who", (req, res) => { res.json({ user: req.user?.id ?? null, refused: req.supportRefusal?.code ?? null }); });
    const res = await request(bare).get("/who").set({ [H]: "not-a-credential", ...bearer(adminSid) });
    assert.deepEqual(res.body, { user: null, refused: "SUPPORT_VIEWING_INVALID" });
  });
});

describe("rule 2: only allow-listed reads", () => {
  it("refuses every route off the list, whatever the method, early-mounted ones included", async () => {
    const { credential, member } = await liveViewing();
    const off: Array<[string, string, object?]> = [
      ["PATCH", "/api/users/me", { displayName: "Changed" }],
      ["POST", "/api/auth/logout"],
      ["GET", "/api/logout"],
      ["GET", "/api/auth/verify-email?token=x"],
      ["GET", "/api/login/google"],
      ["GET", "/api/callback/google"],
      ["POST", "/api/auth/toggle-admin-mode"],
      ["GET", "/api/admin/users"],
      ["POST", "/api/email/unsubscribe", { token: "x" }],
      ["POST", "/api/support-access/allow", { token: "x" }],
      ["POST", "/api/stripe/webhook"],
      ["GET", "/api/healthz"],
      ["POST", "/api/copyright/counter-notice", { token: "x" }],
      ["POST", "/api/users/me/search-history", { q: "x" }],
      ["POST", "/api/activity-feed/mark-read"],
      ["POST", "/api/users/me/email-change/cancel", { accountId: member }],
      ["PATCH", "/API/Users/Me", { displayName: "Changed" }],
      ["GET", "/api/users/me/provider-picture-offer"],
    ];
    for (const [method, path, body] of off) {
      const r = request(app)[method.toLowerCase() as "get"](path).set(H, credential);
      const res = body ? await r.send(body) : await r;
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.code, "SUPPORT_VIEWING_NOT_ALLOWED", `${method} ${path}`);
    }
    const [m] = await db.select({ displayName: usersTable.displayName }).from(usersTable).where(eq(usersTable.id, member));
    assert.notEqual(m!.displayName, "Changed");
  });
});

/**
 * Every table's contents as one digest each, minus what the rule leaves out:
 * security rate-limit counters, and the viewing's own rows.
 */
async function snapshot(): Promise<Map<string, string>> {
  const tables = await db.execute<{ table_name: string }>(sql`
    SELECT table_name FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
       AND table_name NOT IN ('rate_limit_counters', 'support_viewings', 'support_access_grants')`);
  const out = new Map<string, string>();
  for (const { table_name } of tables.rows) {
    const r = await db.execute<{ d: string }>(sql`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS d FROM ${sql.identifier(table_name)} t`);
    out.set(table_name, r.rows[0]!.d);
  }
  return out;
}

describe("rule 3: an allow-listed read writes nothing about the member", () => {
  it("serves every allow-listed route as the member, against fixtures built to trigger each conditional write, and no row changes", async () => {
    // A member with no email-choice rows, an unread notification, a handle, an Overhype and a picture attempt: real ids.
    const { credential, member } = await liveViewing({ member: { handle: `sv${RUN}${n}` } });
    await db.delete(emailListChoicesTable).where(eq(emailListChoicesTable.userId, member));
    await db.insert(activityFeedTable).values({ userId: member, actionType: "fact_approved", message: "unread" } as never);
    const f = await insertLiveFact(
      { text: `{NAME} out-looks a help desk ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} reads every ticket." }),
    );
    factIds.push(f.id);
    const slug = `sv-${RUN}-${n}`;
    await db.insert(overhypesTable).values({ factId: f.id, createdById: member, templateId: "classic", imageUrl: `/api/overhypes/${slug}/image`, permalinkSlug: slug, isPublic: true } as never);
    const [att] = await db.insert(imagePromptAttemptsTable).values({
      factId: f.id, userId: member, generationMode: "t2i", subjectRenderMode: "human_subject_i2i", targetEngine: "test",
      sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
      memberRequestId: randomUUID(), memberRequestFingerprint: "x",
    } as never).returning({ id: imagePromptAttemptsTable.id });
    const aiPath = `/objects/${PREFIX}${randomUUID()}.png`;
    await db.insert(userAiImagesTable).values({ userId: member, factId: f.id, gender: "neutral", storagePath: aiPath, imageType: "member_picture", permalinkSlug: `sva-${RUN}-${n}` } as never);
    // An older profile photo recorded as 0 × 0, measurable from its provenance
    // record: the uploads listing measures it and must still write nothing
    // (plan PLAN_MIN_PHOTO_SIZE.md, C9).
    const oldPhoto = `/objects/${PREFIX}${randomUUID()}.jpg`;
    await db.insert(uploadImageMetadataTable).values({ objectPath: oldPhoto, userId: member, width: 0, height: 0, fileSizeBytes: 1 } as never);
    await db.insert(imageProvenanceTable).values({
      id: Math.floor(Math.random() * 2 ** 50) + 1, kind: "upload", actorKind: "member", actorUserId: member, objectPath: oldPhoto,
      sha256: "0".repeat(64), mime: "image/jpeg", byteSize: 1, width: 900, height: 700,
    } as never);
    const [{ handle } = { handle: "" }] = await db.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, member));
    const fill: Record<string, string> = {
      ":factId": String(f.id), ":slug": slug, ":handle": String(handle), ":kind": "overhypes", ":attemptId": String(att!.id),
    };
    const paths = SUPPORT_ALLOW_LIST.map((key) => {
      const [method, path] = key.split(" ") as [string, string];
      return [method, `/api${path.split("/").map((s) => fill[s] ?? s).join("/")}`] as const;
    });
    const before = await snapshot();
    for (const [method, path] of paths) {
      const url = path === "/api/search" ? `${path}?q=help`
        : path === "/api/overhypes/ai-user/image" ? `${path}?storagePath=${encodeURIComponent(aiPath)}` : path;
      const res = method === "POST" ? await request(app).post(url).set(H, credential).send({ token: "no-such-token" }) : await request(app).get(url).set(H, credential);
      assert.ok(res.status < 500 && res.status !== 401 && res.status !== 403, `${method} ${url} answered ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    }
    const after = await snapshot();
    const changed = [...after].filter(([t, d]) => before.get(t) !== d).map(([t]) => t);
    assert.deepEqual(changed, [], `tables changed by support reads: ${changed.join(", ")}`);
    // The member's own AI picture passes the ownership check (the file itself is absent here, so 404, never 403).
    const own = await request(app).get(`/api/overhypes/ai-user/image?storagePath=${encodeURIComponent(aiPath)}`).set(H, credential);
    assert.equal(own.status, 404);
    const stranger = await account();
    const otherPath = `/objects/${PREFIX}${randomUUID()}.png`;
    await db.insert(userAiImagesTable).values({ userId: stranger, factId: f.id, gender: "neutral", storagePath: otherPath, imageType: "member_picture", permalinkSlug: `svb-${RUN}-${n}` } as never);
    const theirs = await request(app).get(`/api/overhypes/ai-user/image?storagePath=${encodeURIComponent(otherPath)}`).set(H, credential);
    assert.equal(theirs.status, 403, "another member's picture is refused");
    // The member read as themselves: Library's own list names their Overhype.
    const overhypes = await request(app).get("/api/users/me/overhypes").set(H, credential);
    assert.ok(JSON.stringify(overhypes.body).includes(slug));
  });
});

describe("rule 4: it ends, read from stored state on every request", () => {
  const cases: Array<[string, (ctx: Awaited<ReturnType<typeof liveViewing>>) => Promise<void>]> = [
    ["its 30 minutes", async ({ credential }) => { await db.update(viewings).set({ hardEndAt: new Date(Date.now() - 1) }).where(eq(viewings.credentialHash, hashToken(credential))); }],
    ["the member's Stop", async ({ grantId }) => {
      const t = await stopTokenFor(grantId);
      const res = await request(app).post("/api/support-access/stop").send({ token: t, stop: true });
      assert.equal(res.body.state, "stopped");
    }],
    ["the grant's 24 hours", async ({ grantId }) => { await db.update(grants).set({ accessExpiresAt: new Date(Date.now() - 1) }).where(eq(grants.id, grantId)); }],
    ["the member's deletion request", async ({ member }) => { await db.insert(accountDeletionRequestsTable).values({ userId: member, requestedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000), requestedBy: "self" } as never); }],
    ["the member becoming an administrator", async ({ member }) => { await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, member)); }],
    ["the operator no longer an administrator", async ({ admin }) => { await db.update(usersTable).set({ isAdmin: false }).where(eq(usersTable.id, admin)); }],
    ["the operator signed out everywhere", async ({ admin }) => { await db.transaction((tx) => revokeUserSessions(tx, admin)); }],
  ];
  for (const [name, end] of cases) {
    it(`ends on ${name}`, async () => {
      const ctx = await liveViewing();
      assert.equal((await whoAmI({ [H]: ctx.credential })).body.user?.id, ctx.member);
      await end(ctx);
      const res = await whoAmI({ [H]: ctx.credential, ...bearer(ctx.adminSid) });
      assert.equal(res.status, 401, name);
      assert.equal(res.body.code, "SUPPORT_VIEWING_ENDED");
      // Nothing is served as the operator before Exit.
      assert.equal((await whoAmI(bearer(ctx.adminSid))).body.user, null);
      assert.ok((await viewingRow(ctx.credential)).endedAt, "the end is written");
    });
  }

  it("a start racing a stop never goes live, and the operator stays themselves", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { grantId, token } = await ask(adminSid, member);
    await allow(token);
    const credential = (await start(adminSid, member)).body.credential as string;
    const t = await stopTokenFor(grantId);
    await Promise.all([
      request(app).post("/api/support-access/stop").send({ token: t, stop: true }),
      confirm(credential),
    ]);
    const live = await whoAmI({ [H]: credential });
    assert.equal(live.status, 401);
    const v = await viewingRow(credential);
    // Either the stop ended it after it went live, or it never went live; never live now.
    assert.ok(v.endedAt);
    if (!v.startedAt) assert.equal((await whoAmI(bearer(adminSid))).body.user?.id, admin, "never started: the operator was not parked");
  });

  it("a stray request from the starting page before its confirmation does not end the viewing", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { token } = await ask(adminSid, member);
    await allow(token);
    const credential = (await start(adminSid, member)).body.credential as string;
    assert.equal((await whoAmI({ [H]: credential })).status, 401);
    assert.equal((await confirm(credential)).status, 200);
    assert.equal((await whoAmI({ [H]: credential })).body.user?.id, member);
  });

  it("a viewing whose credential never confirms leaves the operator signed in as themselves", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { token } = await ask(adminSid, member);
    await allow(token);
    const credential = (await start(adminSid, member)).body.credential as string;
    assert.equal((await whoAmI(bearer(adminSid))).body.user?.id, admin);
    assert.equal((await whoAmI({ [H]: credential })).status, 401, "not live before confirmation");
    await db.update(viewings).set({ createdAt: new Date(Date.now() - 10 * 60_000) }).where(eq(viewings.credentialHash, hashToken(credential)));
    assert.equal((await confirm(credential)).status, 409, "too late to confirm");
    assert.equal((await whoAmI(bearer(adminSid))).body.user?.id, admin);
  });
});

describe("restoration", () => {
  it("Exit restores the operator once, with a fresh session; the credential is refused after", async () => {
    const { credential, admin, adminSid } = await liveViewing();
    const exit = await request(app).post("/api/support-viewing/exit").set(H, credential).send({ bearer: true });
    assert.equal(exit.status, 200);
    assert.equal(exit.body.restored, true);
    assert.ok(String(exit.headers["set-cookie"]).includes("sid="));
    const token = exit.body.token as string;
    assert.ok(token && token !== adminSid);
    assert.equal((await whoAmI(bearer(token))).body.user?.id, admin);
    assert.equal((await whoAmI({ [H]: credential, ...bearer(token) })).status, 401, "the credential is refused beside the restored session");
    const again = await request(app).post("/api/support-viewing/exit").set(H, credential).send({});
    assert.equal(again.body.restored, false, "a restoration is used once");
    assert.equal((await viewingRow(credential)).endReason, "exit");
  });

  it("with two tabs in a viewing, Exit in one leaves the other's next write refused and never applied to the operator", async () => {
    const { credential, admin } = await liveViewing();
    const exit = await request(app).post("/api/support-viewing/exit").set(H, credential).send({});
    const cookie = String(exit.headers["set-cookie"]).match(/sid=([^;]+)/)![1]!;
    const [{ displayName: before } = { displayName: null }] = await db.select({ displayName: usersTable.displayName }).from(usersTable).where(eq(usersTable.id, admin));
    // The second tab still presents the credential, with the restored cookie now in the browser.
    const write = await request(app).patch("/api/users/me").set({ [H]: credential, cookie: `sid=${cookie}` }).send({ displayName: "Tab Two" });
    assert.ok(write.status === 401 || write.status === 403, String(write.status));
    const read = await whoAmI({ [H]: credential, cookie: `sid=${cookie}` });
    assert.equal(read.status, 401);
    const [{ displayName: after } = { displayName: null }] = await db.select({ displayName: usersTable.displayName }).from(usersTable).where(eq(usersTable.id, admin));
    assert.equal(after, before);
  });

  it("Exit after an end by time still restores; after sign-out-everywhere or loss of admin it does not", async () => {
    const timed = await liveViewing();
    await db.update(viewings).set({ hardEndAt: new Date(Date.now() - 1) }).where(eq(viewings.credentialHash, hashToken(timed.credential)));
    assert.equal((await whoAmI({ [H]: timed.credential })).status, 401);
    assert.equal((await request(app).post("/api/support-viewing/exit").set(H, timed.credential).send({})).body.restored, true);

    const revoked = await liveViewing();
    await db.transaction((tx) => revokeUserSessions(tx, revoked.admin));
    assert.equal((await viewingRow(revoked.credential)).parkedSession, null);
    assert.equal((await request(app).post("/api/support-viewing/exit").set(H, revoked.credential).send({})).body.restored, false);

    const demoted = await liveViewing();
    await db.update(usersTable).set({ isAdmin: false }).where(eq(usersTable.id, demoted.admin));
    assert.equal((await request(app).post("/api/support-viewing/exit").set(H, demoted.credential).send({})).body.restored, false);
    assert.equal((await viewingRow(demoted.credential)).parkedSession, null, "the restoration is destroyed");
  });

  it("the bar's state comes from the server: live with its end, then ended with how", async () => {
    const { credential, member } = await liveViewing();
    const live = await request(app).get("/api/support-viewing").set(H, credential);
    assert.equal(live.body.state, "live");
    assert.ok(live.body.endsAt);
    assert.match(live.body.member.name, /Member/);
    void member;
    await db.update(viewings).set({ hardEndAt: new Date(Date.now() - 1) }).where(eq(viewings.credentialHash, hashToken(credential)));
    const ended = await request(app).get("/api/support-viewing").set(H, credential);
    assert.equal(ended.body.state, "ended");
    assert.equal(ended.body.endReason, "time");
  });
});

describe("rule 6: never the member's own sign-in", () => {
  it("creates no session for the member and sets no sign-in fact", async () => {
    const { member, credential } = await liveViewing();
    await whoAmI({ [H]: credential });
    const rows = await db.select().from(sessionsTable).where(eq(sessionsTable.userId, member));
    assert.equal(rows.length, 0);
    const [m] = await db.select({ last: usersTable.lastPasswordSignInAt }).from(usersTable).where(eq(usersTable.id, member));
    assert.equal(m!.last, null);
  });
});

describe("History and the purge", () => {
  it("History shows the ask, the approval, the start and the end, each with the admin", async () => {
    const { credential, member } = await liveViewing();
    await request(app).post("/api/support-viewing/exit").set(H, credential).send({});
    const page = await MEMBER_LISTS["history"]!(member, 0, 50) as unknown as { rows: Array<{ action: string; actorName: string | null; detail: Record<string, unknown> }> };
    const actions = page.rows.map((e) => e.action);
    for (const a of ["support_access_asked", "support_access_allowed", "support_viewing_started", "support_viewing_ended"]) assert.ok(actions.includes(a), a);
    assert.ok(page.rows.filter((e) => e.action.startsWith("support_")).every((e) => e.actorName));
    assert.equal(page.rows.find((e) => e.action === "support_viewing_ended")!.detail["how"], "exit");
  });

  it("the purge removes the member's grants and viewings, and a re-run finds none", async () => {
    const { member } = await liveViewing();
    await db.transaction((tx) => removeSupportAccessAtPurge(tx, member));
    await db.transaction((tx) => removeSupportAccessAtPurge(tx, member));
    assert.equal((await db.select().from(grants).where(eq(grants.memberId, member))).length, 0);
    assert.equal((await db.select().from(viewings).where(eq(viewings.memberId, member))).length, 0);
  });
});

describe("PR #1671 round 1", () => {
  it("the admin email queue and its retry never show a credential an email's link carries; the stored message keeps it", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const allowToken = `allowtok${randomUUID().replace(/-/g, "")}`;
    const resetToken = `resettok${randomUUID().replace(/-/g, "")}`;
    const allow = buildSupportAccessRequestEmail(`https://overhype.test/support-access/allow#t=${allowToken}`, "Sam", new Date(Date.now() + 86_400_000));
    const reset = buildPasswordResetEmail(`https://overhype.test/reset-password?token=${resetToken}`);
    for (const [status, content] of [["pending", allow], ["failed", reset]] as const) {
      const [row] = await db.insert(asyncJobsTable).values({
        queue: "email", status, attempts: 1, maxAttempts: 5, nextAttemptAt: new Date(Date.now() + 86_400_000),
        payload: { to: `${PREFIX}x@test.local`, kind: "support_access_request", ...content, delivery: { v: 1, nonce: "n", state: "unsent", message: { to: "x", ...content } } },
      } as never).returning({ id: asyncJobsTable.id });
      jobIds.push(Number(row!.id));
    }
    const list = await request(app).get("/api/admin/email-queue?limit=200").set(bearer(adminSid));
    assert.equal(list.status, 200);
    const listed = JSON.stringify(list.body);
    assert.ok(listed.includes("/support-access/allow"), "the link's address is still shown");
    assert.ok(!listed.includes(allowToken) && !listed.includes(resetToken), "no token reaches the admin");
    const retried = await request(app).post(`/api/admin/email-queue/${jobIds[1]}/retry`).set(bearer(adminSid));
    assert.equal(retried.status, 200);
    assert.ok(!JSON.stringify(retried.body).includes(resetToken));
    const [stored] = await db.select({ payload: asyncJobsTable.payload }).from(asyncJobsTable).where(eq(asyncJobsTable.id, jobIds[0]!));
    assert.ok(JSON.stringify(stored!.payload).includes(allowToken), "the stored message keeps its working link");
  });

  it("demoting the operator through the console destroys the parked restoration; re-promotion revives nothing", async () => {
    const ctx = await liveViewing();
    const other = await account({ isAdmin: true });
    const otherSid = await sidFor(other);
    const demote = await request(app).patch(`/api/admin/users/${ctx.admin}`).set(bearer(otherSid)).send({ isAdmin: false });
    assert.equal(demote.status, 200, JSON.stringify(demote.body));
    assert.equal((await viewingRow(ctx.credential)).parkedSession, null);
    await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, ctx.admin));
    assert.equal((await whoAmI({ [H]: ctx.credential })).status, 401, "the viewing stays ended");
    assert.equal((await request(app).post("/api/support-viewing/exit").set(H, ctx.credential).send({})).body.restored, false);
  });

  it("a demotion first seen by a request destroys the restoration too; re-promotion revives nothing", async () => {
    const ctx = await liveViewing();
    await db.update(usersTable).set({ isAdmin: false }).where(eq(usersTable.id, ctx.admin));
    assert.equal((await whoAmI({ [H]: ctx.credential })).status, 401);
    await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, ctx.admin));
    assert.equal((await request(app).post("/api/support-viewing/exit").set(H, ctx.credential).send({})).body.restored, false);
  });

  it("a viewing started near the grant's end ends at the grant's end, in History with that cause, with no further request", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account({ displayName: "Near End" });
    const { grantId, token } = await ask(adminSid, member);
    await allow(token);
    const grantEnd = new Date(Date.now() + 10 * 60_000);
    await db.update(grants).set({ accessExpiresAt: grantEnd }).where(eq(grants.id, grantId));
    const credential = (await start(adminSid, member)).body.credential as string;
    assert.equal((await confirm(credential)).status, 200);
    const v = await viewingRow(credential);
    assert.equal(v.hardEndAt!.getTime(), grantEnd.getTime(), "the viewing's end is the grant's");
    // The grant runs out and nobody calls again.
    await db.update(grants).set({ accessExpiresAt: new Date(Date.now() - 1000) }).where(eq(grants.id, grantId));
    await db.update(viewings).set({ hardEndAt: new Date(Date.now() - 1000) }).where(eq(viewings.id, v.id));
    const page = await MEMBER_LISTS["history"]!(member, 0, 50) as unknown as { rows: Array<{ action: string; detail: Record<string, unknown> }> };
    assert.equal(page.rows.find((e) => e.action === "support_viewing_ended")?.detail["how"], "access_expired");
    // A later request writes that same cause at that same moment.
    const later = await viewingRow(credential);
    await whoAmI({ [H]: credential });
    const after = await viewingRow(credential);
    assert.equal(after.endReason, "access_expired");
    assert.equal(after.endedAt!.getTime(), later.hardEndAt!.getTime());
  });

  it("a refused confirmation's end is written, not rolled back", async () => {
    const admin = await account({ isAdmin: true });
    const adminSid = await sidFor(admin);
    const member = await account();
    const { token } = await ask(adminSid, member);
    await allow(token);
    const credential = (await start(adminSid, member)).body.credential as string;
    await db.update(viewings).set({ createdAt: new Date(Date.now() - 10 * 60_000) }).where(eq(viewings.credentialHash, hashToken(credential)));
    assert.equal((await confirm(credential)).status, 409);
    assert.equal((await viewingRow(credential)).endReason, "not_confirmed");
  });
});
});
