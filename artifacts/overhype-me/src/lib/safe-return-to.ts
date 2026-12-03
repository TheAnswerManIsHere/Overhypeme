/**
 * Client-side twin of the server's `getSafeReturnTo`
 * (`artifacts/api-server/src/lib/safeReturnTo.ts`).
 *
 * Sanitizes a caller-supplied redirect target to a plain same-origin path.
 * Absolute URLs (`https://evil.com`), protocol-relative (`//evil.com`) and
 * non-path schemes (`javascript:…`) are all rejected — the last of those
 * executes if handed to `window.location.href`, and our CSP is still
 * Report-Only, so there is no second line of defence behind this function.
 *
 * The matching rules are deliberately identical to the server's, including
 * resolving against a fixed base and re-checking the hostname afterwards:
 * WHATWG URL parsing rewrites backslashes to slashes and strips tab/newline,
 * so `/\evil.com` and `/<tab>/evil.com` survive a prefix check and still
 * resolve to a foreign host. Keep the two in step — a client validator that
 * drifts from the server's is the duplicate-source-of-truth trap in
 * docs/ai-context/known-failure-patterns.md.
 *
 * A second normalization check runs on the *resolved* value, not just the
 * input: RFC 3986 dot-segment removal means `/a/..//evil.com` fails both
 * prefix checks (starts with `/`, not `//`) and resolves to hostname
 * `localhost`, yet its serialized path is `//evil.com` — a protocol-relative
 * URL once handed to `location.href`. Re-checking the prefix after
 * resolution, not only before it, is what catches this.
 *
 * Differs from the server's in its miss value only: this returns `null` rather
 * than `"/"`, so callers can tell "no destination given" from "a destination
 * was given and it was rejected" and keep their existing null-handling.
 *
 * @purpose Client-side twin of the server's getSafeReturnTo: reduces a redirect target to a same-origin path by the same rules, returning null rather than / on a miss so callers can tell no destination from a rejected one; and builds the links to the sign-in page's two sides, Sign in (/login) and Create account (/signup), plus the one for a caller that doesn't know which (Issue #1541).
 * @subsystem security
 */
import { isSharedArrival } from "@/lib/shared-arrival";
import { lastSignInMethod } from "@/lib/lastSignIn";

export function getSafeReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return null;
  }
  try {
    const url = new URL(value, "http://localhost");
    if (url.hostname !== "localhost") return null;
    const resolved = url.pathname + url.search + url.hash;
    if (resolved.startsWith("//")) return null;
    return resolved;
  } catch {
    return null;
  }
}

/**
 * Pages that are themselves part of signing in: coming back to one after
 * signing in would be a dead end, so a sign-in link from them carries no
 * destination and lands on the home page as before. Mirrors the server's
 * list (`artifacts/api-server/src/lib/safeReturnTo.ts`); keep the two in step.
 */
const SIGN_IN_FLOW_ROOTS = ["/login", "/signup", "/sign-in/connect", "/forgot-password", "/reset-password", "/check-email", "/verify-email", "/onboard"];

/** The sign-in page's two sides (Issue #1541): one page, two addresses. */
export const SIGN_IN_PATH = "/login";
export const SIGN_UP_PATH = "/signup";

function authHrefFrom(base: string, location: string): string {
  const safe = getSafeReturnTo(location);
  if (!safe || safe === "/") return base;
  const path = safe.split(/[?#]/)[0] ?? safe;
  if (SIGN_IN_FLOW_ROOTS.some((root) => path === root || path.startsWith(`${root}/`))) return base;
  return `${base}?from=${encodeURIComponent(safe)}`;
}

function here(): string | null {
  return typeof window === "undefined" ? null : window.location.pathname + window.location.search;
}

/**
 * The sign-in link that brings you back to `location` afterwards (David, Q6,
 * Issue #1132: every sign-in returns to the page you were on). `location` is
 * a same-site path with its query; anything `getSafeReturnTo` refuses, the
 * home page, and a sign-in-flow page all give plain `/login`. Login reads the
 * destination from `from`. Opens on the Sign in side.
 */
export function loginHrefFrom(location: string): string {
  return authHrefFrom(SIGN_IN_PATH, location);
}

/** The sign-in link that brings you back to the page you are on now. */
export function loginHrefHere(): string {
  const loc = here();
  return loc === null ? SIGN_IN_PATH : loginHrefFrom(loc);
}

/** The same page opened on Create account (Issue #1541), for a caller that means sign up. */
export function signupHrefFrom(location: string): string {
  return authHrefFrom(SIGN_UP_PATH, location);
}

/** Sign-up, returning to the page you are on now. */
export function signupHrefHere(): string {
  const loc = here();
  return loc === null ? SIGN_UP_PATH : signupHrefFrom(loc);
}

/** What decides the side for a caller that doesn't know (Issue #1541, Q7: 1). */
export interface AccountSideSignals {
  /** This tab's visit began on something shared. */
  sharedArrival: boolean;
  /** This device has signed in before. */
  signedInBefore: boolean;
}

function currentSignals(): AccountSideSignals {
  return { sharedArrival: isSharedArrival(), signedInBefore: lastSignInMethod() !== null };
}

/**
 * For a caller that just needs an account (react, comment, a sign-in gate):
 * Create account when the visit began on something shared, otherwise Sign in
 * when this device has signed in before, and Create account when it has not.
 */
export function accountHrefFrom(location: string, signals: AccountSideSignals = currentSignals()): string {
  const signUp = signals.sharedArrival || !signals.signedInBefore;
  return signUp ? signupHrefFrom(location) : loginHrefFrom(location);
}

/** The same, returning to the page you are on now. */
export function accountHrefHere(signals?: AccountSideSignals): string {
  const loc = here();
  if (loc === null) return SIGN_UP_PATH;
  return accountHrefFrom(loc, signals);
}

/** The safe `returnTo` from a query string, or `/`. */
export function returnToFromSearch(search: string): string {
  return getSafeReturnTo(new URLSearchParams(search).get("returnTo")) ?? "/";
}

/** Where set-up ends when a sign-up recorded no page to return to (as before Issue #1203). */
const PROFILE_AFTER_VERIFY = "/profile?emailVerified=1";

/**
 * Onboarding after an email is verified, ending on the page the sign-up came
 * from when the server handed one back (Issue #1203, Q6), re-checked here, and
 * on the profile otherwise. `verified=1` lets onboarding count it once.
 */
export function onboardAfterVerify(returnTo: unknown): string {
  const destination = getSafeReturnTo(returnTo) ?? PROFILE_AFTER_VERIFY;
  return `/onboard?returnTo=${encodeURIComponent(destination)}&verified=1`;
}
