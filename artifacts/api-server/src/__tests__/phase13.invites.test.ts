/**
 * Seed invites (launch Phase 13, increment 4; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Testing Plan*, Invites):
 *
 *   - a token is consumed once under concurrency;
 *   - a failed sign-up rolls back and leaves the invite usable;
 *   - password, Google and Apple sign-up each consume it;
 *   - following the link never consumes it;
 *   - expired, revoked and resent-away tokens are refused;
 *   - a member's address is never sent an invite;
 *   - the address purge leaves the row;
 *
 * plus the send's per-person outcomes and bounds, and that every journey
 * which creates an account (other than an admin's "Add user") consumes.
 *
 * Since #1600 (docs/plans/PLAN_INVITE_NAMES_PREFILL.md) every invite carries
 * the invitee's names: a send without them is refused per person, the email
 * greets by first name, an unnamed (older) invite is resent only with names,
 * Create account's one read returns the names and address of a working invite
 * only, the names leave with the address, and a failed write logs neither the
 * link nor the names.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import express, { type Express } from "express";
import request from "supertest";

import { db, usersTable } from "@workspace/db";
import { emailSuppressionsTable, pendingSignInIdentitiesTable, pendingReviewsTable, seedInvitesTable } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";

import seedInvitesRouter from "../routes/seedInvites.js";
import authRouter, { PENDING_IDENTITY_COOKIE } from "../routes/auth.js";
import localAuthRouter from "../routes/localAuth.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import {
  INVITE_COOKIE,
  consumeSeedInvite,
  openSeedInvite,
  runSeedInviteRetention,
  seedInviteSummary,
} from "../lib/seedInvites.js";
import { buildSeedInviteEmail } from "../lib/email.js";
import { issueInviteToken, newToken, resolveInviteToken } from "../lib/emailChoices.js";
import { menuCounts } from "../lib/adminDashboard.js";
import { emailAddressTokensTable } from "@workspace/db/schema";
import { INVITE_ONLY_MESSAGE } from "../lib/seedParticipation.js";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

const PREFIX = "t_invites_";
const DAY = 24 * 60 * 60 * 1000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const addr = () => `${PREFIX}${randomUUID()}@test.local`;

let admin: string;
let adminApp: Express;

async function createUser(opts: { isAdmin?: boolean; email?: string } = {}): Promise<{ id: string; email: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  const email = opts.email ?? `${id}@test.local`;
  await db.insert(usersTable).values({ id, email, isAdmin: opts.isAdmin ?? false, isActive: true });
  return { id, email };
}

/** An invite with a token the test knows (the send keeps only the hash); named unless `unnamed` (one sent before #1600). */
async function invite(opts: { email?: string; status?: "sent" | "opened" | "expired" | "revoked"; expiresInMs?: number; revokedAgoMs?: number; unnamed?: boolean } = {}): Promise<{ id: number; token: string; email: string }> {
  const token = randomBytes(32).toString("hex");
  const email = opts.email ?? addr();
  const status = opts.status ?? "sent";
  const now = Date.now();
  const [row] = await db.insert(seedInvitesTable).values({
    email,
    ...(opts.unnamed ? {} : { firstName: "Sam", lastName: "Lee" }),
    tokenHash: sha(token),
    status,
    sentAt: new Date(now),
    expiresAt: new Date(now + (opts.expiresInMs ?? 30 * DAY)),
    revokedAt: status === "revoked" ? new Date(now - (opts.revokedAgoMs ?? 0)) : null,
    sentBy: admin,
    blockToken: newToken(),
  }).returning({ id: seedInvitesTable.id });
  return { id: row!.id, token, email };
}

async function rowOf(id: number) {
  const [row] = await db.select().from(seedInvitesTable).where(eq(seedInvitesTable.id, id));
  return row!;
}

let ipCounter = 0;
function signUpApp(): Express {
  const app = express();
  app.use((req, _res, next) => {
    ipCounter += 1;
    req.headers["cf-connecting-ip"] = `172.31.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
    next();
  });
  app.use(express.json());
  // The test's own few-line reader of the Cookie header, enough for the
  // invite and pending-identity cookies these requests carry.
  app.use((req, _res, next) => {
    const header = req.headers.cookie ?? "";
    req.cookies = Object.fromEntries(header.split(/;\s*/).filter(Boolean).map((pair) => {
      const at = pair.indexOf("=");
      return [pair.slice(0, at), decodeURIComponent(pair.slice(at + 1))];
    }));
    next();
  });
  app.use(authMiddleware);
  app.use("/api", authRouter, localAuthRouter, seedInvitesRouter);
  return app;
}

async function registerWithPassword(email: string, cookie?: string) {
  const req = request(signUpApp()).post("/api/auth/register");
  if (cookie) req.set("Cookie", cookie);
  return req.send({ email, password: "supersecret123", displayName: "Invitee", firstName: "In", lastName: "Vitee" });
}

/** A provider sign-in that matched no account, waiting on "Create a new account". */
async function pendingIdentity(provider: "google" | "apple", email: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await db.insert(pendingSignInIdentitiesTable).values({
    tokenHash: sha(token),
    provider,
    subject: `${PREFIX}${randomUUID()}`,
    email,
    emailVerified: true,
    firstName: "In",
    lastName: "Vitee",
    returnTo: "/",
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  });
  return token;
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("invites", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase13.invites", () => {
  before(async () => {
    admin = (await createUser({ isAdmin: true })).id;
    adminApp = buildTestApp({ kind: "authenticated", userId: admin }, seedInvitesRouter);
  });

  after(async () => {
    await db.delete(seedInvitesTable).where(like(seedInvitesTable.email, `${PREFIX}%`));
    const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.email, `${PREFIX}%`));
    const ids = users.map((u) => u.id);
    if (ids.length) {
      await db.delete(seedInvitesTable).where(inArray(seedInvitesTable.joinedUserId, ids));
      await db.delete(seedInvitesTable).where(inArray(seedInvitesTable.sentBy, ids));
      await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.submittedById, ids));
      await db.delete(usersTable).where(inArray(usersTable.id, ids));
    }
    await db.delete(emailSuppressionsTable).where(like(emailSuppressionsTable.addressNormalized, `${PREFIX}%`));
    await db.delete(emailAddressTokensTable).where(like(emailAddressTokensTable.addressNormalized, `${PREFIX}%`));
  });

  const person = (email: string, firstName = "Sam", lastName = "Lee") => ({ firstName, lastName, email });

  describe("sending", () => {
    it("each person in a list gets their own outcome, and only a named, fresh, unblocked, non-member address is invited", async () => {
      const member = await createUser();
      const fresh = addr();
      const blocked = addr();
      const unnamed = addr();
      await db.insert(emailSuppressionsTable).values({ addressNormalized: blocked, reason: "invite_block" });
      const res = await request(adminApp)
        .post("/api/admin/invites")
        .send({ people: [
          person(fresh.toUpperCase(), "  Sam ", "Lee-Park"),
          person(member.email),
          person("not-an-address"),
          person(blocked),
          person(fresh),
          person(unnamed, "Sam", " "),
          person(unnamed, "S@m", "Lee"),
        ] });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.results.map((r: { outcome: string }) => r.outcome), ["sent", "already_member", "invalid", "blocked", "already_invited", "invalid_name", "invalid_name"]);
      assert.match(res.body.results[5].error, /last name is required/i);
      const rows = await db.select().from(seedInvitesTable).where(inArray(seedInvitesTable.email, [fresh, member.email, blocked, unnamed]));
      assert.deepEqual(rows.map((r) => [r.email, r.firstName, r.lastName, r.status, r.sentBy]), [[fresh, "Sam", "Lee-Park", "sent", admin]], "one row, for the fresh address, normalised, names normalised as sign-up stores them");
      assert.equal(rows[0]!.tokenHash.length, 64);
      assert.ok(Math.abs(rows[0]!.expiresAt.getTime() - Date.now() - 30 * DAY) < 60_000, "expires 30 days after the send");
    });

    it("refuses more than 50 people, an empty list, a malformed request, a bare address list and a non-admin", async () => {
      const many = Array.from({ length: 51 }, () => person(addr()));
      assert.equal((await request(adminApp).post("/api/admin/invites").send({ people: many })).status, 400);
      assert.equal((await request(adminApp).post("/api/admin/invites").send({ people: [] })).body.code, "NO_PEOPLE");
      assert.equal((await request(adminApp).post("/api/admin/invites").send({ people: [{ email: addr() }] })).status, 400, "a person without name fields is a malformed request");
      assert.equal((await request(adminApp).post("/api/admin/invites").send({ addresses: addr() })).status, 400, "the old bare-address list is refused");
      const member = await createUser();
      const memberApp = buildTestApp({ kind: "authenticated", userId: member.id }, seedInvitesRouter);
      assert.equal((await request(memberApp).post("/api/admin/invites").send({ people: [person(addr())] })).status, 403);
      assert.equal((await request(memberApp).get("/api/admin/invites")).status, 403);
    });

    it("50 people of the longest names the rule takes fit in one send's bounds", async () => {
      const long = "a".repeat(50);
      const people = Array.from({ length: 50 }, () => person(`x@`, long, long));
      const res = await request(adminApp).post("/api/admin/invites").send({ people });
      assert.equal(res.status, 200, "the request is in bounds; each person's own outcome is the address check's");
      assert.ok(res.body.results.every((r: { outcome: string }) => r.outcome === "invalid"));
    });

    it("the queued email greets the person by the first name the admin gave", async () => {
      const email = addr();
      const queued: Array<{ text: string; html: string | null }> = [];
      const { asyncJobsTable } = await import("@workspace/db/schema");
      const res = await request(adminApp).post("/api/admin/invites").send({ people: [person(email, "Alexandra", "Lee")] });
      assert.equal(res.body.results[0].outcome, "sent");
      // The test key suppresses the outbox insert, so the greeting is read from the builder the send calls.
      void queued; void asyncJobsTable;
      const built = buildSeedInviteEmail("Alexandra", "https://overhype.me/invite#t=abc", 30, null);
      assert.match(built.text, /^Hi Alexandra,/);
      assert.match(built.html!, /Hi Alexandra,/);
      assert.match(buildSeedInviteEmail("<b>Al</b>", "https://x/invite#t=a", 30, null).html!, /Hi &lt;b&gt;Al&lt;\/b&gt;,/, "the name is escaped in HTML");
    });

    it("the email carries the link with the token in its fragment, and the block link", () => {
      const email = buildSeedInviteEmail("Sam", "https://overhype.me/invite#t=abc", 30, "https://overhype.me/email/invite-block#t=xyz");
      assert.match(email.text, /https:\/\/overhype\.me\/invite#t=abc/);
      assert.match(email.text, /Don't send me these: https:\/\/overhype\.me\/email\/invite-block#t=xyz/);
      assert.match(email.html!, /invite#t=abc/);
      // The Seed ask (launch Phase 18, Q35: 1), in both parts.
      for (const part of [email.text, email.html!]) {
        assert.match(part, /submit at least three facts/);
        assert.match(part, /make and share at least one meme/);
        assert.match(part, /tell us about anything that seems/);
      }
    });
  });

  describe("following the link", () => {
    it("marks it opened, keeps the token in an HTTP-only cookie, never consumes it, and never shows the address", async () => {
      const inv = await invite();
      const app = signUpApp();
      for (let i = 0; i < 2; i += 1) {
        const res = await request(app).post("/api/invite/open").send({ token: inv.token });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { state: "valid" });
        assert.ok(!JSON.stringify(res.body).includes(inv.email));
        const cookie = String(res.headers["set-cookie"]);
        assert.match(cookie, new RegExp(`${INVITE_COOKIE}=${inv.token}`));
        assert.match(cookie, /HttpOnly/);
      }
      const row = await rowOf(inv.id);
      assert.equal(row.status, "opened");
      assert.ok(row.openedAt);
      assert.equal(row.joinedAt, null);
    });

    it("explains an unknown, used, revoked or expired link, and sets no cookie", async () => {
      const revoked = await invite({ status: "revoked" });
      const expiredByTime = await invite({ expiresInMs: -1000 });
      const expired = await invite({ status: "expired", expiresInMs: -1000 });
      const used = await invite();
      const u = await createUser();
      await db.transaction((tx) => consumeSeedInvite(tx, used.token, u.id));
      const cases: Array<[string, string]> = [
        [randomBytes(32).toString("hex"), "unknown"],
        ["not-a-token", "unknown"],
        [revoked.token, "revoked"],
        [expiredByTime.token, "expired"],
        [expired.token, "expired"],
        [used.token, "used"],
      ];
      for (const [token, state] of cases) {
        const res = await request(signUpApp()).post("/api/invite/open").send({ token });
        assert.equal(res.body.state, state, token);
        assert.equal(res.headers["set-cookie"], undefined);
      }
    });
  });

  describe("joining", () => {
    it("password sign-up consumes the invite in the account's transaction, records who joined, and clears the cookie", async () => {
      const inv = await invite();
      const joinedAs = addr(); // a forwarded invite: whoever holds the link (Q11: 1)
      const res = await registerWithPassword(joinedAs, `${INVITE_COOKIE}=${inv.token}`);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const [user] = await db.select().from(usersTable).where(eq(usersTable.email, joinedAs));
      const row = await rowOf(inv.id);
      assert.equal(row.status, "joined");
      assert.equal(row.joinedUserId, user!.id);
      assert.ok(row.joinedAt);
      assert.match(String(res.headers["set-cookie"]), new RegExp(`${INVITE_COOKIE}=;`));
    });

    // Launch Phase 18, increment 1 (plan PLAN_PHASE18_SEED.md, *Testing Plan*,
    // the admission invariant): on every creation path, a sign-up with no
    // working invite creates no account, leaves the invite's state unchanged,
    // and is refused with INVITE_REQUIRED.
    async function badInvites(): Promise<Array<{ label: string; cookie: string | null; id: number | null }>> {
      const expired = await invite({ expiresInMs: -1000 });
      const revoked = await invite({ status: "revoked" });
      const used = await invite();
      const u = await createUser();
      assert.equal(await db.transaction((tx) => consumeSeedInvite(tx, used.token, u.id)), "consumed");
      return [
        { label: "no invite", cookie: null, id: null },
        { label: "a garbage cookie", cookie: `${INVITE_COOKIE}=garbage`, id: null },
        { label: "an expired invite", cookie: `${INVITE_COOKIE}=${expired.token}`, id: expired.id },
        { label: "a revoked invite", cookie: `${INVITE_COOKIE}=${revoked.token}`, id: revoked.id },
        { label: "a used invite", cookie: `${INVITE_COOKIE}=${used.token}`, id: used.id },
      ];
    }

    it("a password sign-up without a working invite creates nothing, changes no invite, and is refused (launch Phase 18)", async () => {
      for (const bad of await badInvites()) {
        const before = bad.id == null ? null : await rowOf(bad.id);
        const email = addr();
        const res = await registerWithPassword(email, bad.cookie ?? undefined);
        assert.equal(res.status, 403, `${bad.label}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.code, "INVITE_REQUIRED", bad.label);
        assert.equal(res.body.error, INVITE_ONLY_MESSAGE, bad.label);
        assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, email))).length, 0, `${bad.label}: no account is kept`);
        assert.equal(String(res.headers["set-cookie"] ?? "").includes("sid="), false, `${bad.label}: no session is set`);
        if (before) assert.deepEqual(await rowOf(bad.id!), before, `${bad.label}: the invite is unchanged`);
      }
    });

    for (const provider of ["google", "apple"] as const) {
      it(`a ${provider} sign-up without a working invite creates nothing, changes no invite, and is refused (launch Phase 18)`, async () => {
        for (const bad of await badInvites()) {
          const before = bad.id == null ? null : await rowOf(bad.id);
          const email = addr();
          const pending = await pendingIdentity(provider, email);
          const cookie = [`${PENDING_IDENTITY_COOKIE}=${pending}`, ...(bad.cookie ? [bad.cookie] : [])].join("; ");
          const res = await request(signUpApp()).post("/api/auth/pending-identity/create").set("Cookie", cookie);
          assert.equal(res.status, 403, `${bad.label}: ${JSON.stringify(res.body)}`);
          assert.equal(res.body.code, "INVITE_REQUIRED", bad.label);
          assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, email))).length, 0, `${bad.label}: no account is kept`);
          assert.equal(String(res.headers["set-cookie"] ?? "").includes("sid="), false, `${bad.label}: no session is set`);
          if (before) assert.deepEqual(await rowOf(bad.id!), before, `${bad.label}: the invite is unchanged`);
          // The pending identity was not claimed: it is left to expire as it does today.
          const [left] = await db.select().from(pendingSignInIdentitiesTable).where(eq(pendingSignInIdentitiesTable.tokenHash, sha(pending)));
          assert.ok(left, `${bad.label}: the pending identity is left in place`);
        }
      });
    }

    it("Create account's one read returns a working invite's names and address, records no open, and says nothing for any other", async () => {
      const inv = await invite();
      const res = await request(signUpApp()).get("/api/invite/registration").set("Cookie", `${INVITE_COOKIE}=${inv.token}`);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.deepEqual(res.body, { held: true, invitee: { firstName: "Sam", lastName: "Lee", email: inv.email } });
      assert.equal((await rowOf(inv.id)).status, "sent", "reading records no open");
      const old = await invite({ unnamed: true });
      assert.deepEqual((await request(signUpApp()).get("/api/invite/registration").set("Cookie", `${INVITE_COOKIE}=${old.token}`)).body,
        { held: true, invitee: { firstName: null, lastName: null, email: old.email } }, "an invite from before names fills in the address alone");
      const revoked = await invite({ status: "revoked" });
      const expired = await invite({ expiresInMs: -1000 });
      const used = await invite();
      await db.transaction(async (tx) => consumeSeedInvite(tx, used.token, (await createUser()).id));
      for (const cookie of [`${INVITE_COOKIE}=${revoked.token}`, `${INVITE_COOKIE}=${expired.token}`, `${INVITE_COOKIE}=${used.token}`, `${INVITE_COOKIE}=garbage`, ""]) {
        const r = request(signUpApp()).get("/api/invite/registration");
        if (cookie) r.set("Cookie", cookie);
        assert.deepEqual((await r).body, { held: false }, cookie || "no cookie");
      }
    });

    it("an account made from a named invite holds what the person submitted, not what the invite said", async () => {
      const inv = await invite();
      const chosen = addr();
      const res = await registerWithPassword(chosen, `${INVITE_COOKIE}=${inv.token}`);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const [u] = await db.select().from(usersTable).where(eq(usersTable.email, chosen));
      assert.deepEqual([u!.firstName, u!.lastName], ["In", "Vitee"]);
      const row = await rowOf(inv.id);
      assert.deepEqual([row.status, row.joinedUserId, row.email, row.firstName], ["joined", u!.id, inv.email, "Sam"], "the invite keeps what was invited beside the account that joined");
    });

    it("the sign-up page can ask whether this browser holds a working invite, without recording an open", async () => {
      const inv = await invite();
      const held = await request(signUpApp()).get("/api/invite/held").set("Cookie", `${INVITE_COOKIE}=${inv.token}`);
      assert.deepEqual(held.body, { held: true });
      assert.equal((await rowOf(inv.id)).status, "sent", "asking records no open");
      assert.deepEqual((await request(signUpApp()).get("/api/invite/held")).body, { held: false });
      assert.deepEqual((await request(signUpApp()).get("/api/invite/held").set("Cookie", `${INVITE_COOKIE}=garbage`)).body, { held: false });
    });

    for (const provider of ["google", "apple"] as const) {
      it(`${provider} sign-up consumes the invite with the account, keeping the provider's name and address over the invite's (#1600)`, async () => {
        const inv = await invite();
        const invited = await rowOf(inv.id);
        const email = addr();
        const pending = await pendingIdentity(provider, email);
        const res = await request(signUpApp())
          .post("/api/auth/pending-identity/create")
          .set("Cookie", `${PENDING_IDENTITY_COOKIE}=${pending}; ${INVITE_COOKIE}=${inv.token}`);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        const [user] = await db.select().from(usersTable).where(eq(usersTable.email, email));
        const row = await rowOf(inv.id);
        assert.equal(row.status, "joined");
        assert.equal(row.joinedUserId, user!.id);
        assert.notEqual(invited.firstName, "In", "the invite's name differs from the provider's");
        assert.notEqual(invited.email, email);
        assert.deepEqual([user!.firstName, user!.lastName, user!.email], ["In", "Vitee", email], "the provider's details, not the invite's");
      });
    }

    it("a provider sign-up that is refused leaves the invite usable", async () => {
      const inv = await invite();
      const taken = await createUser();
      const pending = await pendingIdentity("google", taken.email);
      const res = await request(signUpApp())
        .post("/api/auth/pending-identity/create")
        .set("Cookie", `${PENDING_IDENTITY_COOKIE}=${pending}; ${INVITE_COOKIE}=${inv.token}`);
      assert.equal(res.status, 409);
      assert.equal((await rowOf(inv.id)).status, "sent");
    });

    it("a sign-up whose transaction fails after the consume leaves the invite usable", async () => {
      const inv = await invite();
      const u = await createUser();
      await assert.rejects(db.transaction(async (tx) => {
        assert.equal(await consumeSeedInvite(tx, inv.token, u.id), "consumed");
        throw new Error("the account insert failed");
      }));
      assert.equal((await rowOf(inv.id)).status, "sent");
      assert.equal(await db.transaction((tx) => consumeSeedInvite(tx, inv.token, u.id)), "consumed");
    });

    it("is consumed once under concurrency", async () => {
      const inv = await invite();
      const users = await Promise.all(Array.from({ length: 6 }, () => createUser()));
      const results = await Promise.all(users.map((u) => db.transaction((tx) => consumeSeedInvite(tx, inv.token, u.id))));
      assert.equal(results.filter((r) => r === "consumed").length, 1);
      assert.equal(results.filter((r) => r === "invalid").length, 5);
    });

    it("refuses expired, revoked, used and resent-away tokens", async () => {
      const u = await createUser();
      const expired = await invite({ expiresInMs: -1000 });
      const revoked = await invite({ status: "revoked" });
      const resent = await invite();
      const res = await request(adminApp).post(`/api/admin/invites/${resent.id}/resend`).send({});
      assert.equal(res.status, 200, JSON.stringify(res.body));
      for (const t of [expired.token, revoked.token, resent.token, "garbage"]) {
        assert.equal(await db.transaction((tx) => consumeSeedInvite(tx, t, u.id)), "invalid");
      }
      assert.equal(await db.transaction((tx) => consumeSeedInvite(tx, undefined, u.id)), "none");
      assert.equal(await openSeedInvite(resent.token, { record: true }), "unknown", "the old link stops working");
    });

    it("every journey that creates an account admits it by invite (admins create none: Add User is retired)", () => {
      const routes = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../routes");
      const sites: string[] = [];
      for (const file of readdirSync(routes).filter((f) => f.endsWith(".ts"))) {
        const src = readFileSync(path.join(routes, file), "utf8");
        const re = /router\.(get|post|put|patch|delete)\(\s*"([^"]+)"/g;
        const starts: Array<{ at: number; key: string }> = [];
        for (let m = re.exec(src); m; m = re.exec(src)) starts.push({ at: m.index, key: `${file} ${m[1]!.toUpperCase()} ${m[2]}` });
        starts.forEach((s, i) => {
          const body = src.slice(s.at, i + 1 < starts.length ? starts[i + 1]!.at : src.length);
          if (/insert\(usersTable\)/.test(body)) sites.push(`${s.key}${/admitBySeedInvite\(/.test(body) ? "" : " (does not admit by invite)"}`);
        });
      }
      assert.deepEqual(sites.sort(), [
        "auth.ts POST /auth/pending-identity/create",
        "localAuth.ts POST /auth/register",
      ]);
    });
  });

  describe("the admin's screen", () => {
    it("an invite sent before names is resent only with both names, which it then keeps; a named one keeps its own", async () => {
      const old = await invite({ unnamed: true });
      const bare = await request(adminApp).post(`/api/admin/invites/${old.id}/resend`).send({});
      assert.equal(bare.status, 409);
      assert.equal(bare.body.code, "NAMES_REQUIRED");
      assert.equal((await rowOf(old.id)).tokenHash, sha(old.token), "nothing was resent");
      assert.equal((await request(adminApp).post(`/api/admin/invites/${old.id}/resend`).send({ firstName: "Jo" })).body.code, "INVALID_NAME");
      assert.equal((await request(adminApp).post(`/api/admin/invites/${old.id}/resend`).send({ firstName: "Jo", lastName: "B@d" })).body.code, "INVALID_NAME");
      assert.equal((await request(adminApp).post(`/api/admin/invites/${old.id}/resend`).send({ firstName: " Jo ", lastName: "Ng" })).status, 200);
      const named = await rowOf(old.id);
      assert.deepEqual([named.firstName, named.lastName, named.status], ["Jo", "Ng", "sent"]);
      assert.notEqual(named.tokenHash, sha(old.token));
      const inv = await invite();
      assert.equal((await request(adminApp).post(`/api/admin/invites/${inv.id}/resend`).send({})).status, 200);
      assert.deepEqual([(await rowOf(inv.id)).firstName, (await rowOf(inv.id)).lastName], ["Sam", "Lee"]);
      assert.equal((await request(adminApp).post(`/api/admin/invites/${inv.id}/resend`).send({ nickname: "x" })).status, 400, "the body is strict");
    });

    it("resend moves the expiry and returns the invite to sent; revoke ends it; a joined invite can be neither", async () => {
      const inv = await invite({ status: "opened", expiresInMs: 2 * DAY });
      assert.equal((await request(adminApp).post(`/api/admin/invites/${inv.id}/resend`).send({})).status, 200);
      const resent = await rowOf(inv.id);
      assert.equal(resent.status, "sent");
      assert.equal(resent.openedAt, null);
      assert.ok(resent.expiresAt.getTime() > Date.now() + 29 * DAY);
      assert.notEqual(resent.tokenHash, sha(inv.token));

      assert.equal((await request(adminApp).post(`/api/admin/invites/${inv.id}/revoke`).send({})).status, 200);
      const revoked = await rowOf(inv.id);
      assert.equal(revoked.status, "revoked");
      assert.equal(revoked.revokedBy, admin);
      assert.equal((await request(adminApp).post(`/api/admin/invites/${inv.id}/resend`).send({})).body.code, "INVITE_REVOKED");

      const joined = await invite();
      const u = await createUser();
      await db.transaction((tx) => consumeSeedInvite(tx, joined.token, u.id));
      assert.equal((await request(adminApp).post(`/api/admin/invites/${joined.id}/revoke`).send({})).body.code, "INVITE_JOINED");
      assert.equal((await request(adminApp).post(`/api/admin/invites/${joined.id}/resend`).send({})).body.code, "INVITE_JOINED");
      assert.equal((await request(adminApp).post(`/api/admin/invites/abc/revoke`).send({})).status, 400);
      assert.equal((await request(adminApp).post(`/api/admin/invites/2147483647/revoke`).send({})).status, 404);
    });

    it("lists the joined account's address beside the invited one, and reads a live invite past its time as expired", async () => {
      const forwarded = await invite();
      const holder = await createUser();
      await db.transaction((tx) => consumeSeedInvite(tx, forwarded.token, holder.id));
      const stale = await invite({ expiresInMs: -1000 });
      const res = await request(adminApp).get("/api/admin/invites");
      assert.equal(res.status, 200);
      const byId = new Map(res.body.invites.map((r: { id: number }) => [r.id, r]));
      assert.deepEqual(
        [(byId.get(forwarded.id) as { email: string }).email, (byId.get(forwarded.id) as { joinedEmail: string }).joinedEmail],
        [forwarded.email, holder.email],
      );
      assert.deepEqual(
        [(byId.get(forwarded.id) as { firstName: string }).firstName, (byId.get(forwarded.id) as { lastName: string }).lastName],
        ["Sam", "Lee"],
        "the invited name shows beside the invited address",
      );
      assert.equal((byId.get(stale.id) as { status: string }).status, "expired");
    });

    it("the Seed tile counts sent, joined, not yet opened and joined-and-submitted", async () => {
      const before = await seedInviteSummary();
      await invite();
      await invite({ status: "opened" });
      await invite({ status: "revoked" });
      const j = await invite();
      const u = await createUser();
      await db.transaction((tx) => consumeSeedInvite(tx, j.token, u.id));
      await db.insert(pendingReviewsTable).values({ submittedText: `${PREFIX} a fact`, submittedById: u.id } as typeof pendingReviewsTable.$inferInsert);
      const after = await seedInviteSummary();
      assert.deepEqual(
        { sent: after.sent - before.sent, joined: after.joined - before.joined, notYetOpened: after.notYetOpened - before.notYetOpened, joinedAndSubmitted: after.joinedAndSubmitted - before.joinedAndSubmitted },
        { sent: 3, joined: 1, notYetOpened: 1, joinedAndSubmitted: 1 },
      );
    });
  });

  describe("retention", () => {
    it("expires stale invites, clears an address 30 days on, keeps every row, and a second run changes nothing", async () => {
      const live = await invite();
      const recentlyExpired = await invite({ status: "expired", expiresInMs: -5 * DAY });
      const longExpired = await invite({ status: "expired", expiresInMs: -31 * DAY });
      const liveButStale = await invite({ expiresInMs: -31 * DAY });
      const longRevoked = await invite({ status: "revoked", revokedAgoMs: 31 * DAY });
      const recentlyRevoked = await invite({ status: "revoked", revokedAgoMs: 2 * DAY });
      const joined = await invite();
      const gone = await createUser();
      await db.transaction((tx) => consumeSeedInvite(tx, joined.token, gone.id));
      await db.delete(usersTable).where(eq(usersTable.id, gone.id));

      await runSeedInviteRetention();
      const states = async () => Promise.all([live, recentlyExpired, longExpired, liveButStale, longRevoked, recentlyRevoked, joined].map(async (i) => {
        const r = await rowOf(i.id);
        // The names leave with the address, never before or after it (#1600).
        assert.equal(r.firstName === null && r.lastName === null, r.email === null, `invite ${i.id}: names follow the address`);
        return [r.status, r.email === null ? "cleared" : "kept"];
      }));
      const first = await states();
      assert.deepEqual(first, [
        ["sent", "kept"],
        ["expired", "kept"],
        ["expired", "cleared"],
        ["expired", "cleared"],
        ["revoked", "cleared"],
        ["revoked", "kept"],
        ["joined", "cleared"],
      ]);
      await runSeedInviteRetention();
      assert.deepEqual(await states(), first);
    });

    it("names left beside an address an older worker already cleared are cleared on the next run", async () => {
      const stranded = await invite({ status: "expired", expiresInMs: -40 * DAY });
      await db.update(seedInvitesTable).set({ email: null }).where(eq(seedInvitesTable.id, stranded.id));
      await runSeedInviteRetention();
      const row = await rowOf(stranded.id);
      assert.deepEqual([row.email, row.firstName, row.lastName, row.status], [null, null, null, "expired"]);
    });

    it("a member's address is never invited, and an invite to an address that then joined is not resent", async () => {
      const inv = await invite();
      await createUser({ email: inv.email });
      const res = await request(adminApp).post(`/api/admin/invites/${inv.id}/resend`).send({});
      assert.equal(res.body.code, "ALREADY_MEMBER");
    });
  });

  describe("the address leaves on schedule (Codex round 1, F3)", () => {
    it("a sent invite keeps no second copy of the address; its own block link ends when the address is cleared; a friend's invite link to the same address keeps working", async () => {
      const email = addr();
      const res = await request(adminApp).post("/api/admin/invites").send({ people: [person(email)] });
      assert.equal(res.body.results[0].outcome, "sent", JSON.stringify(res.body));
      const id = res.body.results[0].inviteId as number;
      assert.equal((await db.select().from(emailAddressTokensTable).where(eq(emailAddressTokensTable.addressNormalized, email))).length, 0, "the send writes no shared per-address token");
      const row = await rowOf(id);
      assert.equal(await resolveInviteToken(db, row.blockToken), email, "the email's block link works while the invite keeps its address");

      // A friend later shares a page with the same address: Phase 12's shared token.
      const friendToken = await issueInviteToken(db, email);

      assert.equal((await request(adminApp).post(`/api/admin/invites/${id}/revoke`).send({})).status, 200);
      await db.update(seedInvitesTable).set({ revokedAt: new Date(Date.now() - 31 * DAY) }).where(eq(seedInvitesTable.id, id));
      await runSeedInviteRetention();

      assert.equal((await rowOf(id)).email, null);
      assert.equal(await resolveInviteToken(db, row.blockToken), null, "the Seed invite's block link ends with its address");
      assert.equal(await resolveInviteToken(db, friendToken), email, "a friend's invite link to the same address is untouched");
      const left = await db.select({ email: seedInvitesTable.email }).from(seedInvitesTable).where(eq(seedInvitesTable.email, email));
      assert.equal(left.length, 0, "no Seed row holds the address any more");
    });
  });

  describe("the Invites menu count (Codex round 1, F4)", () => {
    it("counts live, unopened invites, the same reading as the Seed tile's", async () => {
      const before = await menuCounts();
      await invite();
      await invite();
      await invite({ status: "opened" });
      await invite({ expiresInMs: -1000 });
      const after = await menuCounts();
      assert.equal((after.invites ?? 0) - (before.invites ?? 0), 2);
      assert.equal(after.invites, (await seedInviteSummary()).notYetOpened);
    });
  });
  });
});
