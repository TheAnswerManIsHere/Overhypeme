import { describe, expect, it } from "vitest";
import {
  identityAuthStateFor,
  canShowPersonalizedContent,
  canStartBuilder,
  isIdentityComplete,
  creationRouteFactPath,
  isCreationRoute,
  isLandingExceptionPath,
  isSuppressedPath,
  mustWaitForIdentity,
  shouldAskForIdentity,
  type IdentityCompleteness,
  type IdentityDecisionInput,
} from "./identity";

const NONE: IdentityCompleteness = { hasName: false, pronounsSupplied: false };
const NAME_ONLY: IdentityCompleteness = { hasName: true, pronounsSupplied: false };
const PRONOUNS_ONLY: IdentityCompleteness = { hasName: false, pronounsSupplied: true };
const COMPLETE: IdentityCompleteness = { hasName: true, pronounsSupplied: true };

function ask(over: Partial<IdentityDecisionInput>): boolean {
  return shouldAskForIdentity({
    auth: "signedOut",
    completeness: NONE,
    location: "/search",
    landingLocation: "/search",
    landingLapsed: false,
    ...over,
  });
}

describe("isSuppressedPath", () => {
  it.each(["/login", "/signup", "/signup?from=%2Fx", "/onboard", "/forgot-password", "/reset-password", "/verify-email", "/admin", "/admin/facts", "/login?x=1", "/account/deletion", "/account/deletion?scheduled=x", "/terms", "/privacy", "/copyright", "/guidelines", "/support", "/support?category=account", "/report", "/report?fact=1", "/pricing", "/pricing?pack=success"])(
    "suppresses %s",
    (p) => expect(isSuppressedPath(p)).toBe(true),
  );
  it.each(["/", "/loginx", "/administrator", "/accounts", "/search", "/facts/1", "/profile", "/supporters", "/reports", "/reporting", "/pricingx", "/@chuck"])(
    "does not suppress %s",
    (p) => expect(isSuppressedPath(p)).toBe(false),
  );
});

describe("isLandingExceptionPath", () => {
  // A fact page joins them (Issue #1731, David's Q24: 1, 2026-12-08, reversing Phase 4's rule of 2026-11-04).
  it.each(["/o/abc", "/o/abc?x=1", "/i/abc", "/i/abc?x=1", "/facts/7", "/facts/7?ref=share"])("treats %s as a landing page", (p) =>
    expect(isLandingExceptionPath(p)).toBe(true),
  );
  it.each(["/facts/7/overhype", "/facts/7/ai-image", "/m", "/o/abc/x", "/i", "/i/abc/x", "/", "/search", "/video/12"])("does not treat %s as a landing page", (p) =>
    expect(isLandingExceptionPath(p)).toBe(false),
  );
});

describe("isIdentityComplete", () => {
  it("needs both a name and supplied pronouns", () => {
    expect(isIdentityComplete(NONE)).toBe(false);
    expect(isIdentityComplete(NAME_ONLY)).toBe(false);
    expect(isIdentityComplete(PRONOUNS_ONLY)).toBe(false);
    expect(isIdentityComplete(COMPLETE)).toBe(true);
  });
});

describe("shouldAskForIdentity", () => {
  it("asks a signed-out visitor with any incomplete identity on an ordinary page", () => {
    for (const c of [NONE, NAME_ONLY, PRONOUNS_ONLY]) {
      expect(ask({ completeness: c })).toBe(true);
    }
    // The welcome screen asks a nameless visitor on the Facts addresses instead (Issue #1731).
    expect(ask({ completeness: NONE, location: "/", landingLocation: "/" })).toBe(false);
    expect(ask({ completeness: PRONOUNS_ONLY, location: "/goat", landingLocation: "/goat" })).toBe(false);
    expect(ask({ completeness: NAME_ONLY, location: "/", landingLocation: "/" })).toBe(true);
  });

  it("never asks for a complete identity", () => {
    expect(ask({ completeness: COMPLETE })).toBe(false);
  });

  it("never asks while auth is loading", () => {
    expect(ask({ auth: "loading" })).toBe(false);
  });

  it("never asks on a suppressed page, but does on a near-miss sibling", () => {
    expect(ask({ location: "/login", landingLocation: "/login" })).toBe(false);
    expect(ask({ location: "/admin/users", landingLocation: "/" })).toBe(false);
    expect(ask({ location: "/loginx", landingLocation: "/loginx" })).toBe(true);
  });

  it("never asks a signed-out visitor on a members-only page, even after an action waits there (F58)", () => {
    for (const path of ["/library", "/profile", "/activity", "/submit", "/library/"]) {
      expect(ask({ location: path, landingLocation: "/search", landingLapsed: true })).toBe(false);
      expect(ask({ location: path, landingLocation: path, actionPending: true })).toBe(false);
    }
    // Signed in, a members-only page asks an incomplete account like any page.
    expect(ask({ auth: "signedIn", location: "/library", landingLocation: "/library", accountDisplayName: null, accountPronouns: null })).toBe(true);
    // A near-miss sibling still asks.
    expect(ask({ location: "/libraryx", landingLocation: "/libraryx" })).toBe(true);
  });

  it("does not ask on the shared Overhype the visit landed on", () => {
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc" })).toBe(false);
  });

  // Issue #1731 (Q24: 1): a shared fact shows first, like a shared Overhype; it asks once the visitor moves on or acts.
  it("does not ask on the fact page the visit landed on, until the visitor moves on or acts", () => {
    expect(ask({ location: "/facts/7", landingLocation: "/facts/7" })).toBe(false);
    expect(ask({ location: "/facts/7", landingLocation: "/facts/7", completeness: NAME_ONLY })).toBe(false);
    expect(ask({ location: "/facts/7", landingLocation: "/facts/7", actionPending: true })).toBe(true);
    expect(ask({ location: "/facts/8", landingLocation: "/facts/7" })).toBe(true);
    expect(ask({ location: "/facts/7", landingLocation: "/facts/7", completeness: COMPLETE })).toBe(false);
  });

  // Walk items W1 and W27 (Issue #1566): a creator's page shows first however it was reached; an old handle
  // moves to the current one, so an exception for the landing address alone would lapse on the way.
  it("does not ask on a creator's page until the visitor acts there", () => {
    for (const c of [NONE, NAME_ONLY]) {
      expect(ask({ completeness: c, location: "/@chuck", landingLocation: "/@chuck" })).toBe(false);
      expect(ask({ completeness: c, location: "/@chuck", landingLocation: "/@oldname", landingLapsed: true })).toBe(false);
    }
    expect(ask({ location: "/@chuck", landingLocation: "/@chuck", actionPending: true })).toBe(true);
    // Only a creator's own address: what is under it, or merely contains an @, asks like any page.
    for (const path of ["/@", "/@chuck/x", "/search/@chuck", "/chuck@home"]) {
      expect(ask({ location: path, landingLocation: path })).toBe(true);
    }
  });

  it("never asks on Pricing, even with a wait elsewhere", () => {
    expect(ask({ completeness: NONE, location: "/pricing", landingLocation: "/pricing" })).toBe(false);
    expect(ask({ completeness: NONE, location: "/pricing", landingLocation: "/search", landingLapsed: true })).toBe(false);
    expect(ask({ auth: "signedIn", location: "/pricing", landingLocation: "/pricing", accountDisplayName: null, accountPronouns: null })).toBe(false);
  });

  it("asks once the visitor leaves the landing page", () => {
    expect(ask({ location: "/search", landingLocation: "/o/abc" })).toBe(true);
    expect(ask({ location: "/o/def", landingLocation: "/o/abc" })).toBe(true);
  });

  it("keeps asking after the visit returns to its landing page (Back, or the app routing there)", () => {
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc", landingLapsed: true })).toBe(true);
  });

  // Phase 3: an in-page action on the landing page asks first.
  it("asks on the landing page while an in-page action waits, and only then", () => {
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc", actionPending: true })).toBe(true);
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc", actionPending: false })).toBe(false);
  });

  it("a waiting action never makes a complete identity, a suppressed page or loading auth ask", () => {
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc", actionPending: true, completeness: COMPLETE })).toBe(false);
    expect(ask({ location: "/login", landingLocation: "/o/abc", actionPending: true })).toBe(false);
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc", actionPending: true, auth: "loading" })).toBe(false);
  });

  // Issue #1731, version 3: signed out, a builder means Create account, so nothing asks; a signed-in account missing its name is still asked there.
  it("asks a signed-in account on a builder sub-route even when the visit landed there, and never a signed-out visitor", () => {
    expect(ask({ location: "/facts/7/overhype", landingLocation: "/facts/7/overhype", auth: "signedIn" as const, accountEligible: true, accountDisplayName: null, accountPronouns: null })).toBe(true);
    expect(ask({ location: "/facts/7/overhype", landingLocation: "/facts/7/overhype" })).toBe(false);
  });

  // Phase 2: a set-up account is complete when the ACCOUNT has a name and
  // pronouns, whatever the browser holds.
  it("asks a set-up signed-in account missing a name or pronouns, whatever the browser holds", () => {
    const signedIn = { auth: "signedIn" as const, accountEligible: true };
    expect(ask({ ...signedIn, completeness: NONE, accountDisplayName: null, accountPronouns: "she/her" })).toBe(true);
    expect(ask({ ...signedIn, completeness: COMPLETE, accountDisplayName: "  ", accountPronouns: "she/her" })).toBe(true);
    expect(ask({ ...signedIn, completeness: COMPLETE, accountDisplayName: "Raena", accountPronouns: null })).toBe(true);
    expect(ask({ ...signedIn, completeness: NONE, accountDisplayName: "Raena", accountPronouns: "she/her" })).toBe(false);
  });

  it("never asks an account that is not set up: onboarding is where it answers", () => {
    expect(ask({ auth: "signedIn", accountEligible: false, completeness: NONE, accountDisplayName: null, accountPronouns: null })).toBe(false);
    // /check-email included: the account is not set up there either.
    expect(ask({ auth: "signedIn", accountEligible: false, completeness: NONE, location: "/check-email", landingLocation: "/" })).toBe(false);
  });
});

describe("canStartBuilder", () => {
  it("waits while auth is loading", () => {
    expect(canStartBuilder("loading", COMPLETE)).toBe(false);
  });
  it("starts a signed-out builder only from a complete identity", () => {
    expect(canStartBuilder("signedOut", NONE)).toBe(false);
    expect(canStartBuilder("signedOut", NAME_ONLY)).toBe(false);
    expect(canStartBuilder("signedOut", PRONOUNS_ONLY)).toBe(false);
    expect(canStartBuilder("signedOut", COMPLETE)).toBe(true);
  });
  it("starts a signed-in builder only from a complete account (Phase 2)", () => {
    expect(canStartBuilder("signedIn", NONE, true)).toBe(true);
    expect(canStartBuilder("signedIn", COMPLETE, false)).toBe(false);
  });
});

describe("mustWaitForIdentity (Phase 3: whether an in-page action waits)", () => {
  const base = { auth: "signedOut" as const, completeness: NONE, location: "/o/abc", landingLocation: "/o/abc", landingLapsed: false };
  it("waits on the landing page for an incomplete identity, though arrival never asked", () => {
    expect(mustWaitForIdentity(base)).toBe(true);
  });
  it("waits while auth is still unknown, even for a complete identity", () => {
    expect(mustWaitForIdentity({ ...base, auth: "loading", completeness: COMPLETE })).toBe(true);
  });
  it("runs at once for a complete identity, on a page that never asks, and for an account not yet set up", () => {
    expect(mustWaitForIdentity({ ...base, completeness: COMPLETE })).toBe(false);
    expect(mustWaitForIdentity({ ...base, location: "/login" })).toBe(false);
    expect(mustWaitForIdentity({ ...base, auth: "signedIn", accountEligible: false })).toBe(false);
  });
  it("signed in, waits for the account, not the browser copy", () => {
    expect(mustWaitForIdentity({ ...base, auth: "signedIn", completeness: COMPLETE, accountEligible: true, accountDisplayName: null, accountPronouns: "she/her" })).toBe(true);
    expect(mustWaitForIdentity({ ...base, auth: "signedIn", accountEligible: true, accountDisplayName: "Raena", accountPronouns: "she/her" })).toBe(false);
  });
});

describe("canShowPersonalizedContent (Phase 4: a fact never renders as \"__\")", () => {
  const base = { auth: "signedOut" as const, completeness: NONE, location: "/facts/7", landingLocation: "/", landingLapsed: true };
  it("holds while auth is unknown (loading or failed) and the browser identity is incomplete", () => {
    for (const c of [NONE, NAME_ONLY, PRONOUNS_ONLY]) {
      expect(canShowPersonalizedContent({ ...base, auth: "loading", completeness: c })).toBe(false);
    }
  });
  it("shows while auth is unknown when the browser identity is complete", () => {
    expect(canShowPersonalizedContent({ ...base, auth: "loading", completeness: COMPLETE })).toBe(true);
  });
  it("holds while the sheet would ask, signed out and for a set-up incomplete account", () => {
    expect(canShowPersonalizedContent(base)).toBe(false);
    expect(canShowPersonalizedContent({ ...base, completeness: NAME_ONLY })).toBe(false);
    expect(canShowPersonalizedContent({ ...base, auth: "signedIn", accountEligible: true, accountDisplayName: "Raena", accountPronouns: null, completeness: COMPLETE })).toBe(false);
  });
  it("shows for a complete identity, signed out or in", () => {
    expect(canShowPersonalizedContent({ ...base, completeness: COMPLETE })).toBe(true);
    expect(canShowPersonalizedContent({ ...base, auth: "signedIn", accountEligible: true, accountDisplayName: "Raena", accountPronouns: "she/her", completeness: COMPLETE })).toBe(true);
  });
  it("holds a complete account until the browser copy has its name, so the fact never renders before the mirror", () => {
    expect(canShowPersonalizedContent({ ...base, auth: "signedIn", accountEligible: true, accountDisplayName: "Raena", accountPronouns: "she/her", completeness: NONE })).toBe(false);
  });
  it("shows for an account onboarding has not finished, which the sheet never asks", () => {
    expect(canShowPersonalizedContent({ ...base, auth: "signedIn", accountEligible: false })).toBe(true);
  });
});

describe("identityAuthStateFor (#866: a failed sign-in check never strands a fact page)", () => {
  it("is loading while the read is in flight, whatever the browser holds", () => {
    for (const c of [NONE, NAME_ONLY, COMPLETE]) expect(identityAuthStateFor("loading", false, c)).toBe("loading");
  });
  it("treats a failed read as signed out when the browser identity is incomplete, so the sheet asks", () => {
    for (const c of [NONE, NAME_ONLY, PRONOUNS_ONLY]) {
      const auth = identityAuthStateFor("failed", false, c);
      expect(auth).toBe("signedOut");
      const decision = { auth, completeness: c, location: "/facts/7", landingLocation: "/", landingLapsed: true };
      expect(shouldAskForIdentity({ ...decision, actionPending: false })).toBe(true);
    }
  });
  it("keeps a failed read unknown when the browser identity is complete, and the page shows", () => {
    const auth = identityAuthStateFor("failed", false, COMPLETE);
    expect(auth).toBe("loading");
    expect(canShowPersonalizedContent({ auth, completeness: COMPLETE, location: "/facts/7", landingLocation: "/", landingLapsed: true })).toBe(true);
  });
  it("follows the answer once the read resolves", () => {
    expect(identityAuthStateFor("resolved", true, NONE)).toBe("signedIn");
    expect(identityAuthStateFor("resolved", false, COMPLETE)).toBe("signedOut");
  });
});

// #1557: the sheet can be closed; a closed tab browses with the fallback, but
// creation still asks (Q16) and closing there cancels it (Q18).
describe("isCreationRoute", () => {
  it.each(["/facts/7/overhype", "/facts/7/ai-image", "/facts/7/picture", "/facts/7/overhype?gag=2"])("treats %s as creation", (p) =>
    expect(isCreationRoute(p)).toBe(true),
  );
  it.each(["/facts/7", "/facts/7/comments", "/facts/overhype", "/o/abc", "/i/abc", "/submit", "/facts/7/overhype/x"])("does not treat %s as creation", (p) =>
    expect(isCreationRoute(p)).toBe(false),
  );
  it("names the fact page a creation route belongs to, and nothing for any other path", () => {
    expect(creationRouteFactPath("/facts/7/overhype?gag=2")).toBe("/facts/7");
    expect(creationRouteFactPath("/facts/7/ai-image")).toBe("/facts/7");
    expect(creationRouteFactPath("/facts/7")).toBeNull();
  });
});

describe("a dismissed tab (#1557)", () => {
  it("is not asked again on ordinary pages, signed out or with an incomplete account", () => {
    for (const c of [NONE, NAME_ONLY, PRONOUNS_ONLY]) expect(ask({ completeness: c, dismissed: true })).toBe(false);
    expect(ask({ dismissed: true, location: "/facts/7", landingLocation: "/facts/7" })).toBe(false);
    expect(ask({ dismissed: true, auth: "signedIn", accountEligible: true, accountDisplayName: null, accountPronouns: "she/her" })).toBe(false);
  });

  it("is not asked again while an ordinary in-page action waits, so the action runs with the fallback", () => {
    expect(ask({ dismissed: true, actionPending: true })).toBe(false);
    expect(mustWaitForIdentity({ auth: "signedOut", completeness: NONE, location: "/search", landingLocation: "/search", landingLapsed: false, dismissed: true })).toBe(false);
  });

  it("is still asked on a creation route when signed in, whether the visit landed there or navigated to it", () => {
    expect(ask({ dismissed: true, location: "/facts/7/overhype", landingLocation: "/facts/7/overhype", auth: "signedIn" as const, accountEligible: true, accountDisplayName: null, accountPronouns: null })).toBe(true);
    expect(ask({ dismissed: true, location: "/facts/7/ai-image", landingLocation: "/" , landingLapsed: true, auth: "signedIn" as const, accountEligible: true, accountDisplayName: null, accountPronouns: null })).toBe(true);
    // Signed out, a builder goes to Create account instead (Issue #1731, version 3).
    expect(ask({ dismissed: true, location: "/facts/7/overhype", landingLocation: "/facts/7/overhype" })).toBe(false);
  });

  it("changes nothing for a complete identity, a suppressed page or loading auth", () => {
    expect(ask({ dismissed: true, completeness: COMPLETE, location: "/facts/7/overhype" })).toBe(false);
    expect(ask({ dismissed: true, location: "/report", landingLocation: "/report" })).toBe(false);
    expect(ask({ dismissed: true, auth: "loading", location: "/facts/7/overhype" })).toBe(false);
  });

  it("lets a fact page render, but never lets a builder start", () => {
    const base = { auth: "signedOut" as const, completeness: NONE, location: "/facts/7", landingLocation: "/facts/7", landingLapsed: false, dismissed: true };
    expect(canShowPersonalizedContent(base)).toBe(true);
    expect(canStartBuilder("signedOut", NONE)).toBe(false);
  });

  it("does not undo the shared-overhype landing exception", () => {
    expect(ask({ location: "/o/abc", landingLocation: "/o/abc" })).toBe(false);
    expect(ask({ dismissed: true, location: "/o/abc", landingLocation: "/o/abc" })).toBe(false);
  });
});

describe("a dead end (Phase 17, increment 2)", () => {
  it("never asks while the not-found page or a missing-item screen shows, unless an action waits", () => {
    const base = { auth: "signedOut" as const, completeness: NONE, location: "/nope", landingLocation: "/nope", landingLapsed: false };
    expect(shouldAskForIdentity({ ...base, deadEnd: true })).toBe(false);
    expect(shouldAskForIdentity({ ...base, deadEnd: false })).toBe(true);
    expect(shouldAskForIdentity({ ...base, deadEnd: true, actionPending: true })).toBe(true);
  });
});
