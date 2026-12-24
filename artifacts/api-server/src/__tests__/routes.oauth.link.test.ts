/**
 * Integration tests for the OAuth link flow (Profile's Connect and Confirm;
 * Issue #846, plan PLAN_LINKED_SIGN_IN.md, "Connecting from Profile"):
 *
 *   GET  /api/link/:provider          — initiate provider linking (auth-required)
 *   GET  /api/callback/google         — link-mode branch inside handleOAuthCallback
 *
 * Design goals
 * ────────────
 * 1. Network is never touched. `_setAuthCodeGrantForTest` stubs the OIDC token
 *    exchange; `_setClientDiscoveryForTest` stubs the discovery document fetch.
 *
 * 2. Fake GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET env vars are set per-test so
 *    `isProviderConfigured("google")` returns true without real credentials.
 *
 * 3. Everything else (DB inserts, pending-state storage, redirect assertions)
 *    runs against the real test database.
 *
 * Prefix convention: "tlink-" (uses "-" not "_" so LIKE wildcards in cleanup
 * cannot accidentally match rows owned by sibling test files).
 */

import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express, type Request } from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, oauthPendingStatesTable, userSignInIdentitiesTable } from "@workspace/db/schema";
import { and, eq, isNull, like } from "drizzle-orm";

import authRouter, {
  OAUTH_BINDING_COOKIE,
  LINK_REFUSED_COOKIE,
  TEST_OAUTH_BINDING,
  _storePendingStateForTest,
  sweepExpiredJourneys,
  _setAuthCodeGrantForTest,
  _resetAuthCodeGrantForTest,
  _setBuildAuthorizationUrlForTest,
  _resetBuildAuthorizationUrlForTest,
} from "../routes/auth.js";

import {
  _setClientDiscoveryForTest,
  _resetClientDiscoveryForTest,
  _resetGoogleConfigCacheForTest,
  createSession,
  type SessionData,
} from "../lib/auth.js";

import type {
  TokenEndpointResponse,
  TokenEndpointResponseHelpers,
  Configuration,
} from "openid-client";

const USER_PREFIX = "tlink-";

// ── Helpers ───────────────────────────────────────────────────────────────────

interface AppOptions {
  /** The session's proof: when it signed in and how, and any password confirmation. */
  session?: Partial<SessionData>;
  eligibility?: "eligible" | "unonboarded";
}

/**
 * Build a minimal Express app that mounts authRouter at /api. With `userId`
 * the middleware populates req.user and req.authSession the way the auth
 * middleware does — a signed-in, eligible member whose session signed in just
 * now unless `session` says otherwise.
 */
function makeApp(userId?: string, opts: AppOptions = {}): Express {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  // This app is the browser that started each journey (Issue #846, C5).
  app.use((req, _res, next) => { req.cookies[OAUTH_BINDING_COOKIE] ??= TEST_OAUTH_BINDING; next(); });
  app.use((req: Request, _res, next) => {
    if (userId) {
      (req as Request & { user?: unknown }).user = { id: userId, eligibility: opts.eligibility ?? "eligible" };
      req.authSession = { user: { id: userId } as SessionData["user"], access_token: "", signedInAt: Date.now(), ...opts.session } as SessionData;
    }
    req.isAuthenticated = function (this: typeof req) {
      return this.user != null;
    } as typeof req.isAuthenticated;
    next();
  });
  app.use("/api", authRouter);
  return app;
}

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.email, `${USER_PREFIX}%`));
}

/** Set minimal Google env vars so `isProviderConfigured` / `getGoogleConfig`
 *  do not throw. Returns a restore function. */
function applyFakeGoogleEnv(): () => void {
  const prev = {
    GOOGLE_CLIENT_ID:     process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
  };
  process.env.GOOGLE_CLIENT_ID     = "fake-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "fake-google-client-secret";
  return () => { Object.assign(process.env, prev); };
}

function makeFakeDiscovery(): typeof import("openid-client").discovery {
  return async () => ({} as Configuration);
}

function makeFakeTokens(email: string, sub: string = `google|${randomUUID()}`): TokenEndpointResponse & TokenEndpointResponseHelpers {
  return {
    access_token: "fake-access-token",
    token_type:   "bearer",
    claims() {
      return {
        sub,
        email,
        email_verified: true,
        given_name:  "Test",
        family_name: "User",
        picture:     null,
        aud:         "fake-google-client-id",
        iss:         "https://accounts.google.com",
        iat:         Math.floor(Date.now() / 1000),
        exp:         Math.floor(Date.now() / 1000) + 3600,
      };
    },
  } as unknown as TokenEndpointResponse & TokenEndpointResponseHelpers;
}

/** Insert a bare user row and return its id. */
async function insertUser(
  email: string,
  opts: { googleLinked?: boolean; appleLinked?: boolean; passwordHash?: string; suspendedAt?: Date } = {},
): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email,
    googleLinked: opts.googleLinked ?? false,
    appleLinked: opts.appleLinked ?? false,
    passwordHash: opts.passwordHash ?? null,
    suspendedAt: opts.suspendedAt ?? null,
    isActive: true,
  });
  return id;
}

const connectedIdentities = (userId: string) =>
  db.select().from(userSignInIdentitiesTable).where(and(eq(userSignInIdentitiesTable.userId, userId), isNull(userSignInIdentitiesTable.disconnectedAt)));

/** Runs one link-mode callback for `userId`'s journey, presented by `app`. */
async function linkCallback(app: Express, userId: string, tokens: TokenEndpointResponse & TokenEndpointResponseHelpers, returnTo = "/profile") {
  _setAuthCodeGrantForTest(async () => tokens);
  const state = randomUUID();
  await _storePendingStateForTest(state, { codeVerifier: "v", nonce: "n", returnTo, isPopup: false, linkUserId: userId });
  return request(app).get("/api/callback/google").query({ code: "c", state });
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.oauth.link", () => {
// ── Lifecycle ─────────────────────────────────────────────────────────────────

before(cleanup);
after(async () => {
  await cleanup();
  _resetAuthCodeGrantForTest();
  _resetBuildAuthorizationUrlForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
});

afterEach(() => {
  _resetAuthCodeGrantForTest();
  _resetBuildAuthorizationUrlForTest();
  _resetClientDiscoveryForTest();
  _resetGoogleConfigCacheForTest();
});

// ── GET /api/login/:provider ──────────────────────────────────────────────────

describe("GET /api/login/:provider", () => {
  // A full page load is answered by a redirect into the app with a code, never bare text (Phase 17, increment 1).
  it("sends an unknown provider to the sign-in page with a code, not bare text", async () => {
    const res = await request(makeApp()).get("/api/login/twitter");
    assert.equal(res.status, 302);
    assert.match(res.headers.location ?? "", /\/login\?error=provider_unavailable$/);
    assert.ok(!/Unknown provider/.test(res.text));
  });

  it("remembers whether the sign-in is in a window, and whether it is the step's own", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    let state = "";
    _setBuildAuthorizationUrlForTest((_config, params) => {
      state = (params as Record<string, string>)["state"]!;
      return new URL("https://accounts.google.com/o/oauth2/v2/auth");
    });
    try {
      for (const [query, isPopup, connectPending] of [[{}, false, false], [{ popup: "1" }, true, false], [{ connect: "1" }, false, true]] as const) {
        await request(makeApp()).get("/api/login/google").query({ ...query, returnTo: "/library" });
        const [row] = await db.select().from(oauthPendingStatesTable).where(eq(oauthPendingStatesTable.state, state));
        assert.deepEqual([row?.isPopup, row?.connectPending, row?.returnTo, row?.linkUserId], [isPopup, connectPending, "/library", null]);
      }
    } finally {
      restoreEnv();
    }
  });
});

// ── GET /api/link/:provider ───────────────────────────────────────────────────

describe("GET /api/link/:provider", () => {
  // A full page load is answered by a redirect into the app with a code, never bare text (Phase 17, increment 1).
  it("sends a signed-out visitor to sign in with a code, not bare text", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    try {
      const res = await request(makeApp()).get("/api/link/google");
      assert.equal(res.status, 302);
      assert.match(res.headers.location ?? "", /\/login\?error=signed_out$/);
    } finally {
      restoreEnv();
    }
  });

  it("sends an unknown provider back to the page it came from with a code, not bare text", async () => {
    const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
    const res = await request(makeApp(userId)).get("/api/link/twitter").query({ returnTo: "/profile" });
    assert.equal(res.status, 302);
    assert.match(res.headers.location ?? "", /\/profile\?link_error=provider_unavailable$/);
  });

  it("a return to a Profile section keeps its section after the outcome, so a refusal lands on Account, not the top (Issue #1598)", async () => {
    const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
    const res = await request(makeApp(userId)).get("/api/link/twitter").query({ returnTo: "/profile#account" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, "/profile?link_error=provider_unavailable#account");
  });

  it("needs proof first: a password account without a recent password, or any account without a recent sign-in, is sent back with reauth_required", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    _setBuildAuthorizationUrlForTest(() => new URL("https://accounts.google.com/o/oauth2/v2/auth?state=fake"));
    try {
      const withPassword = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`, { passwordHash: "x" });
      // Signed in with Google just now, but the account has a password: Google is not the proof.
      const viaProvider = await request(makeApp(withPassword, { session: { signInMethod: "google" } })).get("/api/link/google").query({ returnTo: "/profile" });
      assert.equal(viaProvider.status, 302);
      assert.equal(viaProvider.headers["location"], "/profile?link_error=reauth_required");

      const passwordless = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`, { appleLinked: true });
      const stale = await request(makeApp(passwordless, { session: { signedInAt: Date.now() - 11 * 60 * 1000 } })).get("/api/link/google").query({ returnTo: "/profile" });
      assert.equal(stale.headers["location"], "/profile?link_error=reauth_required");

      const confirmed = await request(makeApp(withPassword, { session: { signInMethod: "google", passwordConfirmedAt: Date.now() } })).get("/api/link/google");
      assert.equal(confirmed.status, 302);
      assert.doesNotMatch(confirmed.headers["location"] ?? "", /link_error/);
    } finally {
      restoreEnv();
    }
  });

  it("starts a journey for an account that already has Google: another one, or Confirm for an older link", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    _setBuildAuthorizationUrlForTest(() => new URL("https://accounts.google.com/o/oauth2/v2/auth?state=fake"));
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`, { googleLinked: true });
      const res = await request(makeApp(userId)).get("/api/link/google");
      assert.equal(res.status, 302);
      assert.doesNotMatch(res.headers["location"] ?? "", /link_error/);
    } finally {
      restoreEnv();
    }
  });

  it("asks Google to show its account list, so the person chooses which Google account to connect (Issue #2069)", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    let captured: Record<string, string> | undefined;
    _setBuildAuthorizationUrlForTest((_config, params) => {
      captured = params as Record<string, string>;
      return new URL("https://accounts.google.com/o/oauth2/v2/auth?state=fake");
    });
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const res = await request(makeApp(userId)).get("/api/link/google");
      assert.equal(res.status, 302);
      assert.equal(captured?.["prompt"], "select_account");
    } finally {
      restoreEnv();
    }
  });

  it("stores the journey for the signed-in account, bound to this browser by a cookie", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    let capturedState: string | undefined;
    _setBuildAuthorizationUrlForTest((_config, params) => {
      capturedState = (params as Record<string, string>)["state"] as string | undefined;
      return new URL(`https://accounts.google.com/o/oauth2/v2/auth?state=${capturedState ?? ""}`);
    });
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const res = await request(makeApp(userId)).get("/api/link/google").query({ returnTo: "/settings" });
      assert.equal(res.status, 302, `Expected 302, got ${res.status}`);
      assert.ok(capturedState, "buildAuthorizationUrl must have been called with a state param");
      const [row] = await db.select().from(oauthPendingStatesTable).where(eq(oauthPendingStatesTable.state, capturedState!));
      assert.ok(row, "A pending state row should exist");
      assert.match(row.state, /^google\../, "the journey names its provider");
      assert.equal(row.linkUserId, userId);
      assert.equal(row.returnTo, "/settings");
      assert.match(row.browserBindingHash ?? "", /^[0-9a-f]{64}$/, "the journey is bound to a browser");
      const cookies = [res.headers["set-cookie"] ?? []].flat() as string[];
      assert.ok(cookies.some((c) => c.startsWith(`${OAUTH_BINDING_COOKIE}=`) && /HttpOnly/i.test(c) && /SameSite=None/i.test(c)), "the binding cookie is HTTP-only and reaches Apple's cross-site POST");
    } finally {
      restoreEnv();
    }
  });
});

// ── Callback link-mode ────────────────────────────────────────────────────────

describe("GET /api/callback/google — link mode", () => {
  it("connects a Google account whose email differs from the account's, recording its permanent id", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const sub = `google|${randomUUID()}`;
      const res = await linkCallback(makeApp(userId), userId, makeFakeTokens("someone.else@other.local", sub));
      assert.equal(res.status, 302);
      assert.equal(res.headers["location"], "/profile?linked=1");
      const ids = await connectedIdentities(userId);
      assert.deepEqual(ids.map((i) => [i.provider, i.subject, i.email]), [["google", sub, "someone.else@other.local"]]);
      const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
      assert.equal(row?.googleLinked, true, "the provider's flag follows the connected identity");
    } finally {
      restoreEnv();
    }
  });

  it("connecting from Profile's Account section returns there: the outcome goes before the section, and an existing query is kept (Issue #1598)", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const res = await linkCallback(makeApp(userId), userId, makeFakeTokens("another@other.local", `google|${randomUUID()}`), "/profile#account");
      assert.equal(res.status, 302);
      assert.equal(res.headers["location"], "/profile?linked=1#account");
      const again = await linkCallback(makeApp(userId), userId, makeFakeTokens("third@other.local", `google|${randomUUID()}`), "/profile?tab=x#account");
      assert.equal(again.headers["location"], "/profile?tab=x&linked=1#account");
    } finally {
      restoreEnv();
    }
  });

  it("Confirm converts an older link without disconnecting it first", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const email = `${USER_PREFIX}${randomUUID()}@test.local`;
      const userId = await insertUser(email, { googleLinked: true });
      const res = await linkCallback(makeApp(userId), userId, makeFakeTokens(email));
      assert.equal(res.headers["location"], "/profile?linked=1");
      assert.equal((await connectedIdentities(userId)).length, 1);
    } finally {
      restoreEnv();
    }
  });

  it("connecting the same identity again answers already_linked; one connected to another account answers connected_elsewhere and is never moved", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const owner = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const other = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const sub = `google|${randomUUID()}`;
      assert.equal((await linkCallback(makeApp(owner), owner, makeFakeTokens("g@other.local", sub))).headers["location"], "/profile?linked=1");
      assert.equal((await linkCallback(makeApp(owner), owner, makeFakeTokens("g@other.local", sub))).headers["location"], "/profile?link_error=already_linked");
      assert.equal((await linkCallback(makeApp(other), other, makeFakeTokens("g@other.local", sub))).headers["location"], "/profile?link_error=connected_elsewhere");
      assert.equal((await connectedIdentities(owner)).length, 1, "still the owner's");
      assert.equal((await connectedIdentities(other)).length, 0);
    } finally {
      restoreEnv();
    }
  });

  it("a refusal because the account is connected elsewhere names the refused address to this browser, never in the page address (Issue #2069)", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const owner = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const other = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const sub = `google|${randomUUID()}`;
      const refusedCookie = (res: { headers: Record<string, unknown> }) =>
        ([res.headers["set-cookie"] ?? []].flat() as string[]).find((c) => c.startsWith(`${LINK_REFUSED_COOKIE}=`));

      const connected = await linkCallback(makeApp(owner), owner, makeFakeTokens("g+2069@other.local", sub));
      assert.equal(connected.headers["location"], "/profile?linked=1");
      assert.equal(refusedCookie(connected), undefined, "a connection names nothing");

      const refused = await linkCallback(makeApp(other), other, makeFakeTokens("g+2069@other.local", sub));
      assert.equal(refused.headers["location"], "/profile?link_error=connected_elsewhere", "the address is not in the page address");
      const cookie = refusedCookie(refused);
      assert.ok(cookie, "the refused address reaches this browser");
      assert.equal(decodeURIComponent(cookie!.split(";")[0]!.slice(LINK_REFUSED_COOKIE.length + 1)), "g+2069@other.local");
      assert.doesNotMatch(cookie!, /HttpOnly/i, "readable by the web app, which shows it once and clears it");
      assert.match(cookie!, /Max-Age=\d+/i, "short-lived");
    } finally {
      restoreEnv();
    }
  });

  it("re-checks at the write: another session's journey, a lapsed proof, an account that cannot act, or a suspended one connects nothing", async () => {
    const restoreEnv = applyFakeGoogleEnv();
    _setClientDiscoveryForTest(makeFakeDiscovery());
    try {
      const userId = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const someoneElse = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`);
      const cases: Array<[Express, string]> = [
        [makeApp(someoneElse), "session_changed"],
        [makeApp(), "session_changed"],
        [makeApp(userId, { session: { signedInAt: Date.now() - 11 * 60 * 1000 } }), "reauth_required"],
        [makeApp(userId, { eligibility: "unonboarded" }), "account_state"],
      ];
      for (const [app, error] of cases) {
        const res = await linkCallback(app, userId, makeFakeTokens("g@other.local"));
        assert.equal(res.headers["location"], `/profile?link_error=${error}`);
      }
      const suspended = await insertUser(`${USER_PREFIX}${randomUUID()}@test.local`, { suspendedAt: new Date() });
      const res = await linkCallback(makeApp(suspended), suspended, makeFakeTokens("g@other.local"));
      assert.equal(res.headers["location"], "/profile?link_error=account_suspended");
      assert.equal((await connectedIdentities(userId)).length + (await connectedIdentities(suspended)).length, 0, "nothing was connected");
    } finally {
      restoreEnv();
    }
  });
});

// ── Journeys that never finish ────────────────────────────────────────────────

describe("the expired-journey sweep", () => {
  it("reports each journey no callback ever finished, then deletes it, and leaves a live one", async () => {
    // Long past, so the sweep's cutoff touches no other test's row.
    const at = (s: number) => new Date(Date.UTC(2001, 0, 1, 0, 10, s));
    const row = (state: string, expiresAt: Date) => ({ state, codeVerifier: "v", nonce: "n", returnTo: "/goat", expiresAt });
    const [first, second, live] = [`apple.${randomUUID()}`, `apple.${randomUUID()}`, `google.${randomUUID()}`];
    await db.insert(oauthPendingStatesTable).values([row(second, at(37)), row(first, at(36)), row(live, at(59))]);
    try {
      assert.deepEqual(await sweepExpiredJourneys(at(40)), [
        { provider: "apple", startedAt: "2001-01-01T00:00:36.000Z", popup: false, kind: "sign-in" },
        { provider: "apple", startedAt: "2001-01-01T00:00:37.000Z", popup: false, kind: "sign-in" },
      ]);
      assert.deepEqual(await sweepExpiredJourneys(at(40)), []);
      const kept = await db.select().from(oauthPendingStatesTable).where(eq(oauthPendingStatesTable.state, live));
      assert.equal(kept.length, 1);
    } finally {
      await db.delete(oauthPendingStatesTable).where(eq(oauthPendingStatesTable.state, live));
    }
  });
});
});
