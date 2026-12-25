/**
 * What proving an address does to the account's other ways in. Verifying it, by
 * the emailed link or by a first Google or Apple sign-in, signs its holder in
 * and ends nothing: owning the inbox is owning the account (David, Issue #2104,
 * which reverses Issue #1714 there). A password reset on an address never
 * verified still ends every other way in (Issue #1714). Runs the real routes
 * behind the real auth middleware, eligibility gate and read-only gate against
 * the test database; only the provider is faked (the same seams as
 * linkedSignIn.test.ts).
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
import { endUnprovenWaysIn } from "../lib/signInIdentities.js";
import { endSignupLinks } from "../lib/signupLink.js";
import { sendVerificationEmail } from "../lib/accountEmails.js";
import type { DbTransaction } from "../lib/auth.js";

import type { TokenEndpointResponse, TokenEndpointResponseHelpers, Configuration } from "openid-client";

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

const PREFIX = "t-unproven-";
const SIGN_UP_PASSWORD = "the sign-up's own password";
const BINDING = `${OAUTH_BINDING_COOKIE}=${TEST_OAUTH_BINDING}`;

// The real app (Origin check and double-submit CSRF included), as
// passwordHardening.test.ts drives it: a bare cookie-parsing test app trips
// CodeQL's missing-CSRF rule (.agents/memory/codeql-test-file-triggers.md).
const CSRF = "unproven-csrf";
let app: Express | undefined;
let ipCounter = 0;
type Method = "get" | "post" | "patch";
/** One request to the real app, with its own IP (sign-up and sign-in are rate limited per IP) and the CSRF pair. */
/** Sign-up is by invite (launch Phase 18): each sign-up request carries a fresh one. */
const invites = invitePool();
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("unprovenSignUp", () => {
before(() => invites.fill());
const SIGN_UPS = new Set(["/api/auth/register", "/api/auth/pending-identity/create"]);
function call(method: Method, path: string, cookie: string = "") {
  app ??= createApp();
  ipCounter += 1;
  if (SIGN_UPS.has(path)) cookie = invites.with(cookie);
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

/** A sign-up with a password, through the real route. */
async function signUpAs(email: string): Promise<{ id: string; sid: string }> {
  const res = await call("post", "/api/auth/register")
    .send({ email, password: SIGN_UP_PASSWORD, displayName: "Squatter", firstName: "Squat", lastName: "Ter" });
  assert.equal(res.status, 201, res.text);
  const sid = sidOf(res);
  assert.ok(sid, "the sign-up is signed in");
  return { id: res.body.user.id as string, sid };
}

/** An account made with a Google sign-in that did not vouch for its address. */
async function googleSignUp(email: string): Promise<{ sub: string; id: string; sid: string }> {
  const sub = subject();
  const step = await googleCallback(tokens(sub, email, false));
  const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(step)}`).send({});
  assert.equal(created.status, 200, created.text);
  const [account] = await db.select().from(usersTable).where(eq(usersTable.email, email));
  assert.equal(account!.emailVerifiedAt, null, "an unvouched address is not verified");
  return { sub, id: account!.id, sid: sidOf(created)! };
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
}

before(cleanup);
after(cleanup);
afterEach(() => {
  _resetAuthCodeGrantForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
  while (restoreEnv.length) restoreEnv.pop()!();
});

describe("Issue #2104: a first Google sign-in to an account whose address was never verified", () => {
  it("verifies the address and leaves the sign-up's password and session working", async () => {
    fakeGoogle();
    const email = address();
    const signUp = await signUpAs(email);
    const sub = subject();
    const res = await googleCallback(tokens(sub, email, true));
    assert.equal(res.headers["location"], "/library", res.text);
    assert.equal(await whoIs(sidOf(res)!), signUp.id, "signed in to the account the address names (S7)");
    assert.ok((await userRow(signUp.id)).emailVerifiedAt);
    assert.equal(await whoIs(signUp.sid), signUp.id, "the sign-up's session stays");
    assert.equal((await passwordSignIn(email, SIGN_UP_PASSWORD)).status, 200, "the sign-up's password still signs in");
    assert.deepEqual((await identitiesOf(signUp.id)).map((i) => i.subject), [sub]);
  });

  it("leaves an identity already connected to it connected and working", async () => {
    fakeGoogle();
    const email = address();
    const { sub: firstSub, id, sid } = await googleSignUp(email);
    const res = await googleCallback(tokens(subject(), email, true));
    assert.equal(await whoIs(sidOf(res)!), id);
    assert.equal(await whoIs(sid), id, "the first session stays");
    const again = await googleCallback(tokens(firstSub, "anything@test.local", true));
    assert.equal(await whoIs(sidOf(again)!), id, "the first identity still signs in");
  });

  it("must not change: a verified account's first Google sign-in by email keeps its password and sessions", async () => {
    fakeGoogle();
    const id = `${PREFIX}${randomUUID()}`;
    const email = address();
    await db.insert(usersTable).values({
      id, email, displayName: "Owner", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
      dateOfBirth: "1990-01-01", passwordHash: await bcrypt.hash(SIGN_UP_PASSWORD, 4),
    });
    await acceptCurrentLegal(id);
    await joinBySeedInvite(id);
    const earlier = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);

    const res = await googleCallback(tokens(subject(), email, true));
    assert.equal(await whoIs(sidOf(res)!), id);
    assert.ok((await userRow(id)).passwordHash, "the password stays");
    assert.equal(await whoIs(earlier), id, "the earlier session stays");
    assert.equal((await passwordSignIn(email, SIGN_UP_PASSWORD)).status, 200);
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

describe("Issue #2104: the verification link signs its holder in", () => {
  it("from a browser signed in to nothing: verified, signed in, and the password still works", async () => {
    const email = address();
    const signUp = await signUpAs(email);
    const res = await followLink(await linkFor(signUp.id));
    assert.equal(res.status, 200, res.text);
    assert.ok((await userRow(signUp.id)).emailVerifiedAt);
    assert.equal(await whoIs(sidOf(res)!), signUp.id);
    assert.equal(await whoIs(signUp.sid), signUp.id, "the window that signed up stays signed in");
    assert.equal((await passwordSignIn(email, SIGN_UP_PASSWORD)).status, 200);
  });

  it("an account made with Google and no password: signed in, and Google still works", async () => {
    fakeGoogle();
    const { sub, id } = await googleSignUp(address());
    const res = await followLink(await linkFor(id));
    assert.equal(res.status, 200, res.text);
    assert.equal(await whoIs(sidOf(res)!), id);
    assert.equal(await whoIs(sidOf(await googleCallback(tokens(sub, "anything@test.local", false)))!), id);
  });

  it("from a browser signed in to another account: that browser becomes the link's account, the other stays as it was", async () => {
    const signUp = await signUpAs(address());
    const other = await signUpAs(address());
    const res = await followLink(await linkFor(signUp.id), `sid=${other.sid}`);
    assert.equal(res.status, 200, res.text);
    assert.equal(await whoIs(sidOf(res)!), signUp.id);
    assert.equal((await userRow(other.id)).emailVerifiedAt, null);
    assert.equal(await whoIs(other.sid), other.id);
  });

  it("every other link of the account ends with it: a second one says already verified and signs nobody in", async () => {
    const signUp = await signUpAs(address());
    const [first, second] = [await linkFor(signUp.id), await linkFor(signUp.id)];
    assert.equal((await followLink(first)).status, 200);
    for (const raw of [first, second]) {
      const again = await followLink(raw);
      assert.equal(again.body.status, "already_verified");
      assert.equal(again.body.signedInHere, false);
      assert.equal("returnTo" in again.body, false, "the page they signed up from is not told to a stranger");
      assert.equal(sidOf(again), undefined);
    }
    assert.equal((await followLink(second, `sid=${signUp.sid}`)).body.signedInHere, true);
  });

  it("verified another way since: the link signs nobody in and the date stays", async () => {
    fakeGoogle();
    const email = address();
    const signUp = await signUpAs(email);
    const raw = await linkFor(signUp.id);
    await googleCallback(tokens(subject(), email, true));
    const verifiedAt = (await userRow(signUp.id)).emailVerifiedAt;
    const res = await followLink(raw);
    assert.equal(res.body.status, "already_verified");
    assert.equal(sidOf(res), undefined);
    assert.equal((await userRow(signUp.id)).emailVerifiedAt?.getTime(), verifiedAt?.getTime());
  });

  it("loaded by another site, it verifies nothing and signs nobody in; from our own page it does", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    for (const site of ["cross-site", "same-site", "none"]) {
      const res = await followLink(raw).set("Sec-Fetch-Site", site);
      assert.equal(res.status, 400, site);
      assert.equal(sidOf(res), undefined);
    }
    assert.equal((await userRow(signUp.id)).emailVerifiedAt, null);
    assert.ok(sidOf(await followLink(raw).set("Sec-Fetch-Site", "same-origin")));
  });

  it("two clicks at once make one session", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    const before = (await sessionsOf(signUp.id)).length;
    const both = await Promise.all([followLink(raw), followLink(raw)]);
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    assert.equal(both.filter((r) => sidOf(r)).length, 1);
    assert.equal((await sessionsOf(signUp.id)).length, before + 1);
  });

  it("expired: verifies nothing and signs nobody in", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    await db.update(emailVerificationTokensTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(emailVerificationTokensTable.userId, signUp.id));
    const res = await followLink(raw);
    assert.equal(res.status, 400);
    assert.equal(sidOf(res), undefined);
    assert.equal((await userRow(signUp.id)).emailVerifiedAt, null);
  });
});

describe("Issue #2104: what lands while a link is being followed", () => {
  it("a suspension: nothing verified, nobody signed in, and the link works after the unsuspend", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    const before = (await sessionsOf(signUp.id)).length;
    const res = await requestAcrossAccountLock(signUp.id, () => followLink(raw), async (tx) => {
      await tx.update(usersTable).set({ suspendedAt: new Date() }).where(eq(usersTable.id, signUp.id));
    });
    assert.equal(res.status, 403, res.text);
    assert.equal(sidOf(res), undefined);
    assert.equal((await sessionsOf(signUp.id)).length, before);
    assert.equal((await userRow(signUp.id)).emailVerifiedAt, null);
    await db.update(usersTable).set({ suspendedAt: null }).where(eq(usersTable.id, signUp.id));
    assert.ok(sidOf(await followLink(raw)));
  });

  it("a change of address that ends the links: the old address's link signs nobody in", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    const res = await requestAcrossAccountLock(signUp.id, () => followLink(raw), async (tx) => {
      await tx.update(usersTable).set({ email: address() }).where(eq(usersTable.id, signUp.id));
      await endSignupLinks(tx, signUp.id);
    });
    assert.equal(res.status, 400, res.text);
    assert.equal(sidOf(res), undefined);
    assert.equal((await userRow(signUp.id)).emailVerifiedAt, null);
  });
});

describe("Issue #2104: a link is made only for the account's own unverified address", () => {
  const linksOf = (userId: string) => db.select().from(emailVerificationTokensTable).where(eq(emailVerificationTokensTable.userId, userId));

  it("none for an address the account no longer has, nor for one already verified", async () => {
    const email = address();
    const signUp = await signUpAs(email);
    // Sign-up sends its own link without waiting for it.
    while ((await linksOf(signUp.id)).length === 0) await new Promise((r) => setTimeout(r, 20));
    const before = (await linksOf(signUp.id)).length;
    assert.equal(await sendVerificationEmail(signUp.id, address()), "changed");
    await db.update(usersTable).set({ emailVerifiedAt: new Date() }).where(eq(usersTable.id, signUp.id));
    assert.equal(await sendVerificationEmail(signUp.id, email), "verified");
    assert.equal((await linksOf(signUp.id)).length, before);
  });

  it("an admin's change of address ends the links sent to the old one", async () => {
    const signUp = await signUpAs(address());
    const raw = await linkFor(signUp.id);
    const adminId = `${PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values({
      id: adminId, email: address(), displayName: "Admin", isAdmin: true, emailVerifiedAt: new Date(),
      onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
    });
    await acceptCurrentLegal(adminId);
    await joinBySeedInvite(adminId);
    const adminSid = await createSession({ user: { id: adminId } as unknown as SessionData["user"], access_token: "t", isAdmin: true }, adminId);
    const edit = await call("patch", `/api/admin/users/${signUp.id}`, `sid=${adminSid}`).send({ email: address() });
    assert.equal(edit.status, 200, edit.text);
    const res = await followLink(raw);
    assert.equal(res.status, 400, res.text);
    assert.equal(sidOf(res), undefined);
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
async function requestAcrossAccountLock(userId: string, signIn: () => PromiseLike<request.Response>, cleanUp: (tx: DbTransaction) => Promise<void>): Promise<request.Response> {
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

describe("Issue #1714 (PR #1722 round 4): a sign-up in flight across a reset keeps no session", () => {
  it("a registration whose account a reset cleared before its session was made is not signed in", async () => {
    const victim = address();
    let cleared = false;
    const res = await requestAcrossSessionsLock(
      () => call("post", "/api/auth/register").send({ email: victim, password: SIGN_UP_PASSWORD, displayName: "Squatter", firstName: "Squat", lastName: "Ter" }),
      async (tx) => {
        // What a reset commits, if it can see the account.
        const [account] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, victim));
        if (!account) return;
        cleared = true;
        await endUnprovenWaysIn(tx, account.id);
      },
    );
    const sid = sidOf(res);
    // A sign-up that died waiting on the reset proves nothing about its session.
    assert.ok(res.status < 500, res.text);
    // Either the reset could not see the account yet, or it ended everything the sign-up made.
    if (cleared) assert.ok(!sid || (await whoIs(sid)) === null, `the sign-up's session survived the reset (status ${res.status})`);
    else assert.equal(res.status, 201, res.text);
  });
});

describe("Issue #1714 (PR #1722 round 1): a sign-in in flight across the clean-up gets no session", () => {
  it("a password sign-in that checked the password before the clean-up is refused after it", async () => {
    const victim = address();
    const attacker = await signUpAs(victim);
    const res = await requestAcrossAccountLock(attacker.id, () => passwordSignIn(victim, SIGN_UP_PASSWORD), async (tx) => {
      await endUnprovenWaysIn(tx, attacker.id);
    });
    assert.equal(res.status, 401, res.text);
    assert.equal(sidOf(res), undefined);
    assert.deepEqual(await sessionsOf(attacker.id), [], "no session survives the clean-up");
  });

  it("a password sign-in that checked the old password before a reset is refused after it", async () => {
    const email = address();
    const holder = await signUpAs(email);
    const res = await requestAcrossAccountLock(holder.id, () => passwordSignIn(email, SIGN_UP_PASSWORD), async (tx) => {
      await tx.update(usersTable).set({ passwordHash: await bcrypt.hash("a different password", 4) }).where(eq(usersTable.id, holder.id));
    });
    assert.equal(res.status, 401, res.text);
    assert.equal(sidOf(res), undefined);
  });

  it("a Google sign-in through an identity resolved before a reset disconnected it gets no session", async () => {
    fakeGoogle();
    const victim = address();
    const holderSub = subject();
    const step = await googleCallback(tokens(holderSub, victim, false));
    const created = await call("post", "/api/auth/pending-identity/create", `${BINDING}; ${pendingCookieOf(step)}`).send({});
    assert.equal(created.status, 200, created.text);
    const [account] = await db.select().from(usersTable).where(eq(usersTable.email, victim));
    await db.delete(sessionsTable).where(eq(sessionsTable.userId, account!.id));

    const res = await requestAcrossAccountLock(account!.id, () => googleCallback(tokens(holderSub, victim, false)), async (tx) => {
      await endUnprovenWaysIn(tx, account!.id);
    });
    assert.equal(sidOf(res), undefined, `no session: ${res.headers["location"]}`);
    assert.deepEqual(await sessionsOf(account!.id), [], "no session survives the clean-up");
  });

  it("must not change: a sign-in with nothing changed under the lock still signs in", async () => {
    const email = address();
    const holder = await signUpAs(email);
    const res = await requestAcrossAccountLock(holder.id, () => passwordSignIn(email, SIGN_UP_PASSWORD), async () => {});
    assert.equal(res.status, 200, res.text);
  });
});
});
