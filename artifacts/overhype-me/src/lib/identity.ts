/**
 * @purpose The one decision of when to ask a visitor for their name and pronouns (#719): completeness, the pages that never ask, and the shared-content landing exception, as pure functions the identity provider and the welcome sheet consume.
 * @subsystem public-site
 */
import { LEGAL_SLUGS } from "@/generated/legal";

/** Auth as the identity decision sees it. "loading" never asks. */
export type IdentityAuthState = "loading" | "signedOut" | "signedIn";

/**
 * Pages that never show the identity sheet, matched as whole path segments
 * (the four legal pages must be readable before anything is asked: launch
 * Phase 14; the contact page must work from every account state, a
 * signed-out suspended member included, without a name first: #1098; and
 * the report intake is open to anyone signed out, who may have come only to
 * report something: #1547; and member help, which a support reply links to
 * and a suspended or signed-out visitor must be able to read: launch Phase 13,
 * increment 5): `/login` and `/login/x` are suppressed, `/loginx`
 * is not. Every routed page is classified, here or as an asking page in
 * `identity.routes.test.ts`, so a new page never asks by default unnoticed.
 */
const SUPPRESSED_ROOTS: readonly string[] = ["login", "signup", "sign-in", "onboard", "forgot-password", "reset-password", "verify-email", "invite", "admin", "account", "support", "report", "help",
  // A payment in progress is never interrupted to ask a name (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2).
  "checkout",
  // Nothing on Pricing is read with a name, so its offers show first (W27, Issue #1566).
  "pricing", ...LEGAL_SLUGS];

function segments(path: string): string[] {
  const clean = path.split(/[?#]/)[0] ?? "";
  return clean.split("/").filter(Boolean);
}

export function isSuppressedPath(path: string): boolean {
  const first = segments(path)[0];
  return first !== undefined && SUPPRESSED_ROOTS.includes(first);
}

/**
 * The members-only pages (Phase 17, increment 2; F58): signed out, each shows
 * the one sign-in wall and nothing else, so a signed-out visitor is never asked
 * their name there first. Signed in, they ask as any page does.
 */
const MEMBERS_ONLY_ROOTS: readonly string[] = ["library", "profile", "activity", "submit"];

export function isMembersOnlyPath(path: string): boolean {
  const first = segments(path)[0];
  return first !== undefined && MEMBERS_ONLY_ROOTS.includes(first);
}

/**
 * The shared-content pages whose first landing shows their content before
 * asking. `isSharedItemPath`: `/o/:slug` and `/i/:slug` — an Overhype's image
 * already carries its creator's name, and an AI Image's picture is drawn as
 * someone already (an AI Image since launch Phase 6, Q14). `isLandingExceptionPath`
 * adds `/facts/:id` (Issue #1731, David's Q24: 1 of
 * 2026-12-08, reversing identity-flow Phase 4's rule of 2026-11-04 that a fact
 * page asks on arrival): a shared fact shows first, read with "Your Name" or
 * the name its link carries.
 */
export function isSharedItemPath(path: string): boolean {
  const s = segments(path);
  return s.length === 2 && (s[0] === "o" || s[0] === "i");
}

export function isLandingExceptionPath(path: string): boolean {
  const s = segments(path);
  return s.length === 2 && (s[0] === "o" || s[0] === "i" || s[0] === "facts");
}

/**
 * A creator's page, `/@handle`: a link its owner shares, so it shows first and
 * asks only when the visitor acts there (W27, Issue #1566). Unlike the landing
 * exception above it never lapses: an old handle moves to the current one,
 * which leaves the landing address before anything has been seen.
 */
export function isCreatorPath(path: string): boolean {
  const s = segments(path);
  return s.length === 1 && s[0]!.length > 1 && s[0]!.startsWith("@");
}

/**
 * The Facts addresses a first-time visitor meets the welcome screen on
 * (Issue #1731): the bare address and the four tabs,
 * with or without a trailing slash.
 */
export function isWelcomePath(path: string): boolean {
  const s = segments(path);
  return s.length === 0 || (s.length === 1 && ["hot", "goat", "fresh", "discover"].includes(s[0]!));
}

/**
 * Whether the welcome screen replaces the Facts page now (Issue #1731): "show"
 * for a signed-out visitor with no name who has not skipped it in this tab, on
 * a welcome path; "wait" while auth is unknown for a nameless visitor there, so
 * a member never sees it flash; "hide" otherwise. While it shows or waits, the
 * identity sheet never opens: the welcome screen is the ask.
 */
export type WelcomeScreenState = "show" | "wait" | "hide";
export function welcomeScreenState(input: { auth: IdentityAuthState; hasName: boolean; dismissed?: boolean; location: string }): WelcomeScreenState {
  if (!isWelcomePath(input.location) || input.hasName || input.dismissed) return "hide";
  if (input.auth === "loading") return "wait";
  return input.auth === "signedOut" ? "show" : "hide";
}

export interface IdentityCompleteness {
  /** A non-empty name is held. */
  hasName: boolean;
  /** Pronouns were supplied by the visitor or a link, not the rendering fallback. */
  pronounsSupplied: boolean;
}

export function isIdentityComplete(c: IdentityCompleteness): boolean {
  return c.hasName && c.pronounsSupplied;
}

/** A signed-in account's identity is complete: a name and pronouns, both on the account. */
export function isAccountComplete(displayName: string | null | undefined, pronouns: string | null | undefined): boolean {
  return !!displayName?.trim() && !!pronouns?.trim();
}

export interface IdentityDecisionInput {
  auth: IdentityAuthState;
  completeness: IdentityCompleteness;
  /** A signed-in account's display name. */
  accountDisplayName?: string | null;
  /** A signed-in account's pronouns. */
  accountPronouns?: string | null;
  /**
   * Whether the signed-in account is set up (verified and onboarded). An
   * account that is not is never asked here: onboarding is where it answers,
   * and the server refuses its identity writes until then.
   */
  accountEligible?: boolean;
  /** The current location (path). */
  location: string;
  /** The path this visit landed on (the first page of the page load). */
  landingLocation: string;
  /**
   * The visit has left its landing page at least once. The exception lapses
   * for good then: returning to the landing path (Back, or the app routing
   * there) does not restore it.
   */
  landingLapsed: boolean;
  /**
   * An in-page action is waiting for a complete identity (Phase 3,
   * `askBefore`). While it waits, the landing page asks too: the visitor
   * asked to do something, so the content-first exception has done its job.
   */
  actionPending?: boolean;
  /**
   * The visitor closed the sheet in this browser tab without a name (#1557).
   * Outside a creation route the sheet then stays away and pages render with
   * the fallback identity; it never makes the chosen identity complete.
   */
  dismissed?: boolean;
  /**
   * A dead end is showing (Phase 17, increment 2): the not-found page or an item page's missing-item screen.
   * It says what happened and offers a way back; it never asks for a name first.
   */
  deadEnd?: boolean;
}

/** The name a nameless visitor's facts render with (#983, #1557; "Your Name" since Issue #1731). Never stored, never a builder's seed. */
export const FALLBACK_NAME = "Your Name";

/**
 * The creation routes (#1557, Q16): the Overhype and AI Image builders under a
 * fact, and the old picture path that redirects to the AI Image one. They put
 * the visitor's name into something made, so a dismissal never stops them
 * asking, and closing the sheet on one cancels the creation.
 */
export function isCreationRoute(path: string): boolean {
  return creationRouteFactPath(path) !== null;
}

/** The fact page a creation route belongs to (`/facts/:id`), or null when the path is not a creation route. */
export function creationRouteFactPath(path: string): string | null {
  const s = segments(path);
  return s.length === 3 && s[0] === "facts" && (s[2] === "overhype" || s[2] === "ai-image" || s[2] === "picture") ? `/facts/${s[1]}` : null;
}

/**
 * The identity decision's view of the auth read. A read still loading is
 * "loading". A read that FAILED is not "signed out" (identity-flow Phase 2:
 * "unknown is not missing"), so while the browser already holds a complete
 * identity it stays "loading" and the page shows with that identity. But when
 * the browser holds no complete identity, waiting on an answer that will not
 * come leaves the visitor on a spinner with nothing to answer (#866), so the
 * failed read is treated as signed out: the sheet asks for what is missing,
 * and the page renders once it is given.
 */
export function identityAuthStateFor(
  status: "loading" | "resolved" | "failed",
  isAuthenticated: boolean,
  completeness: IdentityCompleteness,
): IdentityAuthState {
  if (status === "loading") return "loading";
  if (status === "failed") return isIdentityComplete(completeness) ? "loading" : "signedOut";
  return isAuthenticated ? "signedIn" : "signedOut";
}

/** Whether the identity sheet should be open right now. */
export function shouldAskForIdentity(input: IdentityDecisionInput): boolean {
  const { auth, completeness, accountDisplayName, location, landingLocation, landingLapsed } = input;
  if (auth === "loading") return false;
  if (isSuppressedPath(location)) return false;
  // A signed-out visitor on a builder goes straight to Create account (Issue #1731, version 3); nothing asks first.
  if (auth === "signedOut" && isCreationRoute(location)) return false;
  // A dead end says what happened and offers a way back, never a name ask first.
  if (input.deadEnd && !input.actionPending) return false;
  if (isCreatorPath(location) && !input.actionPending) return false;
  // A signed-out visitor on a members-only page meets the sign-in wall, never the name ask first (F58).
  if (auth === "signedOut" && isMembersOnlyPath(location)) return false;
  // The welcome screen is the ask on its own paths (Issue #1731).
  if (welcomeScreenState({ auth, hasName: input.completeness.hasName, dismissed: input.dismissed, location }) !== "hide") return false;
  // A dismissed tab is not asked again outside a creation route (#1557): an
  // action waiting there runs with the fallback, since none of them puts the
  // visitor's name into anything made.
  if (input.dismissed && !isCreationRoute(location)) return false;
  if (!input.actionPending && !landingLapsed && location === landingLocation && isLandingExceptionPath(landingLocation)) {
    return false;
  }
  if (auth === "signedIn") {
    // Identity-flow Phase 2: a set-up account is complete when the ACCOUNT
    // has both a name and pronouns, whatever the browser holds; one missing
    // either is asked once, through the same sheet, and the answer saves to
    // the account. (Phase 1 asked only when neither held a name.)
    if (input.accountEligible === false) return false;
    return !isAccountComplete(accountDisplayName, input.accountPronouns);
  }
  return !isIdentityComplete(completeness);
}

/**
 * Whether an in-page action taken now must wait for the identity (Phase 3,
 * `askBefore`): auth is still unknown, or the sheet would ask on this page
 * once the action is pending. False means it runs at once: the identity is
 * complete, the page never asks, or the account is not set up yet and
 * onboarding is where it answers.
 */
export function mustWaitForIdentity(input: Omit<IdentityDecisionInput, "actionPending">): boolean {
  return input.auth === "loading" || shouldAskForIdentity({ ...input, actionPending: true });
}

/**
 * Whether a page may render personalized content (a fact read with the
 * visitor's name) now, identity-flow Phase 4. False while the identity that
 * would render is not known to be there yet: auth unknown with an incomplete
 * browser identity, the sheet about to ask or asking, or a complete signed-in
 * account whose name the browser copy has not received yet. True otherwise,
 * including an account onboarding has not finished, which the sheet never
 * asks. The fact page shows its loading surface until it holds, so a fact is
 * never shown as "__".
 */
export function canShowPersonalizedContent(input: Omit<IdentityDecisionInput, "actionPending">): boolean {
  const { auth, completeness } = input;
  if (auth === "loading") return isIdentityComplete(completeness);
  if (shouldAskForIdentity({ ...input, actionPending: false })) return false;
  if (auth === "signedIn" && isAccountComplete(input.accountDisplayName, input.accountPronouns)) {
    return completeness.hasName;
  }
  return true;
}

/**
 * Whether a builder may initialize its draft from the identity now. A builder
 * copies the identity once, at mount, so it starts only from a complete one.
 * A signed-out arrival needs a complete browser identity; a signed-in one, a
 * complete account (Phase 2).
 */
export function canStartBuilder(
  auth: IdentityAuthState,
  completeness: IdentityCompleteness,
  accountComplete = true,
): boolean {
  if (auth === "loading") return false;
  // A signed-in builder starts only from a complete account (Phase 2).
  if (auth === "signedIn") return accountComplete;
  return isIdentityComplete(completeness);
}

/** A name and pronouns, each null where nobody has given it. */
export interface IdentityHalves {
  name: string | null;
  pronouns: string | null;
}

/** What is already known of the visitor: signed in, each half the account holds wins over this browser's copy, which fills only a half the account lacks (identity-flow Phase 2, "the account wins"). */
export function suppliedIdentity(
  account: { displayName?: string | null; pronouns?: string | null } | null,
  browser: { name: string; pronouns: string; pronounsSupplied: boolean },
): IdentityHalves {
  return {
    name: account?.displayName?.trim() || browser.name.trim() || null,
    pronouns: account?.pronouns?.trim() || (browser.pronounsSupplied ? browser.pronouns.trim() : "") || null,
  };
}

/** Which ask is due: the front door's welcome screen, its wait for the sign-in check, or the ordinary ask over a page. */
export type AskSurface = "page" | "wait" | "dialog";
export function askSurface(input: IdentityDecisionInput): AskSurface | null {
  const screen = welcomeScreenState({ auth: input.auth, hasName: input.completeness.hasName, dismissed: input.dismissed, location: input.location });
  if (screen !== "hide") return screen === "show" ? "page" : "wait";
  return shouldAskForIdentity(input) ? "dialog" : null;
}
