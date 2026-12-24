/**
 * Linked sign-in methods (Issue #846, plan docs/plans/PLAN_LINKED_SIGN_IN.md):
 * the invariants of resolving a Google or Apple sign-in by the provider's
 * permanent id, the "Already have an account?" step, completing it, Profile's
 * disconnect, and binding each journey to the browser that started it. Runs
 * the real auth router behind the real auth middleware, eligibility gate and
 * read-only gate, against the test database; only the provider is faked.
 *
 * Prefix convention: "t-linked-".
 */
import { invitePool, joinBySeedInvite } from "./helpers/seedInvite.js";
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Express } from "express";
import request from "supertest";
import bcrypt from "bcryptjs";

import { db } from "@workspace/db";
import { usersTable, sessionsTable, userSignInIdentitiesTable, pendingSignInIdentitiesTable } from "@workspace/db/schema";
import { and, eq, isNull, like } from "drizzle-orm";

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
import { connectIdentity, disconnectSignInMethod } from "../lib/signInIdentities.js";

import type { TokenEndpointResponse, TokenEndpointResponseHelpers, Configuration } from "openid-client";

const PREFIX = "t-linked-";
const PASSWORD = "correct horse battery staple";
const BINDING = `${OAUTH_BINDING_COOKIE}=${TEST_OAUTH_BINDING}`;

// The real app, Origin check and double-submit CSRF included: a bare
// cookie-parsing test app trips CodeQL's missing-CSRF rule
// (.agents/memory/codeql-test-file-triggers.md). These requests carry a
// Bearer token or no session cookie, so the CSRF pair is never asked for.
let app: Express | undefined;
/** Sign-up is by invite (launch Phase 18): each "Create a new account" carries a fresh one. */
const invites = invitePool();
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("linkedSignIn", () => {
before(() => invites.fill());
function makeApp(): Express {
  app ??= createApp();
  return app;
}

const email = () => `${PREFIX}${randomUUID()}@test.local`;

async function createUser(opts: { password?: boolean; google?: boolean; onboarded?: boolean; verified?: boolean; emailAddr?: string } = {}): Promise<{ id: string; email: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  const addr = opts.emailAddr ?? `${id}@test.local`;
  await db.insert(usersTable).values({
    id,
    email: addr,
    displayName: "Linker",
    pronouns: "they/them",
    emailVerifiedAt: opts.verified === false ? null : new Date(),
    onboardingCompletedAt: opts.onboarded === false ? null : new Date(),
    dateOfBirth: "1990-01-01",
    passwordHash: opts.password === false ? null : await bcrypt.hash(PASSWORD, 4),
    googleLinked: opts.google ?? false,
  });
  await acceptCurrentLegal(id);
  await joinBySeedInvite(id);
  return { id, email: addr };
}

async function sessionFor(userId: string, extra: Partial<SessionData> = {}): Promise<string> {
  return createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t", ...extra }, userId);
}

function tokens(sub: string, addr: string, verified: boolean = true): TokenEndpointResponse & TokenEndpointResponseHelpers {
  return {
    access_token: "fake",
    token_type: "bearer",
    claims: () => ({ sub, email: addr, email_verified: verified, given_name: "Lin", family_name: "Ker", picture: null }),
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

/** One Google callback, presented with `cookie` (the binding by default). */
async function googleCallback(t: TokenEndpointResponse & TokenEndpointResponseHelpers, opts: { cookie?: string; connectPending?: boolean } = {}) {
  _setAuthCodeGrantForTest(async () => t);
  const state = randomUUID();
  await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/library", isPopup: false, connectPending: opts.connectPending ?? false });
  const req = request(makeApp()).get("/api/callback/google").query({ code: "c", state });
  return opts.cookie === "" ? req : req.set("Cookie", opts.cookie ?? BINDING);
}

const cookiesOf = (res: request.Response): string[] => [res.headers["set-cookie"] ?? []].flat() as string[];
const sidOf = (res: request.Response): string | undefined =>
  cookiesOf(res).find((c) => c.startsWith("sid="))?.split(";")[0]?.slice("sid=".length);
const pendingCookieOf = (res: request.Response): string | undefined =>
  cookiesOf(res).find((c) => c.startsWith(`${PENDING_IDENTITY_COOKIE}=`) && !c.startsWith(`${PENDING_IDENTITY_COOKIE}=;`))?.split(";")[0];

const identitiesOf = (userId: string) =>
  db.select().from(userSignInIdentitiesTable).where(and(eq(userSignInIdentitiesTable.userId, userId), isNull(userSignInIdentitiesTable.disconnectedAt)));
const usersWithEmail = (addr: string) => db.select().from(usersTable).where(eq(usersTable.email, addr));
const sessionsOf = (userId: string) => db.select().from(sessionsTable).where(eq(sessionsTable.userId, userId));

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.email, `${PREFIX}%`));
  await db.delete(pendingSignInIdentitiesTable).where(like(pendingSignInIdentitiesTable.subject, `${PREFIX}%`));
}

before(cleanup);
after(cleanup);
afterEach(() => {
  _resetAuthCodeGrantForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
  while (restoreEnv.length) restoreEnv.pop()!();
});

describe("resolution: the provider's permanent id, then the first-time verified-email rule", () => {
  it("a connected identity reaches its account whatever email it now carries, verified or not (C6)", async () => {
    fakeGoogle();
    const user = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, "old@other.local"));
    for (const verified of [true, false]) {
      const res = await googleCallback(tokens(sub, `changed-${randomUUID()}@elsewhere.local`, verified));
      assert.equal(res.status, 302);
      assert.equal(res.headers["location"], "/library");
      const sid = sidOf(res);
      assert.ok(sid, "a session is minted");
      const [row] = await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid!));
      assert.equal(row?.userId, user.id, "the session is the connected account's");
    }
  });

  it("a verified claim for a different address never verifies the account's own email", async () => {
    fakeGoogle();
    const user = await createUser({ verified: false });
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, "x@other.local"));
    await googleCallback(tokens(sub, "x@other.local", true));
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.equal(row?.emailVerifiedAt, null);
  });

  it("S7: an unseen identity whose verified email matches reaches the account, even with another identity of the provider connected; S20: an unverified one is refused", async () => {
    fakeGoogle();
    const user = await createUser();
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", `${PREFIX}${randomUUID()}`, "personal@other.local"));
    const unverified = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, user.email, false));
    assert.equal(unverified.headers["location"], "/login?error=unverified_provider_email");
    assert.equal(sidOf(unverified), undefined);
    const second = `${PREFIX}${randomUUID()}`;
    const res = await googleCallback(tokens(second, user.email, true));
    assert.equal(res.headers["location"], "/library");
    assert.equal((await identitiesOf(user.id)).length, 2, "both Google identities are connected");
    assert.ok((await identitiesOf(user.id)).some((i) => i.subject === second), "the second identity is connected");
  });

  it("an unrecognised identity creates nothing: no account, no session, a pending identity bound to this browser", async () => {
    fakeGoogle();
    const addr = email();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, addr));
    assert.equal(res.headers["location"], "/sign-in/connect");
    assert.equal(sidOf(res), undefined);
    assert.equal((await usersWithEmail(addr)).length, 0);
    const pending = pendingCookieOf(res);
    assert.ok(pending, "the pending identity's cookie");
    assert.ok(cookiesOf(res).some((c) => c.startsWith(`${PENDING_IDENTITY_COOKIE}=`) && /HttpOnly/i.test(c)), "HTTP-only");
    const read = await request(makeApp()).get("/api/auth/pending-identity").set("Cookie", pending!);
    assert.equal(read.status, 200);
    assert.equal(read.body.provider, "google");
    assert.equal(read.body.email, addr);
    assert.equal(read.body.signedIn, null);
  });

  it("a disconnected identity is never reattached by email; an older link disconnected before conversion blocks the email rule too", async () => {
    fakeGoogle();
    const user = await createUser({ google: true });
    // The older link, never converted, is disconnected: the email rule must not reattach a Google to it.
    assert.deepEqual(await disconnectSignInMethod(user.id, { provider: "google" }), { ok: true });
    const legacy = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, user.email));
    assert.equal(legacy.headers["location"], "/sign-in/connect");
    assert.equal((await identitiesOf(user.id)).length, 0);

    const other = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, other.id, "google", sub, other.email));
    const [identity] = await identitiesOf(other.id);
    assert.deepEqual(await disconnectSignInMethod(other.id, { identityId: identity!.id }), { ok: true });
    const res = await googleCallback(tokens(sub, other.email));
    assert.equal(res.headers["location"], "/sign-in/connect", "the step, not the account");
    assert.equal(sidOf(res), undefined);
  });

  it("recording an identity at sign-in is part of signing in: an account still being set up converts its older link and signs in", async () => {
    fakeGoogle();
    const user = await createUser({ google: true, onboarded: false, password: false });
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, user.email));
    assert.equal(res.headers["location"], "/library");
    assert.ok(sidOf(res));
    assert.equal((await identitiesOf(user.id)).length, 1, "the older link is converted");
  });
});

describe("each journey is bound to the browser that started it (C5)", () => {
  it("an unused callback forwarded to another browser yields no session, no pending identity and no link", async () => {
    fakeGoogle();
    const user = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, user.email));
    for (const cookie of ["", `${OAUTH_BINDING_COOKIE}=someone-else`]) {
      const known = await googleCallback(tokens(sub, user.email), { cookie });
      assert.equal(known.headers["location"], "/login?error=session_expired");
      assert.equal(sidOf(known), undefined);
      const unknown = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()), { cookie });
      assert.equal(unknown.headers["location"], "/login?error=session_expired");
      assert.equal(pendingCookieOf(unknown), undefined);
    }
    assert.equal((await sessionsOf(user.id)).length, 0);
  });

  it("a pending identity is read and completed only with this browser's cookie", async () => {
    fakeGoogle();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()));
    assert.ok(pendingCookieOf(res));
    assert.equal((await request(makeApp()).get("/api/auth/pending-identity")).status, 404);
    assert.equal((await request(makeApp()).get("/api/auth/pending-identity").set("Cookie", `${PENDING_IDENTITY_COOKIE}=guess`)).status, 404);
    assert.equal((await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(`${PENDING_IDENTITY_COOKIE}=guess`))).status, 404);
  });

  it("\"Not now\" drops the waiting sign-in: nothing is created and the attempt cannot be completed afterwards", async () => {
    fakeGoogle();
    const addr = email();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, addr));
    const cookie = pendingCookieOf(res)!;
    const cancelled = await request(makeApp()).post("/api/auth/pending-identity/cancel").set("Cookie", cookie);
    assert.equal(cancelled.status, 200);
    assert.match(String(cancelled.headers["set-cookie"]), new RegExp(`${PENDING_IDENTITY_COOKIE}=;`));
    assert.equal((await db.select().from(pendingSignInIdentitiesTable).where(eq(pendingSignInIdentitiesTable.email, addr))).length, 0);
    assert.equal((await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(cookie))).status, 404);
    assert.equal((await usersWithEmail(addr)).length, 0);
  });

  it("an expired pending identity does nothing", async () => {
    fakeGoogle();
    const addr = email();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, addr));
    await db.update(pendingSignInIdentitiesTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(pendingSignInIdentitiesTable.email, addr));
    const created = await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(pendingCookieOf(res)!));
    assert.equal(created.status, 404);
    assert.equal(created.body.code, "PENDING_EXPIRED");
    assert.equal((await usersWithEmail(addr)).length, 0);
  });
});

describe("completing the step", () => {
  it("Create makes one account with the identity, signed in; a taken email is refused and the attempt survives", async () => {
    fakeGoogle();
    const addr = email();
    const sub = `${PREFIX}${randomUUID()}`;
    const res = await googleCallback(tokens(sub, addr));
    const created = await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(pendingCookieOf(res)!));
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.redirect, "/onboard?returnTo=%2Flibrary&signup=google");
    const [user] = await usersWithEmail(addr);
    assert.ok(user?.emailVerifiedAt, "a verified claim verifies the new account (S7)");
    assert.equal(user?.googleLinked, true);
    assert.deepEqual((await identitiesOf(user!.id)).map((i) => i.subject), [sub]);
    assert.ok(sidOf(created));

    // A different Google identity carrying an address an account already holds, that the email rule could not attach.
    const owner = await createUser({ google: true });
    await disconnectSignInMethod(owner.id, { provider: "google" });
    const again = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, owner.email));
    const refused = await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(pendingCookieOf(again)!));
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "EMAIL_TAKEN");
    assert.equal((await usersWithEmail(owner.email)).length, 1);
    assert.equal((await request(makeApp()).get("/api/auth/pending-identity").set("Cookie", pendingCookieOf(again)!)).status, 200, "the attempt survives a refusal");
  });

  it("two browsers completing one identity: one wins, the other leaves no account, identity or session", async () => {
    fakeGoogle();
    const sub = `${PREFIX}${randomUUID()}`;
    const a = await googleCallback(tokens(sub, email()));
    const addrB = email();
    const b = await googleCallback(tokens(sub, addrB));
    const winner = await createUser();
    const winnerSid = await sessionFor(winner.id, { signInMethod: "password", signedInAt: Date.now() });
    const connected = await request(makeApp())
      .post("/api/auth/pending-identity/connect")
      .set("authorization", `Bearer ${winnerSid}`)
      .set("Cookie", pendingCookieOf(a)!)
      .send({});
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    const created = await request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", invites.with(pendingCookieOf(b)!));
    assert.equal(created.status, 409);
    assert.equal(created.body.code, "CONNECTED_ELSEWHERE");
    assert.equal((await usersWithEmail(addrB)).length, 0, "the account insert rolled back");
    const owners = await db.select().from(userSignInIdentitiesTable).where(eq(userSignInIdentitiesTable.subject, sub));
    assert.deepEqual(owners.map((o) => o.userId), [winner.id]);
  });

  it("Sign in and connect: the target is the session's account, and a password account that signed in with a provider gives its password", async () => {
    fakeGoogle();
    const sub = `${PREFIX}${randomUUID()}`;
    const res = await googleCallback(tokens(sub, "hidden@privaterelay.example"));
    const pending = pendingCookieOf(res)!;
    const user = await createUser();
    const viaApple = await sessionFor(user.id, { signInMethod: "apple", signedInAt: Date.now() });
    const ask = (body: object) => request(makeApp()).post("/api/auth/pending-identity/connect").set("authorization", `Bearer ${viaApple}`).set("Cookie", pending).send(body);

    const read = await request(makeApp()).get("/api/auth/pending-identity").set("authorization", `Bearer ${viaApple}`).set("Cookie", pending);
    assert.equal(read.body.signedIn.needsPassword, true);
    assert.equal((await ask({})).body.code, "PASSWORD_REQUIRED");
    assert.equal((await ask({ password: "wrong" })).status, 401);
    assert.equal((await identitiesOf(user.id)).length, 0);
    const ok = await ask({ password: PASSWORD, userId: "someone-else" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.returnTo, "/library");
    assert.deepEqual((await identitiesOf(user.id)).map((i) => [i.subject, i.email]), [[sub, "hidden@privaterelay.example"]]);
    // The connected identity now opens the account, whatever its email.
    const later = await googleCallback(tokens(sub, "hidden@privaterelay.example"));
    assert.equal(later.headers["location"], "/library");
  });

  it("a password just used to sign in is the proof: the step asks for no other, and connects", async () => {
    fakeGoogle();
    const sub = `${PREFIX}${randomUUID()}`;
    const pending = pendingCookieOf(await googleCallback(tokens(sub, email())))!;
    const user = await createUser();
    const auth = `Bearer ${await sessionFor(user.id, { signInMethod: "password", signedInAt: Date.now() })}`;
    const read = await request(makeApp()).get("/api/auth/pending-identity").set("authorization", auth).set("Cookie", pending);
    assert.deepEqual(read.body.signedIn, { email: user.email, needsPassword: false });
    const connected = await request(makeApp()).post("/api/auth/pending-identity/connect").set("authorization", auth).set("Cookie", pending).send({});
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    assert.deepEqual((await identitiesOf(user.id)).map((i) => i.subject), [sub]);
  });

  it("the step's own sign-in, when it reaches an account, signs in and returns to the step", async () => {
    fakeGoogle();
    const user = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, user.email));
    const res = await googleCallback(tokens(sub, user.email), { connectPending: true });
    assert.equal(res.headers["location"], "/sign-in/connect");
    assert.equal((await sessionsOf(user.id)).length, 1);
  });

  it("an account that cannot act, or a session with no proof, connects nothing and keeps the attempt", async () => {
    fakeGoogle();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()));
    const pending = pendingCookieOf(res)!;
    const unonboarded = await createUser({ onboarded: false });
    const gate = await request(makeApp()).post("/api/auth/pending-identity/connect")
      .set("authorization", `Bearer ${await sessionFor(unonboarded.id, { signInMethod: "password", signedInAt: Date.now() })}`)
      .set("Cookie", pending).send({});
    assert.equal(gate.status, 403);
    assert.equal(gate.body.code, "ONBOARDING_REQUIRED");

    const passwordless = await createUser({ password: false, google: true });
    const stale = await request(makeApp()).post("/api/auth/pending-identity/connect")
      .set("authorization", `Bearer ${await sessionFor(passwordless.id, { signInMethod: "google", signedInAt: Date.now() - 11 * 60 * 1000 })}`)
      .set("Cookie", pending).send({});
    assert.equal(stale.status, 401);
    assert.equal(stale.body.code, "REAUTH_REQUIRED");
    assert.equal((await identitiesOf(unonboarded.id)).length + (await identitiesOf(passwordless.id)).filter((i) => i.subject?.startsWith(PREFIX)).length, 0);
    assert.equal((await request(makeApp()).get("/api/auth/pending-identity").set("Cookie", pending)).status, 200, "the attempt survives");
  });

  it("the step's own sign-in, when itself unrecognised, creates nothing and keeps the original attempt", async () => {
    fakeGoogle();
    const res = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()));
    const pending = pendingCookieOf(res)!;
    const step = await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()), { connectPending: true, cookie: `${BINDING}; ${pending}` });
    assert.equal(step.headers["location"], "/sign-in/connect?error=not_recognised");
    assert.equal(pendingCookieOf(step), undefined, "no second pending identity");
    assert.equal((await request(makeApp()).get("/api/auth/pending-identity").set("Cookie", pending)).status, 200);
  });
});

describe("disconnecting", () => {
  it("the last way in cannot be removed, including by two disconnects at once", async () => {
    const user = await createUser({ password: false });
    const subs = [`${PREFIX}${randomUUID()}`, `${PREFIX}${randomUUID()}`];
    for (const sub of subs) await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, user.email));
    const ids = (await identitiesOf(user.id)).map((i) => i.id);
    const outcomes = await Promise.all(ids.map((identityId) => disconnectSignInMethod(user.id, { identityId })));
    assert.equal(outcomes.filter((o) => o.ok).length, 1, "exactly one disconnect succeeds");
    assert.equal((await identitiesOf(user.id)).length, 1, "one way in remains");
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.equal(row?.googleLinked, true);
  });

  it("through the route: a disconnected method's flag clears when none of its provider remain", async () => {
    const user = await createUser();
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", `${PREFIX}${randomUUID()}`, user.email));
    const [identity] = await identitiesOf(user.id);
    const sid = await sessionFor(user.id, { signInMethod: "password", signedInAt: Date.now() });
    const listed = await request(makeApp()).get("/api/auth/sign-in-methods").set("authorization", `Bearer ${sid}`);
    assert.deepEqual(listed.body.identities.map((i: { id: number }) => i.id), [identity!.id]);
    assert.equal(listed.body.hasConnectProof, true);
    const res = await request(makeApp()).delete("/api/auth/unlink-provider").set("authorization", `Bearer ${sid}`).send({ identityId: identity!.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [row] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
    assert.equal(row?.googleLinked, false);
  });

  it("two reconnects of one disconnected identity: exactly one account owns it", async () => {
    const first = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, first.id, "google", sub, first.email));
    const [identity] = await identitiesOf(first.id);
    await disconnectSignInMethod(first.id, { identityId: identity!.id });
    const [a, b] = [await createUser(), await createUser()];
    const outcomes = await Promise.all([a, b].map((u) => db.transaction((tx) => connectIdentity(tx, u.id, "google", sub, null))));
    assert.deepEqual(outcomes.slice().sort(), ["connected", "connected_elsewhere"]);
    const owners = await db.select().from(userSignInIdentitiesTable).where(eq(userSignInIdentitiesTable.subject, sub));
    assert.equal(owners.length, 1);
    assert.equal(owners[0]!.disconnectedAt, null);
  });
});

describe("\"Last used\" and proof", () => {
  it("a password sign-in marks the device's last method and counts as a password confirmation", async () => {
    const user = await createUser();
    const res = await request(makeApp()).post("/api/auth/local-login").send({ email: user.email, password: PASSWORD });
    assert.equal(res.status, 200);
    assert.ok(cookiesOf(res).some((c) => c.startsWith("oh_last_sign_in=password") && !/HttpOnly/i.test(c)), "readable by the web app");
    const [session] = await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sidOf(res)!));
    assert.equal((session?.sess as unknown as SessionData).signInMethod, "password");
  });

  it("a provider sign-in keeps its session across sites and marks the device's last method; one that reaches no account marks nothing", async () => {
    fakeGoogle();
    const user = await createUser();
    const sub = `${PREFIX}${randomUUID()}`;
    await db.transaction((tx) => connectIdentity(tx, user.id, "google", sub, user.email));
    const marks = (res: request.Response) => cookiesOf(res).filter((c) => c.startsWith("oh_last_sign_in="));
    const res = await googleCallback(tokens(sub, user.email));
    assert.match(cookiesOf(res).find((c) => c.startsWith("sid=")) ?? "", /SameSite=None/i, "Apple's cross-site return, when connecting it later, carries the session");
    const signedIn = marks(res);
    assert.equal(signedIn.length, 1);
    assert.match(signedIn[0]!, /^oh_last_sign_in=google;(?!.*HttpOnly)/i, "readable by the web app");
    assert.deepEqual(marks(await googleCallback(tokens(`${PREFIX}${randomUUID()}`, email()))), []);
  });

  it("connect-proof confirms a password on the session; a wrong one confirms nothing", async () => {
    const user = await createUser();
    const sid = await sessionFor(user.id, { signInMethod: "google", signedInAt: Date.now() });
    const app = makeApp();
    assert.equal((await request(app).post("/api/auth/connect-proof").set("authorization", `Bearer ${sid}`).send({ password: "nope" })).status, 401);
    let listed = await request(app).get("/api/auth/sign-in-methods").set("authorization", `Bearer ${sid}`);
    assert.equal(listed.body.hasConnectProof, false);
    assert.equal((await request(app).post("/api/auth/connect-proof").set("authorization", `Bearer ${sid}`).send({ password: PASSWORD })).status, 200);
    listed = await request(app).get("/api/auth/sign-in-methods").set("authorization", `Bearer ${sid}`);
    assert.equal(listed.body.hasConnectProof, true);
  });
});
});
