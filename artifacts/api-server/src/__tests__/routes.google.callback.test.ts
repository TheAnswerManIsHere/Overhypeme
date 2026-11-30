/**
 * End-to-end integration test for the Google OAuth callback route:
 *   GET /api/callback/google
 *
 * Design goals
 * ────────────
 * 1. The token-exchange step (`oidc.authorizationCodeGrant`) is mocked via
 *    `_setAuthCodeGrantForTest` (routes/auth.ts) so no real Google token
 *    endpoint is required.
 *
 * 2. The OIDC discovery HTTP call is stubbed via `_setClientDiscoveryForTest`
 *    (lib/auth.ts) for tests that reach `getGoogleConfig()`.  Fake
 *    GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET env vars satisfy the call-site
 *    guard without real credentials.
 *
 * 3. Everything else — pending-state lookup, upsertUser, session creation,
 *    cookie writing — runs against the real test database.
 *
 * Prefix convention: "tgooglecb-" (uses `-` not `_` so LIKE wildcards in
 * cleanup cannot accidentally match rows owned by sibling test files). See
 * authMiddleware.test.ts for the full convention.
 */

import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, sessionsTable, adminConfigTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";

import authRouter, {
  OAUTH_BINDING_COOKIE,
  PENDING_IDENTITY_COOKIE,
  TEST_OAUTH_BINDING,
  _storePendingStateForTest,
  _setAuthCodeGrantForTest,
  _resetAuthCodeGrantForTest,
} from "../routes/auth.js";

import {
  _setClientDiscoveryForTest,
  _resetClientDiscoveryForTest,
  _resetGoogleConfigCacheForTest,
} from "../lib/auth.js";

import { __acceptForTests, __resetReadOnlyForTests } from "../lib/readOnlyMode.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { _resetPersonalNameValidatorCache } from "../lib/validators/personalName.js";

import type {
  TokenEndpointResponse,
  TokenEndpointResponseHelpers,
  Configuration,
} from "openid-client";

const USER_PREFIX = "tgooglecb-";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  // This app is the browser that started each journey (Issue #846, C5).
  app.use((req, _res, next) => { req.cookies[OAUTH_BINDING_COOKIE] ??= TEST_OAUTH_BINDING; next(); });
  app.use((req, _res, next) => {
    req.isAuthenticated = function (this: typeof req) {
      return this.user != null;
    } as typeof req.isAuthenticated;
    next();
  });
  app.use("/api", authRouter);
  return app;
}

/**
 * A first Google sign-in stops at the "Already have an account?" step and
 * creates nothing (Issue #846); "Create a new account" there makes the account.
 */
async function createAtStep(res: request.Response): Promise<request.Response> {
  assert.equal(res.status, 302, `the callback redirects (${res.status})`);
  assert.match(res.headers["location"] ?? "", /\/sign-in\/connect$/, "a first sign-in goes to the step");
  const cookie = ([res.headers["set-cookie"] ?? []].flat() as string[]).find((c) => c.startsWith(`${PENDING_IDENTITY_COOKIE}=`));
  assert.ok(cookie, "a pending identity is stored for this browser");
  return request(makeApp()).post("/api/auth/pending-identity/create").set("Cookie", cookie.split(";")[0]!);
}

const setsSid = (res: request.Response): boolean =>
  ([res.headers["set-cookie"] ?? []].flat() as string[]).some((c) => c.startsWith("sid="));

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.email, `${USER_PREFIX}%`));
}

/** Set minimal Google env vars so `getGoogleConfig()` does not throw.
 *  Returns a restore function that resets them to their prior values. */
function applyFakeGoogleEnv(): () => void {
  const prev = {
    GOOGLE_CLIENT_ID:     process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  };
  process.env.GOOGLE_CLIENT_ID     = "fake-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "fake-google-client-secret";
  return () => { Object.assign(process.env, prev); };
}

// Google's ID token carries `email_verified` as a boolean; a real sign-in has
// it true. `emailVerified` lets a test send an unverified or absent claim.
function makeFakeTokens(
  email: string,
  emailVerified: boolean | "absent" = true,
  names: { given: string; family: string } = { given: "Test", family: "User" },
): TokenEndpointResponse & TokenEndpointResponseHelpers {
  return {
    access_token: "fake-access-token",
    token_type:   "bearer",
    claims() {
      return {
        sub:         `google|${randomUUID()}`,
        email,
        ...(emailVerified === "absent" ? {} : { email_verified: emailVerified }),
        given_name:  names.given,
        family_name: names.family,
        picture:     null,
        aud:         "fake-google-client-id",
        iss:         "https://accounts.google.com",
        iat:         Math.floor(Date.now() / 1000),
        exp:         Math.floor(Date.now() / 1000) + 3600,
      };
    },
  } as unknown as TokenEndpointResponse & TokenEndpointResponseHelpers;
}

function makeFakeDiscovery(): typeof import("openid-client").discovery {
  return async () => ({} as Configuration);
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────

before(cleanup);
after(async () => {
  await cleanup();
  _resetAuthCodeGrantForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
});

afterEach(() => {
  __resetReadOnlyForTests();
  _resetAuthCodeGrantForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("GET /api/callback/google", () => {
  it("redirects without a 500 when code and state are missing", async () => {
    const app = makeApp();
    const res = await request(app).get("/api/callback/google");
    assert.notEqual(res.status, 500, `Expected no 500, got ${res.status}`);
    assert.equal(res.status, 302);
    assert.match(res.headers["location"] ?? "", /login\/google/);
  });

  it("redirects without a 500 when state is unknown (expired/never stored)", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    _setAuthCodeGrantForTest(
      async () => makeFakeTokens(`${USER_PREFIX}${randomUUID()}@test.local`),
    );

    try {
      const app = makeApp();
      const res = await request(app)
        .get("/api/callback/google")
        .query({ code: "fake-code", state: "unknown-state-that-was-never-stored" });

      assert.notEqual(res.status, 500, `Expected no 500, got ${res.status}`);
      assert.equal(res.status, 302);
      assert.match(res.headers["location"] ?? "", /\/login\?error=session_expired/);
    } finally {
      restoreEnv();
    }
  });

  it("a first sign-in creates nothing at the callback; \"Create a new account\" signs in the new account", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    _setAuthCodeGrantForTest(
      async () => makeFakeTokens(`${USER_PREFIX}${randomUUID()}@test.local`),
    );

    const state = randomUUID();
    await _storePendingStateForTest(state, {
      codeVerifier: "test-verifier",
      nonce:        "test-nonce",
      returnTo:     "/",
      isPopup:      false,
    });

    try {
      const app = makeApp();
      const res = await request(app)
        .get("/api/callback/google")
        .query({ code: "fake-google-code", state });

      assert.notEqual(
        res.status, 500,
        `Expected no 500, got ${res.status}: ${JSON.stringify(res.body)}`,
      );
      assert.ok(!setsSid(res), "no session before the person chooses");
      const created = await createAtStep(res);
      assert.equal(created.status, 200, JSON.stringify(created.body));
      assert.match(created.body.redirect, /^\/onboard\?returnTo=%2F&signup=google$/);
      assert.ok(setsSid(created), "Create must set a 'sid' session cookie");
    } finally {
      restoreEnv();
    }
  });

  it("creates a user row and a session row in the database", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());

    const testEmail = `${USER_PREFIX}${randomUUID()}@test.local`;
    _setAuthCodeGrantForTest(async () => makeFakeTokens(testEmail));

    const state = randomUUID();
    await _storePendingStateForTest(state, {
      codeVerifier: "test-verifier-2",
      nonce:        "test-nonce-2",
      returnTo:     "/dashboard",
      isPopup:      false,
    });

    try {
      const app = makeApp();
      const res = await request(app)
        .get("/api/callback/google")
        .query({ code: "fake-google-code-2", state });
      assert.equal((await db.select().from(usersTable).where(eq(usersTable.email, testEmail))).length, 0, "nothing exists before Create");
      assert.equal((await createAtStep(res)).status, 200);

      const users = await db
        .select()
        .from(usersTable)
        .where(like(usersTable.email, `${USER_PREFIX}%`));

      assert.ok(users.length > 0, "A user row should have been created");

      const createdUser = users.find((u) => u.email === testEmail);
      assert.ok(createdUser, `User with email ${testEmail} should exist`);
      assert.ok(createdUser.googleLinked, "googleLinked should be true");
      assert.equal(createdUser.registeredUnderOnboarding, true, "a first sign-in is a registration the never-onboarded clean-up may select (0118)");

      const sessions = await db
        .select()
        .from(sessionsTable)
        .where(eq(sessionsTable.userId, createdUser.id));

      assert.ok(sessions.length > 0, "A session row should have been created");
    } finally {
      restoreEnv();
    }
  });

  it("an account that already existed is not marked as a new registration when it signs in with Google", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    const testEmail = `${USER_PREFIX}${randomUUID()}@test.local`;
    await db.insert(usersTable).values({ email: testEmail, isActive: true });
    _setAuthCodeGrantForTest(async () => makeFakeTokens(testEmail));
    const state = randomUUID();
    await _storePendingStateForTest(state, { codeVerifier: "v-legacy", nonce: "n-legacy", returnTo: "/", isPopup: false });
    try {
      const res = await request(makeApp()).get("/api/callback/google").query({ code: "fake-google-code-legacy", state });
      assert.equal(res.status, 302);
      const [row] = await db.select().from(usersTable).where(eq(usersTable.email, testEmail));
      assert.ok(row!.googleLinked, "the sign-in linked Google");
      assert.equal(row!.registeredUnderOnboarding, null, "an older account is never selected by the clean-up");
    } finally {
      restoreEnv();
    }
  });

  it("a suspended account is refused before anything is written or a session minted (launch Phase 5, T10)", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    const testEmail = `${USER_PREFIX}${randomUUID()}@test.local`;
    const [suspended] = await db.insert(usersTable).values({ email: testEmail, isActive: true, emailVerifiedAt: null, googleLinked: false, suspendedAt: new Date(), suspendedReason: "test" }).returning();
    _setAuthCodeGrantForTest(async () => makeFakeTokens(testEmail));
    const state = randomUUID();
    await _storePendingStateForTest(state, { codeVerifier: "v-susp", nonce: "n-susp", returnTo: "/", isPopup: false });
    try {
      const res = await request(makeApp()).get("/api/callback/google").query({ code: "fake-google-code-susp", state });
      assert.equal(res.status, 302);
      assert.match(String(res.headers.location), /\/login\?error=account_suspended$/);
      assert.equal((await db.select().from(sessionsTable).where(eq(sessionsTable.userId, suspended!.id))).length, 0, "no session minted");
      const [after] = await db.select().from(usersTable).where(eq(usersTable.id, suspended!.id));
      assert.equal(after!.googleLinked, false, "the provider is not linked");
      assert.equal(after!.emailVerifiedAt, null, "the email is not marked verified");
      assert.deepEqual(
        [after!.firstName, after!.lastName, after!.profileImageUrl, after!.updatedAt?.getTime()],
        [suspended!.firstName, suspended!.lastName, suspended!.profileImageUrl, suspended!.updatedAt?.getTime()],
        "no profile field is filled in",
      );
    } finally {
      restoreEnv();
    }
  });

  it("returning user: second sign-in succeeds, no duplicate user, new session row", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());

    const testEmail = `${USER_PREFIX}${randomUUID()}@test.local`;
    _setAuthCodeGrantForTest(async () => makeFakeTokens(testEmail));

    try {
      // ── First sign-in (creates the user) ──
      const state1 = randomUUID();
      await _storePendingStateForTest(state1, {
        codeVerifier: "test-verifier-returning-1",
        nonce:        "test-nonce-returning-1",
        returnTo:     "/",
        isPopup:      false,
      });

      const app = makeApp();
      const res1 = await request(app)
        .get("/api/callback/google")
        .query({ code: "fake-google-code-returning-1", state: state1 });

      assert.notEqual(res1.status, 500, `First sign-in: expected no 500, got ${res1.status}`);
      assert.equal((await createAtStep(res1)).status, 200);

      const usersAfterFirst = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, testEmail));
      assert.equal(usersAfterFirst.length, 1, "Exactly one user row after first sign-in");
      const userId = usersAfterFirst[0]!.id;

      const sessionsAfterFirst = await db
        .select()
        .from(sessionsTable)
        .where(eq(sessionsTable.userId, userId));
      assert.equal(sessionsAfterFirst.length, 1, "Exactly one session row after first sign-in");

      // ── Second sign-in with the same email: the verified-email rule (S7) reaches the account ──
      const state2 = randomUUID();
      await _storePendingStateForTest(state2, {
        codeVerifier: "test-verifier-returning-2",
        nonce:        "test-nonce-returning-2",
        returnTo:     "/",
        isPopup:      false,
      });

      const res2 = await request(app)
        .get("/api/callback/google")
        .query({ code: "fake-google-code-returning-2", state: state2 });

      assert.notEqual(
        res2.status, 500,
        `Second sign-in: expected no 500, got ${res2.status}: ${JSON.stringify(res2.body)}`,
      );
      assert.equal(res2.status, 302, `Second sign-in: expected 302, got ${res2.status}`);

      const setCookie = res2.headers["set-cookie"];
      assert.ok(
        Array.isArray(setCookie)
          ? setCookie.some((c: string) => c.startsWith("sid="))
          : typeof setCookie === "string" && setCookie.startsWith("sid="),
        "Second sign-in must still set a 'sid' session cookie",
      );

      // No duplicate user row
      const usersAfterSecond = await db
        .select()
        .from(usersTable)
        .where(eq(usersTable.email, testEmail));
      assert.equal(
        usersAfterSecond.length, 1,
        "Returning user should not create a duplicate user row",
      );
      assert.equal(usersAfterSecond[0]!.id, userId, "User id should be stable across sign-ins");

      // A second session row exists
      const sessionsAfterSecond = await db
        .select()
        .from(sessionsTable)
        .where(eq(sessionsTable.userId, userId));
      assert.equal(
        sessionsAfterSecond.length, 2,
        "Second sign-in should create an additional session row",
      );
    } finally {
      restoreEnv();
    }
  });

  async function popupCallback(returnTo: string) {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    const testEmail = `${USER_PREFIX}${randomUUID()}@test.local`;
    _setAuthCodeGrantForTest(async () => makeFakeTokens(testEmail));
    const state = randomUUID();
    // Stored directly, so this bypasses safeReturnTo: the page's own escaping
    // is what is under test when the value carries markup.
    await _storePendingStateForTest(state, {
      codeVerifier: "test-verifier-popup",
      nonce:        "test-nonce-popup",
      returnTo,
      isPopup:      true,
    });
    try {
      return await request(makeApp()).get("/api/callback/google").query({ code: "fake-google-code-popup", state });
    } finally {
      restoreEnv();
    }
  }

  /** The nonce named in a policy's script-src, which must be the policy's only script source. */
  function policyNonce(policy: string | undefined): string {
    const scriptSrc = (policy ?? "").split(";").map((d) => d.trim()).find((d) => d.startsWith("script-src "));
    const match = scriptSrc?.match(/^script-src 'nonce-([A-Za-z0-9+/=]+)'$/);
    assert.ok(match, `expected script-src to be exactly one nonce, got: ${scriptSrc}`);
    return match![1]!;
  }

  it("renders popup HTML whose one script runs under an enforced, nonce-only policy (launch Phase 15, increment 3d)", async () => {
    const res = await popupCallback("/");
    assert.equal(res.status, 200, `Expected 200 HTML for popup flow, got ${res.status}`);
    const policy = res.headers["content-security-policy"];
    assert.equal(res.headers["content-security-policy-report-only"], undefined);
    const nonce = policyNonce(policy);
    assert.match(policy!, /(^|; )default-src 'none'(;|$)/);
    assert.match(policy!, /(^|; )base-uri 'none'(;|$)/);
    assert.match(policy!, /(^|; )form-action 'none'(;|$)/);
    assert.match(policy!, /(^|; )report-uri \/api\/csp-report\/api(;|$)/);
    const scripts = res.text.match(/<script\b[^>]*>/gi) ?? [];
    assert.deepEqual(scripts, [`<script nonce="${nonce}">`], "exactly one script, carrying the policy's nonce");
  });

  it("issues a fresh nonce on every callback", async () => {
    const a = policyNonce((await popupCallback("/")).headers["content-security-policy"]);
    const b = policyNonce((await popupCallback("/")).headers["content-security-policy"]);
    assert.notEqual(a, b);
    assert.ok(Buffer.from(a, "base64").length >= 16, "a nonce of at least 128 bits");
  });

  it("cannot be broken out of: a destination carrying markup never closes the script early", async () => {
    const res = await popupCallback("/x</script><script>alert(1)</script>");
    assert.equal(res.status, 200);
    assert.equal((res.text.match(/<\/script>/gi) ?? []).length, 1, "only the page's own closing tag");
    assert.equal((res.text.match(/<script\b/gi) ?? []).length, 1, "no second script element");
    assert.ok(!res.text.includes("</script><script>"), "the injected markup never appears raw");
  });
});

// ── Provider-verified email (launch Phase 5, increment 2, #795) ──────────────

describe("GET /api/callback/google — the provider's verified-email claim", () => {
  async function signIn(email: string, emailVerified: boolean | "absent") {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    _setAuthCodeGrantForTest(async () => makeFakeTokens(email, emailVerified));
    const state = randomUUID();
    await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/", isPopup: false });
    try {
      return await request(makeApp()).get("/api/callback/google").query({ code: "c", state });
    } finally {
      restoreEnv();
    }
  }
  /** A first sign-in, completed with "Create a new account" at the step. */
  const signUp = async (email: string, emailVerified: boolean | "absent") => createAtStep(await signIn(email, emailVerified));
  const row = async (email: string) =>
    (await db.select().from(usersTable).where(eq(usersTable.email, email)))[0];

  it("a new account with a verified claim is created verified", async () => {
    const email = `${USER_PREFIX}${randomUUID()}@test.local`;
    const res = await signUp(email, true);
    assert.equal(res.status, 200);
    assert.ok((await row(email))?.emailVerifiedAt, "email_verified_at is set");
  });

  it("a new account whose claim is absent or false is created unverified and still signs in", async () => {
    for (const claim of ["absent", false] as const) {
      const email = `${USER_PREFIX}${randomUUID()}@test.local`;
      const res = await signUp(email, claim);
      assert.equal(res.status, 200);
      assert.ok(setsSid(res), "it signs in");
      const u = await row(email);
      assert.ok(u, "the account exists");
      assert.equal(u.emailVerifiedAt, null);
    }
  });

  it("an unverified claim matching an existing account is refused, with no session minted", async () => {
    const email = `${USER_PREFIX}${randomUUID()}@test.local`;
    const [existing] = await db.insert(usersTable).values({ email }).returning({ id: usersTable.id });
    for (const claim of ["absent", false] as const) {
      const res = await signIn(email, claim);
      assert.equal(res.status, 302);
      assert.match(res.headers["location"] ?? "", /\/login\?error=unverified_provider_email$/);
      const sessions = await db.select().from(sessionsTable).where(eq(sessionsTable.userId, existing.id));
      assert.equal(sessions.length, 0, "no session for the existing account");
    }
    assert.equal((await row(email))?.googleLinked, false, "the account was not linked to the provider");
  });

  it("a verified claim verifies an existing unverified account, and never moves an earlier verification", async () => {
    const unverified = `${USER_PREFIX}${randomUUID()}@test.local`;
    await db.insert(usersTable).values({ email: unverified });
    await signIn(unverified, true);
    assert.ok((await row(unverified))?.emailVerifiedAt, "now verified");

    const verified = `${USER_PREFIX}${randomUUID()}@test.local`;
    const earlier = new Date("2026-01-02T03:04:05Z");
    await db.insert(usersTable).values({ email: verified, emailVerifiedAt: earlier });
    await signIn(verified, true);
    assert.equal((await row(verified))?.emailVerifiedAt?.toISOString(), earlier.toISOString());
  });

  // Names-and-fonts plan: a provider name is stored whole or not at all, and a
  // later sign-in never replaces a stored name.
  it("stores a provider name only whole, and never overwrites a stored one", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    const email = `${USER_PREFIX}${randomUUID()}@test.local`;
    const signIn = async (given: string, family: string) => {
      _setAuthCodeGrantForTest(async () => makeFakeTokens(email, true, { given, family }));
      const state = randomUUID();
      await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/", isPopup: false });
      const res = await request(makeApp()).get("/api/callback/google").query({ code: "c", state });
      assert.equal(res.status, 302, `sign-in proceeds (${res.status})`);
      // The first sign-in creates the account at the step; a later one signs in.
      if (/\/sign-in\/connect$/.test(res.headers["location"] ?? "")) assert.equal((await createAtStep(res)).status, 200);
      const [row] = await db.select().from(usersTable).where(eq(usersTable.email, email));
      return row!;
    };
    try {
      const first = await signIn("Иван", "Nguyễn");
      assert.equal(first.firstName, null, "a name outside the rule is not stored, not garbled");
      assert.equal(first.lastName, "Nguyễn", "a name the rule admits is kept whole");
      const again = await signIn("Raena", "Franklin");
      assert.equal(again.firstName, "Raena", "a missing name can be filled by a later sign-in");
      assert.equal(again.lastName, "Nguyễn", "a stored name is never overwritten");
    } finally {
      restoreEnv();
    }
  });

  // #709: a provider name passes the same denylist a typed name does. A match
  // stores no name and the sign-in still proceeds; onboarding asks for one.
  it("a provider name the denylist refuses is not stored, and the sign-in still proceeds", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    const email = `${USER_PREFIX}${randomUUID()}@test.local`;
    // Upsert, not update: the row may be absent in a test database, and an
    // update that matches nothing would leave the denylist empty.
    const [prior] = await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, "name_denylist_patterns"));
    const patterns = JSON.stringify(["^Forbiddenname$"]);
    await db.insert(adminConfigTable)
      .values({ key: "name_denylist_patterns", value: patterns, dataType: "text", label: "Name Denylist Patterns (JSON)" })
      .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: patterns } });
    bustConfigCache();
    _resetPersonalNameValidatorCache();
    try {
      _setAuthCodeGrantForTest(async () => makeFakeTokens(email, true, { given: "Forbiddenname", family: "Franklin" }));
      const state = randomUUID();
      await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/", isPopup: false });
      const res = await request(makeApp()).get("/api/callback/google").query({ code: "c", state });
      assert.equal(res.status, 302, `sign-in proceeds (${res.status})`);
      assert.equal((await createAtStep(res)).status, 200, "Create proceeds");
      const [row] = await db.select().from(usersTable).where(eq(usersTable.email, email));
      assert.equal(row!.firstName, null, "a denylisted provider name is not stored");
      assert.equal(row!.lastName, "Franklin", "a name the denylist admits is kept");
    } finally {
      if (prior) await db.update(adminConfigTable).set({ value: prior.value }).where(eq(adminConfigTable.key, "name_denylist_patterns"));
      else await db.delete(adminConfigTable).where(eq(adminConfigTable.key, "name_denylist_patterns"));
      bustConfigCache();
      _resetPersonalNameValidatorCache();
      restoreEnv();
    }
  });

  // Launch Phase 16, read-only mode, Q3: 1: a pause stops public writes, and
  // creating an account is one by any route. A first provider sign-in creates
  // nothing at the callback (Issue #846), and "Create a new account" is
  // refused; an existing account still signs in.
  describe("while read-only mode is on", () => {
    const pause = () => __acceptForTests({ on: true, updatedAt: Date.now(), confirmedAt: Date.now() });
    const callback = async (email: string) => {
      _setAuthCodeGrantForTest(async () => makeFakeTokens(email));
      const state = randomUUID();
      await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo: "/", isPopup: false });
      return request(makeApp()).get("/api/callback/google").query({ code: "c", state });
    };

    it("refuses \"Create a new account\" for a first sign-in: no user, no session", async () => {
      const restoreEnv = applyFakeGoogleEnv();
      _setClientDiscoveryForTest(makeFakeDiscovery());
      const email = `${USER_PREFIX}${randomUUID()}@test.local`;
      try {
        pause();
        const res = await callback(email);
        assert.ok(!setsSid(res), "no session is minted at the callback");
        const created = await createAtStep(res);
        assert.equal(created.status, 503);
        assert.equal(created.body.code, "READ_ONLY_MODE");
        assert.ok(!setsSid(created), "no session is minted");
        const rows = await db.select().from(usersTable).where(eq(usersTable.email, email));
        assert.equal(rows.length, 0, "no account is created");
      } finally {
        restoreEnv();
      }
    });

    it("an existing account still signs in", async () => {
      const restoreEnv = applyFakeGoogleEnv();
      _setClientDiscoveryForTest(makeFakeDiscovery());
      const email = `${USER_PREFIX}${randomUUID()}@test.local`;
      try {
        assert.equal((await createAtStep(await callback(email))).status, 200, "created before the pause");
        pause();
        const res = await callback(email);
        assert.equal(res.status, 302);
        assert.doesNotMatch(res.headers["location"] ?? "", /error=/);
        const setCookie = [res.headers["set-cookie"] ?? []].flat() as string[];
        assert.ok(setCookie.some((c) => c.startsWith("sid=")), "a session is minted");
      } finally {
        restoreEnv();
      }
    });
  });
});
