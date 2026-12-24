/**
 * @purpose OAuth and session routes: Google and Apple login, provider linking and the two callbacks, logout, GET /auth/user with the resolved entitlements, the entitlement-version probe, and the admin-mode toggle.
 * @subsystem accounts-auth
 */
import { admitBySeedInvite, clearInviteCookie, inviteTokenFrom, respondToInviteRefusal } from "../lib/seedInvites";
import { isRealAdminRequest } from "../lib/adminIdentity";
import {
  getGridRevision,
  principalFingerprint,
  principalFromRequest,
  resolveEntitlements,
  toWireEntitlements,
} from "../lib/featureAccess";
import * as oidc from "openid-client";
import * as Sentry from "@sentry/node";
import { Router, type IRouter, type Request, type Response } from "express";
import { GetCurrentAuthUserResponse } from "@workspace/api-zod";
import { acceptProvidedPersonalNameChecked } from "../lib/validators/personalName";
import { db, usersTable, oauthPendingStatesTable, pendingSignInIdentitiesTable } from "@workspace/db";
import { eq, and, gt, lt } from "drizzle-orm";
import {
  clearSession,
  getGoogleConfig,
  getAppleConfig,
  getSession,
  createSignInSession,
  FRESH_SIGN_IN_MS,
  type SignInMethod,
  SuspendedAccountError,
  StaleSignInCredentialError,
  updateSession,
  deleteSession,
  presentedSessionIds,
  SESSION_COOKIE,
  SESSION_TTL,
  type SessionData,
} from "../lib/auth";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { getSafeReturnTo, getSafeSignupReturnTo } from "../lib/safeReturnTo";
import { logger } from "../lib/logger";
import { googlePictureUrl } from "../lib/providerPicture";
import { effectiveTierForRow } from "../lib/membershipState";
import { isReadOnly, READ_ONLY_CODE, READ_ONLY_MESSAGE } from "../lib/readOnlyMode";
import { setOAuthCallbackCsp } from "../lib/securityHeaders";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import bcrypt from "bcryptjs";
import {
  connectIdentity,
  connectUnderProof,
  disconnectSignInMethod,
  hasConnectProof,
  normalizedEmail,
  providerEmailVerified,
  randomToken,
  resolveProviderSignIn,
  identityStillConnected,
  sha256Hex,
  signInMethodsOf,
  type OAuthProvider,
  type ProviderClaims,
  type ProvenConnectOutcome,
} from "../lib/signInIdentities";
import { isConstraintViolation } from "../lib/webhookHandlers";

// ── Test seams ────────────────────────────────────────────────────────────────
// These are only called from tests — never in production paths.
// Convention mirrors lib/email.ts → _resetResendAuthDisabledForTests().

type AuthCodeGrantFn = typeof oidc.authorizationCodeGrant;
let _oidcAuthCodeGrant: AuthCodeGrantFn = oidc.authorizationCodeGrant;
export function _setAuthCodeGrantForTest(fn: AuthCodeGrantFn): void {
  _oidcAuthCodeGrant = fn;
}
export function _resetAuthCodeGrantForTest(): void {
  _oidcAuthCodeGrant = oidc.authorizationCodeGrant;
}

type BuildAuthorizationUrlFn = typeof oidc.buildAuthorizationUrl;
let _oidcBuildAuthorizationUrl: BuildAuthorizationUrlFn = oidc.buildAuthorizationUrl;
export function _setBuildAuthorizationUrlForTest(fn: BuildAuthorizationUrlFn): void {
  _oidcBuildAuthorizationUrl = fn;
}
export function _resetBuildAuthorizationUrlForTest(): void {
  _oidcBuildAuthorizationUrl = oidc.buildAuthorizationUrl;
}

// ── Pending OAuth state ───────────────────────────────────────────────────────
// We store PKCE state in the database (keyed by the OAuth `state` parameter)
// rather than in an in-memory Map. This survives server restarts, which
// previously caused an infinite redirect loop when the server restarted while
// a login was in progress (the in-memory state was lost, consumePendingState
// returned null, and the code bounced back to /api/login/:provider forever).
// TTL is 10 minutes — expired rows are swept periodically.

const PENDING_TTL = 10 * 60 * 1000; // 10 minutes

interface PendingOAuthState {
  codeVerifier: string;
  nonce: string;
  returnTo: string;
  isPopup: boolean;
  linkUserId?: string | null;
  /** The hash of the journey's browser-binding cookie (Issue #846, C5). */
  browserBindingHash?: string | null;
  /** The "Sign in and connect it" step's sign-in: an unrecognised result keeps the pending identity. */
  connectPending?: boolean;
}

/**
 * Each Google or Apple journey is bound to the browser that started it (plan
 * C5; RFC 9700 §2.1.1): its start sets a random value in this cookie and keeps
 * only the value's hash on the state row, and the callback refuses a journey
 * whose cookie is missing or different. SameSite=None because Apple's callback
 * is a cross-site POST, which would not carry a Lax cookie; the cookie
 * authenticates nothing on its own.
 */
export const OAUTH_BINDING_COOKIE = "oh_oauth_bind";
/** The pending provider identity's token, in the browser that completed the provider sign-in. */
export const PENDING_IDENTITY_COOKIE = "oh_pending_identity";
/** Read once by the web app after a successful sign-in, to mark "Last used" on this device only (plan, "Last used"). */
export const LAST_SIGN_IN_COOKIE = "oh_last_sign_in";

/**
 * The three short-lived sign-in cookies share one shape, so a clear always
 * matches its set (a browser ignores a clear whose attributes differ).
 * SameSite=None like the session cookie (setSessionCookie): the Replit preview
 * pane is a cross-site frame, and Apple's callback a cross-site POST.
 */
const SIGN_IN_COOKIE = { secure: true, sameSite: "none", path: "/" } as const;
/** How long the binding, pending-identity and "Last used" cookies live: one sign-in journey. */
const SIGN_IN_COOKIE_MS = 10 * 60 * 1000;

function setSignInCookie(res: Response, name: string, value: string, httpOnly = true): void {
  res.cookie(name, value, { ...SIGN_IN_COOKIE, httpOnly, maxAge: SIGN_IN_COOKIE_MS });
}

function clearSignInCookie(res: Response, name: string): void {
  res.clearCookie(name, { ...SIGN_IN_COOKIE, httpOnly: true });
}

function setBindingCookie(res: Response): string {
  const value = randomToken();
  setSignInCookie(res, OAUTH_BINDING_COOKIE, value);
  return sha256Hex(value);
}

/**
 * The address a Connect was refused for because it is connected to another
 * account (Issue #2069): readable by Profile, which names it once and clears
 * it. A cookie, never the page address, so the address stays out of URLs,
 * history and anything that records them. Only ever the browser's own
 * just-proven provider address.
 */
export const LINK_REFUSED_COOKIE = "oh_link_refused";
const LINK_REFUSED_COOKIE_MS = 2 * 60 * 1000;

/** Readable by the web app, which moves it into this device's storage and clears it. */
export function setLastSignInCookie(res: Response, method: SignInMethod): void {
  setSignInCookie(res, LAST_SIGN_IN_COOKIE, method, false);
}

async function storePendingState(state: string, data: PendingOAuthState): Promise<void> {
  const expiresAt = new Date(Date.now() + PENDING_TTL);
  await db
    .insert(oauthPendingStatesTable)
    .values({ state, ...data, expiresAt })
    .onConflictDoUpdate({
      target: oauthPendingStatesTable.state,
      set: { ...data, expiresAt },
    });
}

/** The binding value a test's own app presents as "the browser that started the journey". */
export const TEST_OAUTH_BINDING = "test-oauth-binding";
/** Test seam: stores a journey bound, by default, to `TEST_OAUTH_BINDING`. */
export const _storePendingStateForTest = (state: string, data: PendingOAuthState): Promise<void> =>
  storePendingState(state, { browserBindingHash: sha256Hex(TEST_OAUTH_BINDING), ...data });

async function consumePendingState(state: string): Promise<PendingOAuthState | null> {
  const [row] = await db
    .delete(oauthPendingStatesTable)
    .where(eq(oauthPendingStatesTable.state, state))
    .returning();
  if (!row || row.expiresAt < new Date()) return null;
  return {
    codeVerifier: row.codeVerifier,
    nonce: row.nonce,
    returnTo: row.returnTo,
    isPopup: row.isPopup,
    linkUserId: row.linkUserId ?? null,
    browserBindingHash: row.browserBindingHash ?? null,
    connectPending: row.connectPending,
  };
}

/** The OAuth `state` value: random, opening with the provider so an unfinished journey can be told apart. */
function newJourneyState(provider: OAuthProvider): string {
  return `${provider}.${oidc.randomState()}`;
}

/** At most this many journeys are listed in one report; the count is always whole. */
const UNFINISHED_REPORT_MAX = 20;

interface UnfinishedJourney {
  provider: string;
  startedAt: string;
  popup: boolean;
  kind: "sign-in" | "connect" | "link";
}

/**
 * Deletes expired journeys and reports them. A callback deletes its own row, so
 * a row left to expire is a sign-in whose provider never sent the browser back:
 * cancelled, abandoned, or lost inside the browser. Nothing else records the
 * last of these, because no request ever reaches the server. Two starts a second
 * or so apart suggest one person's overlapping attempts. Returns what it reported.
 */
export async function sweepExpiredJourneys(now = new Date()): Promise<UnfinishedJourney[]> {
  const rows = await db
    .delete(oauthPendingStatesTable)
    .where(lt(oauthPendingStatesTable.expiresAt, now))
    .returning();
  if (rows.length === 0) return [];
  const journeys = rows
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime())
    .slice(0, UNFINISHED_REPORT_MAX)
    .map((row): UnfinishedJourney => ({
      provider: /^(google|apple)\./.exec(row.state)?.[1] ?? "unknown",
      startedAt: new Date(row.expiresAt.getTime() - PENDING_TTL).toISOString(),
      popup: row.isPopup,
      kind: row.linkUserId ? "link" : row.connectPending ? "connect" : "sign-in",
    }));
  logger.info({ count: rows.length, journeys }, "OAuth journeys never finished");
  Sentry.captureMessage("OAuth journeys never finished", {
    level: "info",
    tags: { auth: "oauth-unfinished" },
    extra: { count: rows.length, journeys },
  });
  return journeys;
}

/**
 * Clears expired sign-in rows, so neither table grows unboundedly; a failed run
 * is safe to repeat, since every reader ignores a stale row. index.ts schedules
 * it. It is never started here: importing this file must start no timer, or
 * every process that loads the routes, the tests' included, writes to the
 * database on its own (Issue #2246).
 */
export async function runSignInStateSweep(now = new Date()): Promise<void> {
  await sweepExpiredJourneys(now);
  await db
    .delete(pendingSignInIdentitiesTable)
    .where(lt(pendingSignInIdentitiesTable.expiresAt, now));
}

// ── Router ────────────────────────────────────────────────────────────────────

const router: IRouter = Router();

function getOrigin(req: Request): string {
  const proto = req.headers["x-forwarded-proto"] || "https";
  const host =
    req.headers["x-forwarded-host"] || req.headers["host"] || "localhost";
  return `${proto}://${host}`;
}

// SameSite=None; Secure is required for cookies to work inside the Replit
// preview pane (an iframe embedded in a cross-origin parent). Without this,
// browsers block cookie reads/writes in third-party iframe contexts.
function setSessionCookie(res: Response, sid: string) {
  res.cookie(SESSION_COOKIE, sid, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: SESSION_TTL,
  });
}



/**
 * Creating an account from a Google or Apple sign-in ("Create a new account")
 * and read-only mode: read-only stops public writes, creating an account by any
 * route included (Q3: 1). An existing account still signs in.
 */
export class ReadOnlySignupError extends Error {
  constructor() {
    super("Account creation is paused while read-only mode is on");
    this.name = "ReadOnlySignupError";
  }
}

/** The provider claims an identity is resolved and recorded from, names checked like a typed one. */
async function providerClaimsOf(
  claims: Record<string, unknown>,
  provider: OAuthProvider,
  appleNameOverride?: { firstName?: string; lastName?: string },
): Promise<ProviderClaims | null> {
  const subject = typeof claims.sub === "string" ? claims.sub : "";
  if (!subject) return null;
  // Provider claims are user-influenced (Apple lets the user pick any name at
  // first authorize). A name is checked like a typed one — the shared rule and
  // the denylist (#709) — but a failure is never a reason to refuse the
  // sign-in: the name is simply not stored, and onboarding asks for it.
  const rawFirstName = provider === "apple" ? (appleNameOverride?.firstName ?? null) : ((claims.given_name as string) || null);
  const rawLastName = provider === "apple" ? (appleNameOverride?.lastName ?? null) : ((claims.family_name as string) || null);
  return {
    provider,
    subject,
    email: normalizedEmail(claims),
    emailVerified: providerEmailVerified(claims),
    firstName: await acceptProvidedPersonalNameChecked(rawFirstName),
    lastName: await acceptProvidedPersonalNameChecked(rawLastName),
  };
}

/** Sends the browser to a same-origin path: a redirect, or the popup's page that moves its opener there. */
function finishJourney(res: Response, target: string, isPopup: boolean): void {
  if (!isPopup) {
    res.redirect(target);
    return;
  }
  // `<` escaped so no value can close the script element early. The target is
  // a same-origin path built here (safeReturnTo for any part from the request).
  const safeTarget = JSON.stringify(target).replace(/</g, "\\u003c");
  // The API's enforced CSP admits this page's one inline script by a
  // per-response nonce, and nothing else (lib/securityHeaders.ts).
  const nonce = setOAuthCallbackCsp(res);
  res.send(`<!DOCTYPE html><html><body><script nonce="${nonce}">
      var t = ${safeTarget};
      if (window.opener) { window.opener.location.href = t; window.close(); }
      else { window.location.href = t; }
    </script></body></html>`);
}

/** Where the "Already have an account?" step lives in the web app. */
const CONNECT_STEP_PATH = "/sign-in/connect";

function connectStepUrl(error?: string): string {
  const basePath = process.env.BASE_PATH || "";
  return `${basePath}${CONNECT_STEP_PATH}${error ? `?error=${encodeURIComponent(error)}` : ""}`;
}

/**
 * Stores a provider sign-in that matched no account and binds it to this
 * browser by an HTTP-only cookie: nothing is created until the person chooses
 * (plan, resolution step 4).
 */
async function storePendingIdentity(res: Response, claims: ProviderClaims, returnTo: string, pictureUrl: string | null): Promise<void> {
  const token = randomToken();
  await db.insert(pendingSignInIdentitiesTable).values({
    tokenHash: sha256Hex(token),
    provider: claims.provider,
    subject: claims.subject,
    email: claims.email,
    emailVerified: claims.emailVerified,
    firstName: claims.firstName,
    lastName: claims.lastName,
    pictureUrl,
    returnTo,
    expiresAt: new Date(Date.now() + PENDING_TTL),
  });
  setSignInCookie(res, PENDING_IDENTITY_COOKIE, token);
}

/**
 * Back to `returnTo` with the link's outcome in its query. The outcome goes
 * before any fragment, so a return to `/profile#account` arrives as
 * `/profile?linked=1#account` and lands on that section (Issue #1598).
 */
function linkRedirect(res: Response, returnTo: string, query: string): void {
  const basePath = process.env.BASE_PATH || "";
  const hashAt = returnTo.indexOf("#");
  const path = hashAt === -1 ? returnTo : returnTo.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : returnTo.slice(hashAt);
  const sep = path.includes("?") ? "&" : "?";
  res.redirect(`${basePath}${path}${sep}${query}${hash}`);
}

/** The link callback's answer for each outcome of the proven connect, read by Profile. */
const LINK_RESULT: Record<ProvenConnectOutcome, string> = {
  connected: "linked=1",
  already_connected: "link_error=already_linked",
  connected_elsewhere: "link_error=connected_elsewhere",
  suspended: "link_error=account_suspended",
  reauth_required: "link_error=reauth_required",
  user_not_found: "link_error=user_not_found",
};

/**
 * Profile's Connect and Confirm, at the callback (plan, "Connecting from
 * Profile"). No email comparison: the identity attaches to the session's own
 * account when it is connected to no other, under the full checks at the write
 * (C3): the session still belongs to the account that started the journey, the
 * account is not suspended, may act, read-only mode is off, and the proof is
 * still inside its window.
 */
async function completeLink(req: Request, res: Response, linkUserId: string, returnTo: string, claims: ProviderClaims): Promise<void> {
  if (!req.isAuthenticated() || req.user.id !== linkUserId) {
    linkRedirect(res, returnTo, "link_error=session_changed");
    return;
  }
  if (req.user.eligibility !== "eligible") {
    linkRedirect(res, returnTo, req.user.eligibility === "suspended" ? "link_error=account_suspended" : "link_error=account_state");
    return;
  }
  if (await isReadOnly()) {
    linkRedirect(res, returnTo, "link_error=read_only");
    return;
  }
  const outcome = await db.transaction((tx) => connectUnderProof(tx, linkUserId, req.authSession, claims));
  if (outcome === "connected_elsewhere" && claims.email) {
    res.cookie(LINK_REFUSED_COOKIE, claims.email, { ...SIGN_IN_COOKIE, httpOnly: false, maxAge: LINK_REFUSED_COOKIE_MS });
  }
  linkRedirect(res, returnTo, LINK_RESULT[outcome]);
}

async function handleOAuthCallback(
  req: Request,
  res: Response,
  provider: OAuthProvider,
  code: string,
  state: string,
  appleNameOverride?: { firstName?: string; lastName?: string },
): Promise<void> {
  const basePath = process.env.BASE_PATH || "";
  // Retrieve PKCE state from DB store — survives server restarts.
  const pending = await consumePendingState(state);
  // The journey must finish in the browser that started it (C5): an unused
  // callback forwarded to another browser yields nothing there.
  const bindingCookie = req.cookies?.[OAUTH_BINDING_COOKIE] as string | undefined;
  clearSignInCookie(res, OAUTH_BINDING_COOKIE);
  const bound = !!pending?.browserBindingHash && typeof bindingCookie === "string" && sha256Hex(bindingCookie) === pending.browserBindingHash;
  if (!pending || !bound) {
    // State expired, never existed, or was started in another browser.
    // NOTE: Do NOT restart the OAuth flow here — that causes an infinite
    // redirect loop when the state was stored on a different server instance
    // (e.g. dev server stored state but production handles the callback).
    // Instead, send the user back to the login page with a clear error.
    Sentry.captureMessage(pending ? "OAuth journey finished in another browser" : "OAuth pending state not found", {
      level: "warning",
      tags: { auth: "oauth-callback", provider },
      extra: { stage: pending ? "browserBinding" : "consumePendingState", state: state?.slice(0, 16) + "…" },
    });
    res.redirect(`${basePath}/login?error=session_expired`);
    return;
  }

  const { codeVerifier, nonce, returnTo, isPopup } = pending;

  const config =
    provider === "google" ? await getGoogleConfig() : await getAppleConfig();

  // openid-client v6 validates ALL query parameters in the callback URL,
  // including the `iss` parameter that Google (RFC 9207) includes. Build the
  // full URL using the canonical site base (same domain that was registered as
  // the redirect_uri with Apple/Google) + any query params from the request.
  const currentUrl = new URL(getSiteBaseUrl() + req.originalUrl);

  // Apple Sign In uses response_mode=form_post: the authorization response
  // params (code, state, etc.) arrive in the POST body rather than the URL
  // query string. openid-client v6 reads params exclusively from
  // currentUrl.searchParams, so copy any body string values that are not
  // already present in the query string. This is a no-op for Google callbacks
  // (which use the default query response mode) since their params are already
  // in req.originalUrl.
  if (req.method === "POST" && req.body && typeof req.body === "object") {
    for (const [key, value] of Object.entries(req.body as Record<string, unknown>)) {
      if (typeof value === "string" && !currentUrl.searchParams.has(key)) {
        currentUrl.searchParams.set(key, value);
      }
    }
  }

  let tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;
  try {
    tokens = await _oidcAuthCodeGrant(config, currentUrl, {
      pkceCodeVerifier: codeVerifier,
      expectedNonce: nonce,
      expectedState: state,
      idTokenExpected: true,
    });
  } catch (err) {
    logger.error({
      err,
      provider,
      currentUrl: currentUrl.toString(),
      stage: "authorizationCodeGrant",
    }, "OAuth token exchange failed");
    Sentry.captureException(err, {
      tags: { auth: "oauth-callback" },
      extra: { provider, stage: "authorizationCodeGrant" },
    });
    res.redirect(`${basePath}/login?error=auth_failed`);
    return;
  }

  const rawClaims = tokens.claims() as unknown as Record<string, unknown> | undefined;
  const claims = rawClaims ? await providerClaimsOf(rawClaims, provider, appleNameOverride) : null;
  if (!rawClaims || !claims) {
    Sentry.captureMessage("OAuth claims missing after token exchange", {
      level: "error",
      tags: { auth: "oauth-callback", provider },
    });
    res.redirect(`${basePath}/login?error=auth_failed`);
    return;
  }

  // ── Link mode: Profile's Connect or Confirm ──────────────────────────────
  if (pending.linkUserId) {
    await completeLink(req, res, pending.linkUserId, returnTo, claims);
    return;
  }

  // Google's picture is offered as the member's photo once, after sign-in,
  // with the photo confirmation (Q28 → 1): the address waits in this session
  // (or with the pending identity), and nothing is fetched until the member confirms.
  const offeredPicture = provider === "google" ? googlePictureUrl(rawClaims.picture) : null;

  // ── Sign-in: resolve the identity to an account (plan, resolution) ─────────
  const resolution = await resolveProviderSignIn(claims);
  if (resolution.kind === "unverified_email") {
    res.redirect(pending.connectPending ? connectStepUrl("unverified_provider_email") : `${basePath}/login?error=unverified_provider_email`);
    return;
  }

  if (resolution.kind === "unrecognised") {
    // The "Sign in and connect it" step's own sign-in must reach an existing
    // account: it creates nothing and keeps the pending identity it is for.
    if (pending.connectPending) {
      finishJourney(res, connectStepUrl("not_recognised"), isPopup);
      return;
    }
    // Nothing is created: the person chooses on the step page (plan, step 4).
    await storePendingIdentity(res, claims, returnTo, offeredPicture ? offeredPicture.toString() : null);
    finishJourney(res, connectStepUrl(), isPopup);
    return;
  }

  const dbUser = resolution.user;
  if (!dbUser.isActive) {
    // Into the app with a code, never bare text (Phase 17, increment 1).
    res.redirect(`${basePath}/login?error=account_deactivated`);
    return;
  }

  const sessionData: SessionData = {
    user: {
      id: dbUser.id,
      email: dbUser.email,
      displayName: dbUser.displayName,
      profileImageUrl: dbUser.profileImageUrl,
      membershipTier: effectiveTierForRow(dbUser),
    },
    access_token: tokens.access_token,
    isAdmin: !!dbUser.isAdmin,
    signInMethod: provider,
    ...(offeredPicture ? { providerPicture: offeredPicture.toString() } : {}),
  };

  let sid: string;
  try {
    // Resolution committed on its own: under the account's lock, the identity
    // must still be connected to it, or a disconnect landed in between and it
    // signs nobody in (Issue #1714).
    sid = await createSignInSession(sessionData, dbUser.id, undefined,
      (tx) => identityStillConnected(tx, dbUser.id, provider, claims.subject));
  } catch (err) {
    // Suspended: refused before a session exists, under the share lock.
    if (err instanceof SuspendedAccountError) {
      res.redirect(pending.connectPending ? connectStepUrl("account_suspended") : `${basePath}/login?error=account_suspended`);
      return;
    }
    if (err instanceof StaleSignInCredentialError) {
      res.redirect(pending.connectPending ? connectStepUrl("not_recognised") : `${basePath}/login?error=auth_failed`);
      return;
    }
    throw err;
  }
  setSessionCookie(res, sid);
  setLastSignInCookie(res, provider);

  // The step's sign-in returns to the step, whose confirmation now names both.
  const target = pending.connectPending ? connectStepUrl() : (isPopup ? basePath + returnTo : returnTo);
  finishJourney(res, target, isPopup);
}

// ── Auth routes ───────────────────────────────────────────────────────────────

router.get("/auth/user", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");

  // Entitlements ship as a SIBLING of user, populated for authenticated and
  // anonymous callers alike. Nested inside the (nullable) user object they
  // would be unreachable when logged out, which is exactly when the client
  // would otherwise fall back to hardcoding.
  //
  // The payload and its version come from ONE resolution, so the two can never
  // describe different instants.
  const principal = principalFromRequest(req);
  const { entitlements, gridRevision } = await resolveEntitlements(principal);
  const entitlementVersion = {
    gridRevision,
    principalFingerprint: principalFingerprint(
      principal,
      req.isAuthenticated() ? req.user.id : null,
    ),
  };

  if (!req.isAuthenticated()) {
    res.json(GetCurrentAuthUserResponse.parse({
      user: null,
      entitlements: toWireEntitlements(entitlements),
      entitlementVersion,
    }));
    return;
  }
  // `req.user` is rebuilt from the database on every authenticated request by
  // authMiddleware, so it is the authoritative source of profile state. No
  // additional DB roundtrip needed here.
  res.json(GetCurrentAuthUserResponse.parse({
    user: req.user,
    entitlements: toWireEntitlements(entitlements),
    entitlementVersion,
  }));
});

/**
 * The revalidation probe. The server resolver's cache has a TTL and the client
 * payload is a snapshot taken at mount, so without this an open tab could hold
 * a stale lock indefinitely.
 *
 * Never shared-cached: the response varies by tier, admin grant, and
 * session-scoped view-as-user state, so a proxy caching it by URL could serve
 * one principal's fingerprint to another — and that second client, seeing a
 * fingerprint it doesn't recognise as its own change, may never converge.
 *
 * The fingerprint is derived from the same `req.user` this handler already has
 * rebuilt from the database, so there is no extra query.
 */
router.get("/entitlements/version", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Vary", "Cookie, Authorization");

  const principal = principalFromRequest(req);
  res.json({
    gridRevision: await getGridRevision(),
    principalFingerprint: principalFingerprint(
      principal,
      req.isAuthenticated() ? req.user.id : null,
    ),
  });
});

router.post("/auth/toggle-admin-mode", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  // The session that authenticated this request, never the raw selector: a
  // dead Bearer beside a valid cookie would name the dead one (#799).
  const sid = req.authSessionId;
  if (!sid) {
    res.status(401).json({ error: "No session" });
    return;
  }
  const session = await getSession(sid);
  if (!session) {
    res.status(401).json({ error: "Session not found" });
    return;
  }

  // The canonical resolution, the same one authMiddleware already computed
  // for this request (`adminIdentity.ts`).
  if (!isRealAdminRequest(req)) {
    res.status(403).json({ error: "Not an admin" });
    return;
  }

  session.adminModeDisabled = !session.adminModeDisabled;
  await updateSession(sid, session);

  res.json({ adminModeActive: !session.adminModeDisabled });
});

function isProviderConfigured(provider: OAuthProvider): boolean {
  if (provider === "google") {
    return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }
  return !!(
    process.env.APPLE_CLIENT_ID &&
    process.env.APPLE_TEAM_ID &&
    process.env.APPLE_KEY_ID &&
    process.env.APPLE_PRIVATE_KEY
  );
}

// Bare /login — redirect to the default provider (Google) so that the
// frontend can call login() without knowing which provider to use.
router.get("/login", (req: Request, res: Response) => {
  const returnTo = req.query.returnTo
    ? `?returnTo=${encodeURIComponent(String(req.query.returnTo))}`
    : "";
  res.redirect(`/api/login/google${returnTo}`);
});

router.get("/login/:provider", async (req: Request, res: Response) => {
  const provider = req.params.provider as OAuthProvider;
  // A full page load: answered by a redirect into the app with a code, never bare text (Phase 17, increment 1).
  if ((provider !== "google" && provider !== "apple") || !isProviderConfigured(provider)) {
    res.redirect(`${process.env.BASE_PATH || ""}/login?error=provider_unavailable`);
    return;
  }

  const config =
    provider === "google" ? await getGoogleConfig() : await getAppleConfig();

  // Use the canonical site base URL (https://overhype.me in production) rather
  // than the incoming request origin. The redirect_uri sent to Apple/Google must
  // exactly match the URL registered in the developer console, and that URL is
  // always the stable custom domain — not a variable Replit forwarding header.
  const callbackUrl = `${getSiteBaseUrl()}/api/callback/${provider}`;
  const returnTo = getSafeReturnTo(req.query.returnTo);

  const state = newJourneyState(provider);
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

  // Store PKCE state in DB — survives server restarts and avoids redirect loops.
  // `connect=1`: the "Sign in and connect it" step's sign-in (Issue #846).
  await storePendingState(state, {
    codeVerifier,
    nonce,
    returnTo,
    isPopup: req.query.popup === "1",
    browserBindingHash: setBindingCookie(res),
    connectPending: req.query.connect === "1",
  });

  const params: Record<string, string> = {
    redirect_uri: callbackUrl,
    scope: provider === "apple" ? "openid name email" : "openid email profile",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
    nonce,
  };
  if (provider === "apple") {
    params.response_mode = "form_post";
  }

  const redirectTo = _oidcBuildAuthorizationUrl(config, params);
  res.redirect(redirectTo.href);
});

// ── Link provider route ───────────────────────────────────────────────────────
// Authenticated-only. Stores a pending OAuth state with the current user's ID
// so the callback can link the provider to the existing account instead of
// creating/logging-in a new session.
router.get("/link/:provider", async (req: Request, res: Response) => {
  // A full page load: answered by a redirect into the app with a code, never bare text (Phase 17, increment 1).
  if (!req.isAuthenticated()) {
    res.redirect(`${process.env.BASE_PATH || ""}/login?error=signed_out`);
    return;
  }

  const provider = req.params.provider as OAuthProvider;
  if ((provider !== "google" && provider !== "apple") || !isProviderConfigured(provider)) {
    linkRedirect(res, getSafeReturnTo(req.query.returnTo), "link_error=provider_unavailable");
    return;
  }

  // Connecting needs proof first (the agreed standard, the same as deletion's):
  // a password confirmed on this session, or for an account without one, a
  // recent sign-in. Checked again at the callback, where the identity is written.
  // Another identity of a provider already connected is allowed (S7 must still
  // reach the account), and so is Confirm for an unconverted legacy link.
  const [currentUser] = await db
    .select({ passwordHash: usersTable.passwordHash })
    .from(usersTable)
    .where(eq(usersTable.id, req.user.id))
    .limit(1);
  if (!hasConnectProof(req.authSession, !!currentUser?.passwordHash)) {
    linkRedirect(res, getSafeReturnTo(req.query.returnTo), "link_error=reauth_required");
    return;
  }


  const config =
    provider === "google" ? await getGoogleConfig() : await getAppleConfig();

  const callbackUrl = `${getSiteBaseUrl()}/api/callback/${provider}`;
  const returnTo = getSafeReturnTo(req.query.returnTo);

  const state = newJourneyState(provider);
  const nonce = oidc.randomNonce();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);

  await storePendingState(state, {
    codeVerifier,
    nonce,
    returnTo,
    isPopup: false,
    linkUserId: req.user.id,
    browserBindingHash: setBindingCookie(res),
  });

  const params: Record<string, string> = {
    redirect_uri: callbackUrl,
    scope: provider === "apple" ? "openid name email" : "openid email profile",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
    nonce,
  };
  if (provider === "apple") {
    params.response_mode = "form_post";
  } else {
    // Connect is a choice of account: Google shows its list every time rather
    // than silently using the browser's default Google account (Issue #2069).
    // Apple has no such parameter; its own page names the Apple ID in use.
    params.prompt = "select_account";
  }

  const redirectTo = _oidcBuildAuthorizationUrl(config, params);
  res.redirect(redirectTo.href);
});

/** A callback parameter is one non-empty string; a repeated parameter (an array) is refused. */
const oneString = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

router.get("/callback/google", async (req: Request, res: Response) => {
  const code = oneString(req.query.code);
  const state = oneString(req.query.state);
  if (!code || !state) {
    res.redirect("/api/login/google");
    return;
  }
  await handleOAuthCallback(req, res, "google", code, state);
});

router.post("/callback/apple", async (req: Request, res: Response) => {
  const code = oneString(req.body?.code);
  const state = oneString(req.body?.state);
  if (!code || !state) {
    res.redirect("/api/login/apple");
    return;
  }

  let appleNameOverride: { firstName?: string; lastName?: string } | undefined;
  if (req.body?.user) {
    try {
      const appleUser = JSON.parse(req.body.user as string);
      appleNameOverride = {
        firstName: appleUser?.name?.firstName,
        lastName: appleUser?.name?.lastName,
      };
    } catch {
      // Apple only sends `user` on first login — its absence is expected.
    }
  }

  await handleOAuthCallback(req, res, "apple", code, state, appleNameOverride);
});

// ── Linked sign-in methods (Issue #846, plan PLAN_LINKED_SIGN_IN.md) ──────────

/** Per account: confirming a password to connect a sign-in method. A burst is a guess. */
const CONNECT_PROOF_RATE = { limit: 10, windowMs: 15 * 60 * 1000 };

async function passwordProofRateLimited(req: Request, res: Response, userId: string): Promise<boolean> {
  const result = await checkSharedRateLimit({ endpoint: "auth.connect-proof", userId }, CONNECT_PROOF_RATE);
  if (result.allowed) return false;
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))));
  res.status(429).json({ error: "Too many attempts. Please try again later." });
  return true;
}

type PendingRow = typeof pendingSignInIdentitiesTable.$inferSelect;

function pendingTokenHash(req: Request): string | null {
  const token = req.cookies?.[PENDING_IDENTITY_COOKIE];
  return typeof token === "string" && token.length > 0 ? sha256Hex(token) : null;
}

async function readPendingIdentity(req: Request): Promise<PendingRow | null> {
  const hash = pendingTokenHash(req);
  if (!hash) return null;
  const [row] = await db
    .select()
    .from(pendingSignInIdentitiesTable)
    .where(and(eq(pendingSignInIdentitiesTable.tokenHash, hash), gt(pendingSignInIdentitiesTable.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

/** Claims the browser's pending identity inside a completion's transaction; deleted only if that transaction commits. */
async function claimPendingIdentity(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], hash: string): Promise<PendingRow | null> {
  const [row] = await tx
    .select()
    .from(pendingSignInIdentitiesTable)
    .where(and(eq(pendingSignInIdentitiesTable.tokenHash, hash), gt(pendingSignInIdentitiesTable.expiresAt, new Date())))
    .for("update");
  return row ?? null;
}


const PENDING_EXPIRED = { error: "That sign-in expired. Try again.", code: "PENDING_EXPIRED" } as const;

// GET /auth/pending-identity — what the "Already have an account?" step shows:
// the provider and email this browser just signed in with, whether a session
// is signed in here now (the confirmation), and whether it must confirm its
// password to connect. Read only through the HTTP-only cookie.
router.get("/auth/pending-identity", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const pending = await readPendingIdentity(req);
  if (!pending) { res.status(404).json(PENDING_EXPIRED); return; }
  let signedIn: { email: string | null; needsPassword: boolean } | null = null;
  if (req.isAuthenticated()) {
    const [account] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, req.user.id)).limit(1);
    const hasPassword = !!account?.passwordHash;
    signedIn = { email: req.user.email ?? null, needsPassword: hasPassword && !hasConnectProof(req.authSession, true) };
  }
  res.json({
    provider: pending.provider,
    email: pending.email,
    expiresAt: pending.expiresAt.toISOString(),
    signedIn,
  });
});

// POST /auth/pending-identity/create — "Create a new account": an insert,
// never an email upsert, with the account, the identity, the claim of the
// pending identity and the session committed together (C3).
router.post("/auth/pending-identity/create", async (req: Request, res: Response) => {
  const hash = pendingTokenHash(req);
  if (!hash) { res.status(404).json(PENDING_EXPIRED); return; }
  if (await isReadOnly()) { res.status(503).json({ error: READ_ONLY_MESSAGE, code: READ_ONLY_CODE }); return; }

  type Created = { ok: true; sid: string; pending: PendingRow } | { ok: false; status: number; body: Record<string, string> };
  let result: Created;
  try {
    result = await db.transaction(async (tx): Promise<Created> => {
      const pending = await claimPendingIdentity(tx, hash);
      if (!pending) return { ok: false, status: 404, body: PENDING_EXPIRED };
      if (pending.email) {
        const [taken] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.email, pending.email)).limit(1);
        if (taken) {
          return { ok: false, status: 409, body: { error: "An account already uses this email. Sign in to it and connect this one.", code: "EMAIL_TAKEN" } };
        }
      }
      const provider = pending.provider as OAuthProvider;
      const [user] = await tx
        .insert(usersTable)
        .values({
          email: pending.email,
          firstName: pending.firstName,
          lastName: pending.lastName,
          isActive: true,
          // A provider that vouches for the address verifies it (S7).
          emailVerifiedAt: pending.emailVerified && pending.email ? new Date() : null,
          // A self-registration: cleaned up if never onboarded (0118).
          registeredUnderOnboarding: true,
          // An address the provider did not vouch for is verified by the emailed
          // link, perhaps in another browser, which returns here after set-up.
          signupReturnTo: pending.emailVerified ? null : getSafeSignupReturnTo(pending.returnTo),
        })
        .returning();
      const outcome = await connectIdentity(tx, user.id, provider, pending.subject, pending.email);
      if (outcome !== "connected") throw new IdentityTakenError();
      // The invite this browser followed is consumed with the account, or the
      // sign-up is refused and nothing is kept (launch Phase 18): the pending
      // identity rolls back unclaimed and expires as it does today.
      await admitBySeedInvite(tx, inviteTokenFrom(req), user.id);
      await tx.delete(pendingSignInIdentitiesTable).where(eq(pendingSignInIdentitiesTable.tokenHash, hash));
      const sessionData: SessionData = {
        user: {
          id: user.id,
          email: user.email,
          displayName: user.displayName,
          profileImageUrl: user.profileImageUrl,
          membershipTier: effectiveTierForRow(user),
        },
        access_token: "",
        isAdmin: !!user.isAdmin,
        signInMethod: provider,
        ...(pending.pictureUrl ? { providerPicture: pending.pictureUrl } : {}),
      };
      const sid = await createSignInSession(sessionData, user.id, tx);
      return { ok: true, sid, pending };
    });
  } catch (err) {
    // Lost a race: the identity was connected elsewhere, or the email taken, after our reads. Nothing was written.
    if (respondToInviteRefusal(err, res)) return;
    if (err instanceof IdentityTakenError) {
      res.status(409).json({ error: "That account was just connected to another Overhype.me account.", code: "CONNECTED_ELSEWHERE" });
      return;
    }
    if (isConstraintViolation(err, "users_email_unique")) {
      res.status(409).json({ error: "An account already uses this email. Sign in to it and connect this one.", code: "EMAIL_TAKEN" });
      return;
    }
    throw err;
  }
  if (!result.ok) { res.status(result.status).json(result.body); return; }
  setSessionCookie(res, result.sid);
  clearSignInCookie(res, PENDING_IDENTITY_COOKIE);
  clearInviteCookie(res);
  setLastSignInCookie(res, result.pending.provider as OAuthProvider);
  // `signup` tells the web app a provider created this account, so the funnel
  // can count the sign-up once (launch Phase 16, increment 3).
  res.json({ redirect: `/onboard?returnTo=${encodeURIComponent(result.pending.returnTo)}&signup=${result.pending.provider}` });
});

class IdentityTakenError extends Error {
  constructor() { super("identity connected elsewhere"); this.name = "IdentityTakenError"; }
}


/**
 * Confirms the account's password on this session, as the proof a connection
 * needs (the agreed standard). Returns whether the password was right; answers
 * the request itself when it was not, or when the caller is throttled.
 */
async function confirmPasswordOnSession(req: Request, res: Response, userId: string, passwordHash: string, password: unknown): Promise<boolean> {
  if (await passwordProofRateLimited(req, res, userId)) return false;
  if (typeof password !== "string" || !password || !(await bcrypt.compare(password, passwordHash))) {
    res.status(401).json({ error: "That password is not right.", code: "REAUTH_FAILED" });
    return false;
  }
  // The session the auth middleware loaded for this request.
  if (req.authSessionId && req.authSession) {
    req.authSession = { ...req.authSession, passwordConfirmedAt: Date.now() };
    await updateSession(req.authSessionId, req.authSession);
  }
  return true;
}

// POST /auth/pending-identity/cancel — "Not now": drops this browser's
// pending sign-in, so a sign-in that resumes the step can be left. Creates and
// connects nothing.
router.post("/auth/pending-identity/cancel", async (req: Request, res: Response) => {
  const hash = pendingTokenHash(req);
  if (hash) await db.delete(pendingSignInIdentitiesTable).where(eq(pendingSignInIdentitiesTable.tokenHash, hash));
  clearSignInCookie(res, PENDING_IDENTITY_COOKIE);
  res.json({ cancelled: true });
});

// POST /auth/connect-proof — body { password }. Profile's Connect and Confirm,
// for an account with a password: confirms it on this session, which
// `/link/:provider` and its callback then accept for the proof window.
router.post("/auth/connect-proof", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [user] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, req.user.id)).limit(1);
  if (!user?.passwordHash) { res.status(400).json({ error: "This account has no password. Sign in again to connect.", code: "NO_PASSWORD" }); return; }
  if (!(await confirmPasswordOnSession(req, res, req.user.id, user.passwordHash, (req.body as { password?: unknown } | null)?.password))) return;
  res.json({ confirmed: true, validForMs: FRESH_SIGN_IN_MS });
});

// POST /auth/pending-identity/connect — body { password? }. "Sign in and
// connect it", after the person signed in to their account in this browser:
// connects the pending identity to the session's own account, never one the
// browser names, under the full checks at the write (C3): the eligible-actor
// gate and read-only mode run before this handler; suspension and the proof
// are read here, under the account's row lock, and the claim of the pending
// identity commits with the connection.
router.post("/auth/pending-identity/connect", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Sign in to connect it.", code: "SIGN_IN_REQUIRED" }); return; }
  const hash = pendingTokenHash(req);
  if (!hash) { res.status(404).json(PENDING_EXPIRED); return; }
  const userId = req.user.id;
  const [account] = await db.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!account) { res.status(401).json({ error: "Unauthorized" }); return; }
  // A password account that signed in here with a provider confirms its password now.
  const password = (req.body as { password?: unknown } | null)?.password;
  if (account.passwordHash && !hasConnectProof(req.authSession, true)) {
    if (password === undefined) { res.status(401).json({ error: "Enter your password to connect it.", code: "PASSWORD_REQUIRED" }); return; }
    if (!(await confirmPasswordOnSession(req, res, userId, account.passwordHash, password))) return;
  }

  type Connected = { ok: true; returnTo: string } | { ok: false; status: number; body: Record<string, string> };
  const REFUSED: Partial<Record<ProvenConnectOutcome, { status: number; body: Record<string, string> }>> = {
    user_not_found: { status: 401, body: { error: "Unauthorized" } },
    suspended: { status: 403, body: { error: "This account is suspended.", code: "ACCOUNT_SUSPENDED" } },
    reauth_required: { status: 401, body: { error: "Sign in again to connect it.", code: "REAUTH_REQUIRED" } },
    connected_elsewhere: { status: 409, body: { error: "That account is connected to a different Overhype.me account.", code: "CONNECTED_ELSEWHERE" } },
  };
  const result = await db.transaction(async (tx): Promise<Connected> => {
    const pending = await claimPendingIdentity(tx, hash);
    if (!pending) return { ok: false, status: 404, body: PENDING_EXPIRED };
    const outcome = await connectUnderProof(tx, userId, req.authSession, {
      provider: pending.provider as OAuthProvider,
      subject: pending.subject,
      email: pending.email,
    });
    const refused = REFUSED[outcome];
    // A refusal writes nothing and keeps the pending attempt until it expires.
    if (refused) return { ok: false, ...refused };
    await tx.delete(pendingSignInIdentitiesTable).where(eq(pendingSignInIdentitiesTable.tokenHash, hash));
    return { ok: true, returnTo: pending.returnTo };
  });
  if (!result.ok) {
    res.status(result.status).json(result.body);
    return;
  }
  clearSignInCookie(res, PENDING_IDENTITY_COOKIE);
  res.json({ connected: true, returnTo: result.returnTo });
});

// GET /auth/sign-in-methods — Profile's list: the password, each connected
// Google or Apple identity with its email, each older link still to confirm,
// and whether a connection's proof is currently held.
router.get("/auth/sign-in-methods", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.setHeader("Cache-Control", "no-store");
  const methods = await signInMethodsOf(req.user.id);
  if (!methods) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.json({ ...methods, hasConnectProof: hasConnectProof(req.authSession, methods.hasPassword) });
});

// DELETE /auth/unlink-provider — body { identityId } for one connected
// identity, or { provider } for an older link not yet confirmed. Keeps at
// least one way in, decided under the account's row lock (C2).
router.delete("/auth/unlink-provider", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const body = (req.body ?? {}) as { identityId?: unknown; provider?: unknown };
  const identityId = typeof body.identityId === "number" && Number.isInteger(body.identityId) ? body.identityId : undefined;
  const provider = body.provider === "google" || body.provider === "apple" ? body.provider : undefined;
  if (identityId === undefined && !provider) {
    res.status(400).json({ error: "provider must be \"google\" or \"apple\", or identityId a number" });
    return;
  }
  const outcome = await disconnectSignInMethod(req.user.id, { identityId, provider });
  if (!outcome.ok) {
    res.status(outcome.status).json({ error: outcome.error, code: outcome.code });
    return;
  }
  res.status(200).json({ message: "Sign-in method disconnected." });
});

// Logout ends every session credential the browser presented, the Bearer
// token and the cookie alike. Ending only the first one named would let a
// dead Bearer leave the cookie's live session behind (#799).
async function endPresentedSessions(req: Request, res: Response): Promise<void> {
  for (const sid of presentedSessionIds(req)) await deleteSession(sid);
  await clearSession(res);
}

router.get("/logout", async (req: Request, res: Response) => {
  await endPresentedSessions(req, res);
  res.redirect(getSiteBaseUrl());
});

router.post("/auth/logout", async (req: Request, res: Response) => {
  await endPresentedSessions(req, res);
  res.json({ ok: true });
});

export default router;
