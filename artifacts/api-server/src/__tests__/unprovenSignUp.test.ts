/**
 * Issue #1714: an unproven sign-up keeps no way in once the address's real
 * owner proves the address. Someone can sign up with another person's address
 * and a password of their own; when the owner later signs in with Google (or
 * Apple) carrying that address, or follows the verification link, the sign-up's
 * password, sessions and any identity it connected must not still reach the
 * account the owner then sets up. Runs the real routes behind the real auth
 * middleware, eligibility gate and read-only gate against the test database;
 * only the provider is faked (the same seams as linkedSignIn.test.ts).
 *
 * Prefix convention: "t-unproven-".
 */
import { invitePool, joinBySeedInvite } from "./helpers/seedInvite.js";
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";

import type { Express } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";

import { db } from "@workspace/db";
import {
  usersTable,
  sessionsTable,
  userSignInIdentitiesTable,
  pendingSignInIdentitiesTable,
  emailVerificationTokensTable,
  passwordResetTokensTable,
  rateLimitCountersTable,
} from "@workspace/db/schema";
import { and, eq, isNull, like, sql } from "drizzle-orm";

import {
  OAUTH_BINDING_COOKIE,
  PENDING_IDENTITY_COOKIE,
  TEST_OAUTH_BINDING,
  _storePendingStateForTest,
  _setAuthCodeGrantForTest,
  _resetAuthCodeGrantForTest,
} from "../routes/auth.js";
import { createApp } from "../app.js";
import {
  _setClientDiscoveryForTest,
  _resetClientDiscoveryForTest,
  _resetGoogleConfigCacheForTest,
  createSession,
  type SessionData,
} from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { connectIdentity, endUnprovenWaysIn } from "../lib/signInIdentities.js";
import type { DbTransaction } from "../lib/auth.js";

import type { TokenEndpointResponse, TokenEndpointResponseHelpers, Configuration } from "openid-client";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

const PREFIX = "t-unproven-";
const ATTACKER_PASSWORD = "the sign-up's own password";
const BINDING = `${OAUTH_BINDING_COOKIE}=${TEST_OAUTH_BINDING}`;

// The real app (Origin check and double-submit CSRF included), as
// passwordHardening.test.ts drives it: a bare cookie-parsing test app trips
// CodeQL's missing-CSRF rule (.agents/memory/codeql-test-file-triggers.md).
const CSRF = "unproven-csrf";
let app: Express | undefined;
let ipCounter = 0;
type Method = "get" | "post";
/** One request to the real app, with its own IP (sign-up and sign-in are rate limited per IP) and the CSRF pair. */
/** Sign-up is by invite (launch Phase 18): each sign-up request carries a fresh one. */
const invites = invitePool();
before(() => invites.fill());
const SIGN_UPS = new Set(["/api/auth/register", "/api/auth/pending-identity/create"]);
function call(method: Method, path: string, cookie: string = "") {
  app ??= createApp();
  ipCounter += 1;
  if (method === "post" && SIGN_UPS.has(path)) cookie = invites.with(cookie);
  return request(app)[method](path)
    .set("CF-Connecting-IP", `172.31.${(ipCounter >> 8) & 255}.${ipCounter & 255}`)
    .set("Cookie", [cookie, `csrf_token=${CSRF}`].filter(Boolean).join("; "))
    .set("X-CSRF-Token", CSRF);
}

const address = () => `${PREFIX}${randomUUID()}@test.local`;
const subject = () => `${PREFIX}${randomUUID()}`;

function tokens(sub: string, addr: string, verified: boolean = true): TokenEndpointResponse & TokenEndpointResponseHelpers {
  return {
    access_token: "fake",
    token_type: "bearer",
    claims: () => ({ sub, email: addr, email_verified: verified, given_name: "Own", family_name: "Er", picture: null }),
  } as unknown as TokenEndpointResponse & TokenEndpointResponseHelpers;
}

const restoreEnv: Array<() => void> = [];
function fakeGoogle(): void {
  const prev = { GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET };
  process.env.GOOGLE_CLIENT_ID = "fake-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "fake-google-client-secret";
  restoreEnv.push(() => Object.assign(process.env, prev));
  _setClientDiscoveryForTest((async () => ({}) as Configuration) as never);
}

async function googleCallback(t: TokenEndpointResponse & TokenEndpointResponseHelpers, cookie: string = BINDING) {
  _setAuthCodeGrantForTest(async () => t);
  const state = randomUUID();
  await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/library", isPopup: false, connectPending: false });
  return call("get", "/api/callback/google", cookie).query({ code: "c", state });
}

const cookiesOf = (res: request.Response): string[] => [res.headers["set-cookie"] ?? []].flat() as string[];
const sidOf = (res: request.Response): string | undefined =>
  cookiesOf(res).find((c) => c.startsWith("sid="))?.split(";")[0]?.slice("sid=".length);
const pendingCookieOf = (res: request.Response): string | undefined =>
  cookiesOf(res).find((c) => c.startsWith(`${PENDING_IDENTITY_COOKIE}=`) && !c.startsWith(`${PENDING_IDENTITY_COOKIE}=;`))?.split(";")[0];

/** Who a session is signed in as, through the real `/auth/user`, or null. */
async function whoIs(sid: string): Promise<string | null> {
  const res = await call("get", "/api/auth/user", `sid=${sid}`);
  assert.equal(res.status, 200, res.text);
  return (res.body?.user?.id as string | undefined) ?? null;
}

const passwordSignIn = (email: string, password: string) =>
  call("post", "/api/auth/local-login").send({ email, password });

/** The attacker's step 1: a sign-up with someone else's address, through the real route. */
async function signUpAs(email: string): Promise<{ id: string; sid: string }> {
  const res = await call("post", "/api/auth/register")
    .send({ email, password: ATTACKER_PASSWORD, displayName: "Squatter", firstName: "Squat", lastName: "Ter" });
  assert.equal(res.status, 201, res.text);
  const sid = sidOf(res);
  assert.ok(sid, "the sign-up is signed in");
  return { id: res.body.user.id as string, sid };
}

async function linkFor(userId: string): Promise<string> {
  const raw = randomBytes(32).toString("hex");
  await db.insert(emailVerificationTokensTable).values({
    userId,
    tokenHash: createHash("sha256").update(raw).digest("hex"),
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
  return raw;
}
const followLink = (raw: string, cookie?: string) => {
  return call("get", "/api/auth/verify-email", cookie).query({ token: raw });
};

const userRow = async (id: string) => (await db.select().from(usersTable).where(eq(usersTable.id, id)))[0]!;
const identitiesOf = (userId: string) =>
  db.select().from(userSignInIdentitiesTable).where(and(eq(userSignInIdentitiesTable.userId, userId), isNull(userSignInIdentitiesTable.disconnectedAt)));
const sessionsOf = (userId: string) => db.select().from(sessionsTable).where(eq(sessionsTable.userId, userId));

async function cleanup(): Promise<void> {
  await db.delete(passwordResetTokensTable).where(sql`${passwordResetTokensTable.userId} in (select id from users where email like ${`${PREFIX}%`})`);
  await db.delete(emailVerificationTokensTable).where(sql`${emailVerificationTokensTable.userId} in (select id from users where email like ${`${PREFIX}%`})`);
  await db.delete(usersTable).where(like(usersTable.email, `${PREFIX}%`));
  await db.delete(pendingSignInIdentitiesTable).where(like(pendingSignInIdentitiesTable.subject, `${PREFIX}%`));
  await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE 'rl|auth.%|172.31.%'`);
  await db.delete(rateLimitCountersTable).where(sql`${rateLimitCountersTable.keyRaw} LIKE 'rl|auth.%198.51.100.177%'`);
}

before(cleanup);
after(cleanup);
afterEach(() => {
  _resetAuthCodeGrantForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
  while (restoreEnv.length) restoreEnv.pop()!();
});

describe("Issue #1714: the address's owner signs in with Google after someone else signed up with it", () => {
  it("the owner gets the account, and the sign-up's password and session no longer reach it", async () => {
    fakeGoogle();
    const victim = address();
    const attacker = await signUpAs(victim);
    assert.equal(await whoIs(attacker.sid), attacker.id);

    const ownerSub = subject();
    const res = await googleCallback(tokens(ownerSub, victim, true));
    assert.equal(res.headers["location"], "/library", res.text);
    const ownerSid = sidOf(res);
    assert.ok(ownerSid);
    assert.equal(await whoIs(ownerSid), attacker.id, "the owner is signed in to the account the address names (S7)");

    const row = await userRow(attacker.id);
    assert.ok(row.emailVerifiedAt, "the owner's sign-in verifies the address (S7)");
    assert.equal(row.passwordHash, null, "the sign-up's password is gone");
    assert.equal(await whoIs(attacker.sid), null, "the sign-up's session is ended");
    const login = await passwordSignIn(victim, ATTACKER_PASSWORD);
    assert.equal(login.status, 401, "the sign-up's password no longer signs in");
    assert.equal(sidOf(login), undefined);
    assert.deepEqual((await identitiesOf(attacker.id)).map((i) => i.subject), [ownerSub], "the owner's identity is the only way in");
    assert.deepEqual((await sessionsOf(attacker.id)).map((s) => s.sid), [ownerSid]);
  });

  it("an identity the unproven holder connected is disconnected too, and never reattaches by email", async () => {
    fakeGoogle();
    const victim = address();
    // The holder made the account through "Create a new account" with a
    // provider that did not vouch for the address.
    const holderSub = subject();
    const step = await googleCallback(tokens(holderSub, victim, false));
    const pending = pendingCookieOf(step);
    assert.ok(pending, "an unseen identity waits on the step");
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pending}`).send({});
    assert.equal(created.status, 200, created.text);
    const holderSid = sidOf(created);
    assert.ok(holderSid);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, victim));
    assert.equal(account!.emailVerifiedAt, null, "an unvouched address is not verified");

    const ownerSub = subject();
    const owner = await googleCallback(tokens(ownerSub, victim, true));
    assert.ok(sidOf(owner));
    assert.deepEqual((await identitiesOf(account!.id)).map((i) => i.subject), [ownerSub]);
    assert.equal(await whoIs(holderSid), null, "the holder's session is ended");

    const again = await googleCallback(tokens(holderSub, "anything@test.local", true));
    assert.equal(sidOf(again), undefined, "the holder's identity no longer signs in to the account");
    assert.equal(await whoIs(sidOf(owner)!), account!.id);
  });

  it("must not change: a verified account's first Google sign-in by email keeps its password and sessions", async () => {
    fakeGoogle();
    const id = `${PREFIX}${randomUUID()}`;
    const email = address();
    await db.insert(usersTable).values({
      id, email, displayName: "Owner", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
      dateOfBirth: "1990-01-01", passwordHash: await bcrypt.hash(ATTACKER_PASSWORD, 4),
    });
    await acceptCurrentLegal(id);
    await joinBySeedInvite(id);
    const earlier = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);

    const res = await googleCallback(tokens(subject(), email, true));
    assert.equal(await whoIs(sidOf(res)!), id);
    assert.ok((await userRow(id)).passwordHash, "the password stays");
    assert.equal(await whoIs(earlier), id, "the earlier session stays");
    assert.equal((await passwordSignIn(email, ATTACKER_PASSWORD)).status, 200);
  });

  it("must not change: a suspended unverified account changes nothing at sign-in", async () => {
    fakeGoogle();
    const victim = address();
    const attacker = await signUpAs(victim);
    await db.update(usersTable).set({ suspendedAt: new Date() }).where(eq(usersTable.id, attacker.id));
    const res = await googleCallback(tokens(subject(), victim, true));
    assert.equal(sidOf(res), undefined);
    const row = await userRow(attacker.id);
    assert.ok(row.passwordHash, "nothing is cleared");
    assert.equal(row.emailVerifiedAt, null);
    assert.equal((await identitiesOf(attacker.id)).length, 0);
  });
});

describe("Issue #1714: the verification link", () => {
  it("followed without the account's session, it verifies nothing and signs nobody in; the link stays usable", async () => {
    const victim = address();
    const attacker = await signUpAs(victim);
    const raw = await linkFor(attacker.id);

    const res = await followLink(raw);
    assert.equal(res.status, 401, res.text);
    assert.equal(res.body.code, "PASSWORD_TO_VERIFY");
    assert.equal(res.body.hasPassword, true, "the page asks for the account's password");
    assert.equal(sidOf(res), undefined, "no session for the person who followed it");
    assert.equal((await userRow(attacker.id)).emailVerifiedAt, null, "the address is not verified for the sign-up");
    const [token] = await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, attacker.id));
    assert.equal(token!.usedAt, null, "the link is not spent");
  });

  it("David Q2: 2 — with the account's password, the link verifies in a fresh browser, signs in, and the password still works", async () => {
    const email = address();
    const owner = await signUpAs(email);
    const raw = await linkFor(owner.id);
    const res = await call("post", "/api/auth/verify-email").send({ token: raw, password: ATTACKER_PASSWORD });
    assert.equal(res.status, 200, res.text);
    assert.ok((await userRow(owner.id)).emailVerifiedAt);
    assert.equal(await whoIs(sidOf(res)!), owner.id, "signed in by the link and the password");
    assert.equal((await passwordSignIn(email, ATTACKER_PASSWORD)).status, 200, "the password still signs in");
  });

  it("with a wrong password, the link verifies nothing, signs nobody in and stays usable", async () => {
    const victim = address();
    const attacker = await signUpAs(victim);
    const raw = await linkFor(attacker.id);
    const res = await call("post", "/api/auth/verify-email").send({ token: raw, password: "the owner's guess" });
    assert.equal(res.status, 401, res.text);
    assert.equal(res.body.code, "PASSWORD_TO_VERIFY");
    assert.equal(sidOf(res), undefined);
    assert.equal((await userRow(attacker.id)).emailVerifiedAt, null);
    const [token] = await db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, attacker.id));
    assert.equal(token!.usedAt, null, "the link is not spent");
  });

  it("an account with no password is told to sign in first", async () => {
    fakeGoogle();
    const email = address();
    const step = await googleCallback(tokens(subject(), email, false));
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(step)}`).send({});
    assert.equal(created.status, 200, created.text);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, email));
    const res = await followLink(await linkFor(account!.id));
    assert.equal(res.status, 401, res.text);
    assert.equal(res.body.code, "PASSWORD_TO_VERIFY");
    assert.equal(res.body.hasPassword, false);
  });

  it("followed while signed in to a different account, it verifies nothing", async () => {
    const attacker = await signUpAs(address());
    const other = await signUpAs(address());
    const res = await followLink(await linkFor(attacker.id), `sid=${other.sid}`);
    assert.equal(res.status, 401, res.text);
    assert.equal((await userRow(attacker.id)).emailVerifiedAt, null);
  });

  it("must not change: the person who signed up, signed in on this device, verifies and keeps their password", async () => {
    const email = address();
    const owner = await signUpAs(email);
    const res = await followLink(await linkFor(owner.id), `sid=${owner.sid}`);
    assert.equal(res.status, 200, res.text);
    assert.ok((await userRow(owner.id)).emailVerifiedAt);
    assert.equal((await passwordSignIn(email, ATTACKER_PASSWORD)).status, 200, "their password still signs in");
  });

  it("a link to an address already verified another way needs no session and changes nothing", async () => {
    fakeGoogle();
    const victim = address();
    const attacker = await signUpAs(victim);
    const raw = await linkFor(attacker.id);
    await googleCallback(tokens(subject(), victim, true));
    const verifiedAt = (await userRow(attacker.id)).emailVerifiedAt;
    assert.ok(verifiedAt);
    const res = await followLink(raw);
    assert.equal(res.status, 200, res.text);
    assert.equal((await userRow(attacker.id)).emailVerifiedAt?.getTime(), verifiedAt.getTime(), "the date the owner proved it stays");
    assert.equal((await userRow(attacker.id)).passwordHash, null);
  });
});

describe("Issue #1714: the password reset, the way back for an owner who did not make the account", () => {
  it("on an address never verified, a reset also ends an identity the account's holder connected", async () => {
    fakeGoogle();
    const victim = address();
    const holderSub = subject();
    const step = await googleCallback(tokens(holderSub, victim, false));
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(step)}`).send({});
    assert.equal(created.status, 200, created.text);
    const holderSid = sidOf(created)!;
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, victim));

    const raw = randomBytes(32).toString("hex");
    await db.insert(passwordResetTokensTable).values({
      userId: account!.id,
      tokenHash: createHash("sha256").update(raw).digest("hex"),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    });
    const reset = await call("post", "/api/auth/reset-password").send({ token: raw, newPassword: "the owner's new password" });
    assert.equal(reset.status, 200, reset.text);

    assert.equal((await identitiesOf(account!.id)).length, 0, "the holder's identity is disconnected");
    assert.equal(await whoIs(holderSid), null, "the holder's session is ended");
    const again = await googleCallback(tokens(holderSub, "anything@test.local", true));
    assert.equal(sidOf(again), undefined, "the holder's identity no longer signs in");
    const login = await passwordSignIn(victim, "the owner's new password");
    assert.equal(login.status, 200, login.text);
    // Signed in, the owner's own link now verifies the address.
    const link = await followLink(await linkFor(account!.id), `sid=${sidOf(login)}`);
    assert.equal(link.status, 200, link.text);
    assert.ok((await userRow(account!.id)).emailVerifiedAt);
  });

  it("must not change: a reset on a verified account keeps its connected identities", async () => {
    fakeGoogle();
    const email = address();
    const ownerSub = subject();
    const first = await googleCallback(tokens(ownerSub, email, true));
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(first)}`).send({});
    assert.equal(created.status, 200, created.text);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, email));
    assert.ok(account!.emailVerifiedAt);
    const raw = randomBytes(32).toString("hex");
    await db.insert(passwordResetTokensTable).values({
      userId: account!.id,
      tokenHash: createHash("sha256").update(raw).digest("hex"),
      expiresAt: new Date(Date.now() + 60 * 60_000),
    });
    const reset = await call("post", "/api/auth/reset-password").send({ token: raw, newPassword: "a new password here" });
    assert.equal(reset.status, 200, reset.text);
    assert.deepEqual((await identitiesOf(account!.id)).map((i) => i.subject), [ownerSub]);
  });
});

/**
 * The account's row held FOR UPDATE by the test, as the real clean-up holds it;
 * `signIn` is started, and once it is waiting on that lock (it accepted its
 * credential before the lock and is about to make its session), `cleanUp` runs
 * in the holding transaction and commits. Order-controlled, not timed.
 */
async function signInAcrossCleanUp(userId: string, signIn: () => PromiseLike<request.Response>, cleanUp: (tx: DbTransaction) => Promise<void>): Promise<request.Response> {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let locked!: () => void;
  const holding = new Promise<void>((r) => { locked = r; });
  const held = db.transaction(async (tx) => {
    await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    locked();
    await gate;
    await cleanUp(tx);
  });
  await holding;
  const response = Promise.resolve(signIn());
  const deadline = Date.now() + 20_000;
  for (;;) {
    const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).then((r) => (r as unknown as { rows: Array<{ n: number }> }).rows ?? (r as unknown as Array<{ n: number }>));
    if ((row?.n ?? 0) > 0) break;
    if (Date.now() > deadline) { release(); await held; throw new Error("the sign-in never reached the account's lock"); }
    await new Promise((r) => setTimeout(r, 25));
  }
  release();
  await held;
  return response;
}

/**
 * The same order control for a request that has no account row to wait on yet
 * (registration): the test holds the sessions table, so the request waits at
 * its session insert, and `cleanUp` runs and commits in the holding transaction.
 */
async function requestAcrossSessionsLock(send: () => PromiseLike<request.Response>, cleanUp: (tx: DbTransaction) => Promise<void>): Promise<request.Response> {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let locked!: () => void;
  const holding = new Promise<void>((r) => { locked = r; });
  const held = db.transaction(async (tx) => {
    await tx.execute(sql`lock table sessions in share row exclusive mode`);
    locked();
    await gate;
    await cleanUp(tx);
  });
  await holding;
  const response = Promise.resolve(send());
  const deadline = Date.now() + 20_000;
  for (;;) {
    const [row] = await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).then((r) => (r as unknown as { rows: Array<{ n: number }> }).rows ?? (r as unknown as Array<{ n: number }>));
    if ((row?.n ?? 0) > 0) break;
    if (Date.now() > deadline) { release(); await held; throw new Error("the request never reached the sessions lock"); }
    await new Promise((r) => setTimeout(r, 25));
  }
  release();
  await held;
  return response;
}

describe("Issue #1714 (PR #1722 round 4): a sign-up in flight across the owner's attach keeps no session", () => {
  it("a registration whose account the owner's attach cleared before its session was made is not signed in", async () => {
    const victim = address();
    const ownerSub = subject();
    let attached = false;
    const res = await requestAcrossSessionsLock(
      () => call("post", "/api/auth/register").send({ email: victim, password: ATTACKER_PASSWORD, displayName: "Squatter", firstName: "Squat", lastName: "Ter" }),
      async (tx) => {
        // What the owner's first Google sign-in commits, if it can see the account.
        const [account] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, victim));
        if (!account) return;
        attached = true;
        await connectIdentity(tx, account.id, "google", ownerSub, victim);
        await endUnprovenWaysIn(tx, account.id, { provider: "google", subject: ownerSub });
        await tx.update(usersTable).set({ emailVerifiedAt: new Date() }).where(eq(usersTable.id, account.id));
      },
    );
    const sid = sidOf(res);
    // Either the owner's attach could not see the account yet (it would find
    // nothing to attach to), or it ended everything the sign-up made.
    if (attached) assert.ok(!sid || (await whoIs(sid)) === null, `the sign-up's session survived the attach (status ${res.status})`);
    else assert.equal(res.status, 201, res.text);
  });
});

describe("Issue #1714 (PR #1722 round 4): the link's password step keeps the sign-in's failed-only limit", () => {
  it("more than ten correct verifications from one address leave password sign-in open there", async () => {
    const ip = "198.51.100.177";
    const owners: Array<{ email: string; id: string }> = [];
    for (let i = 0; i < 11; i++) {
      const email = address();
      owners.push({ email, id: (await signUpAs(email)).id });
    }
    for (const o of owners) {
      const res = await call("post", "/api/auth/verify-email").set("CF-Connecting-IP", ip).send({ token: await linkFor(o.id), password: ATTACKER_PASSWORD });
      assert.equal(res.status, 200, res.text);
    }
    const login = await call("post", "/api/auth/local-login").set("CF-Connecting-IP", ip).send({ email: owners[0]!.email, password: ATTACKER_PASSWORD });
    assert.equal(login.status, 200, login.text);
  });
});

describe("Issue #1714 (PR #1722 round 1): a sign-in in flight across the clean-up gets no session", () => {
  it("a password sign-in that checked the password before the owner's attach is refused after it", async () => {
    const victim = address();
    const attacker = await signUpAs(victim);
    const ownerSub = subject();
    const res = await signInAcrossCleanUp(attacker.id, () => passwordSignIn(victim, ATTACKER_PASSWORD), async (tx) => {
      // What the owner's first Google sign-in commits (resolution step 3).
      await connectIdentity(tx, attacker.id, "google", ownerSub, victim);
      await endUnprovenWaysIn(tx, attacker.id, { provider: "google", subject: ownerSub });
      await tx.update(usersTable).set({ emailVerifiedAt: new Date() }).where(eq(usersTable.id, attacker.id));
    });
    assert.equal(res.status, 401, res.text);
    assert.equal(sidOf(res), undefined);
    assert.deepEqual(await sessionsOf(attacker.id), [], "no session survives the clean-up");
  });

  it("a password sign-in that checked the old password before a reset is refused after it", async () => {
    const email = address();
    const holder = await signUpAs(email);
    const res = await signInAcrossCleanUp(holder.id, () => passwordSignIn(email, ATTACKER_PASSWORD), async (tx) => {
      await tx.update(usersTable).set({ passwordHash: await bcrypt.hash("a different password", 4) }).where(eq(usersTable.id, holder.id));
    });
    assert.equal(res.status, 401, res.text);
    assert.equal(sidOf(res), undefined);
  });

  it("a Google sign-in through an identity resolved before the owner's attach disconnected it gets no session", async () => {
    fakeGoogle();
    const victim = address();
    const holderSub = subject();
    const step = await googleCallback(tokens(holderSub, victim, false));
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(step)}`).send({});
    assert.equal(created.status, 200, created.text);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, victim));
    await db.delete(sessionsTable).where(eq(sessionsTable.userId, account!.id));

    const ownerSub = subject();
    const res = await signInAcrossCleanUp(account!.id, () => googleCallback(tokens(holderSub, victim, false)), async (tx) => {
      await connectIdentity(tx, account!.id, "google", ownerSub, victim);
      await endUnprovenWaysIn(tx, account!.id, { provider: "google", subject: ownerSub });
    });
    assert.equal(sidOf(res), undefined, `no session: ${res.headers["location"]}`);
    assert.deepEqual(await sessionsOf(account!.id), [], "no session survives the clean-up");
  });

  it("a password given with the link before a reset changed it verifies nothing after", async () => {
    const email = address();
    const holder = await signUpAs(email);
    const raw = await linkFor(holder.id);
    const res = await signInAcrossCleanUp(holder.id, () => call("post", "/api/auth/verify-email").send({ token: raw, password: ATTACKER_PASSWORD }), async (tx) => {
      await tx.update(usersTable).set({ passwordHash: await bcrypt.hash("a different password", 4) }).where(eq(usersTable.id, holder.id));
    });
    assert.equal(res.status, 401, res.text);
    assert.equal((await userRow(holder.id)).emailVerifiedAt, null);
  });

  it("must not change: a sign-in with nothing changed under the lock still signs in", async () => {
    const email = address();
    const holder = await signUpAs(email);
    const res = await signInAcrossCleanUp(holder.id, () => passwordSignIn(email, ATTACKER_PASSWORD), async () => {});
    assert.equal(res.status, 200, res.text);
  });
});
