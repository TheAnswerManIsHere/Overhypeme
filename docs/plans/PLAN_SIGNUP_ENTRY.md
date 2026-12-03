# Plan — one sign-in page with two visible sides (Issue #1541)

## Summary for David

1. **Problem.** A friend who taps **Make your own** on a shared meme lands on a page that says SIGN IN. Creating an account is a small link under the button, so a new person can't tell this is where they sign up.

2. **What you get.**
   - The sign-in page has a two-way switch at the top of the card, **Sign in | Create account**. Both sides are always visible, and the small "Don't have an account?" link goes away.
   - A new address ending in `/signup` opens the same page on **Create account**, and `/login` still opens on **Sign in**.
   - Buttons that mean sign up open on Create account: **Make your own**, the guest photo panel's "Sign up or sign in", Pricing's free **Sign up**, and the meme page's Free tier teaser.
   - Buttons that mean sign in open on Sign in: the header's **Sign in**, an expired or failed sign-in, the password-reset success notice, and every link labelled "Sign in".
   - Places that just need you signed in pick a side for you: reacting, commenting, buying credits, and the Submit, Library and Profile gates. If this browser tab began on a shared meme, a shared Overhype, or a personalised share link (refreshes included), they open on **Create account**. Otherwise they open on **Create account** unless this device has signed in before, in which case they open on **Sign in**. Their buttons now read "Sign up or sign in", so the words never promise one side and open the other.
   - Google and Apple stay on both sides. Switching sides keeps the address in step, so refreshing or sharing the page keeps the same side.

3. **What it leaves out.** A separate sign-up page, and any change to what happens after you sign up.

4. **Questions for David.** None. Your Q7 answer covers it.

5. **How you'll check it.** In a private window, open a shared meme, tap **Make your own**, and see **Create account** selected with the switch visible. Then sign up and land in the builder (UAT T3 resumes). From the header's **Sign in**, see the Sign in side.

6. **Costs and risks that are yours.** None. No paid AI, nothing irreversible.

## Problem

`Login.tsx` always starts on sign-in (`useState<"login" | "register">("login")`), and nothing in the address selects registration. Every caller therefore lands on SIGN IN, with registration behind the "Don't have an account? Sign up" text button. The Phase 6 loop's Make your own (`lib/loop-journey.ts`, `makeYourOwnHref` → `loginHrefFrom(destination)` → `/login?from=…`) was planned to go "to sign-up" (PLAN_PHASE6_THE_LOOP.md:136), so it is also a defect against that plan. The loop's browser test clicks the small link (`e2e/loopJourney.spec.ts:94`), so it walks through the gap.

## Direction

David's Q7 answer: option 1, "One page, two sides" (Issue #1541, comment "Direction agreed with David, 2026-12-03"). The scope file `.agents/reviews/signup-entry/oracle-signup-entry.md` quotes it.

## Product Intent

A new person sees at once that this page is where they create an account, and lands on that side when the app knows they are probably new. A returning member never hunts for Sign in. The loop outcome holds: sign up, onboard, land in the builder.

## Must Not Change

- `from` sanitizing. The `returnTo` stored at registration and honoured after verify and onboarding (`getSafeSignupReturnTo`, `users.signup_return_to`, `onboardAfterVerify`).
- The endpoints, the field validation, read-only pausing of account creation (`PausedWhenReadOnly`, `isReadOnlyNow`), the Last used badges, the error, reset and suspended notices, and the check-your-email screen.
- Google and Apple behaviour. No server API or schema change.

## Settled Decisions

- Tier C behaviour change, approved by David in words (Q7: 1). The Make your own half is also a defect against the Phase 6 plan.
- One component, `Login.tsx`. Its side comes from the route: `/signup` → Create account, `/login` → Sign in. A `?side=` parameter was rejected: two clean addresses read better in an email or a share, and they need no parsing.
- The fallback for callers that don't know lives in one helper, not in the page. `/login` and `/signup` stay deterministic, and the helper reads `lastSignInMethod()` (synchronous `localStorage`, Issue #846) when it renders.
- "An action tapped after arriving from a share link" is a known context, and the device history does not decide it (Astra, round 1, S2). The identity module already reads this page load's landing once, before any rendering (`LANDING_LOCATION`, and the personalised-link parameters `displayName`/`pronouns` in `hooks/use-person-name.ts`). It now also exports `SHARED_ARRIVAL`: true when the load landed on `/m/:slug` or `/o/:slug`, or carried personalised-link parameters. The `account*` helpers open Create account when `SHARED_ARRIVAL` is true, and fall back to device history only when it is false. It lasts for the tab, not just the page load (Astra, round 2): a shared landing writes a marker to `sessionStorage`, and `SHARED_ARRIVAL` reads that marker. So a refresh after the share parameters were stripped still counts as shared arrival. Closing the tab ends it. Unavailable storage falls back to the page load's own signal. Side is never inferred from `from`.
- Now: the page, the route, the helpers and the caller re-pointing. Next: none. Never: a second page.
- Ceremony: production-phase feature work. Short plan, Astra's review, David's approval, then the standard code-review loop. The subsystem is accounts-auth (sensitive) for review purposes.

## Proposed Design

**Page (`pages/Login.tsx`).** `<Route path="/login">` and `<Route path="/signup">` both render `Login`. The side is derived from the current route on every render (`useLocation()`: `/signup` → Create account, otherwise Sign in), not held in local state. There is one mounted page across both routes, with no route `key`s: Astra reproduced that Wouter 3.9's patched `replaceState` would remount a keyed page and clear typed details (round 1, P1). So the header's Sign in tapped on `/signup`, Back and Forward, and a tab selection all move the side through the same route, and the email and password typed so far survive a tab switch. The name-field auto-fill still restarts when Create account is entered. A **tablist** at the top of the card holds two tabs, "Sign in" and "Create account" (`role="tablist"`/`role="tab"`, `aria-selected`, test ids `auth-side-signin` and `auth-side-signup`). Selecting a tab navigates with replace to the other address, keeping the raw query string (`/login` ↔ `/signup`), so Back does not step through tab flips. It also clears the error and resets the name-field touch flags, as the old link did. The heading and subtitle stay as they are per mode. The bottom "Don't have an account? / Already have an account?" block is removed. Google and Apple stay below the OR divider on both sides. The submit button keeps its words (SIGN IN / CREATE ACCOUNT). Tabs are `role="tab"`, so tests and screen readers can tell them apart from the submit button.

**Helpers (`lib/safe-return-to.ts`).** The existing `loginHrefFrom` and `loginHrefHere` stay as they are (Sign in). New: `signupHrefFrom(location)` and `signupHrefHere()`, the same sanitizing with `/signup` as the base. New: `accountHrefFrom(location)` and `accountHrefHere()`, for callers that don't know. They return the sign-up form when `SHARED_ARRIVAL` is true. Otherwise they return the sign-in form when `lastSignInMethod()` is non-null, and the sign-up form when it is null. Both inputs can be injected for tests. One internal builder serves all three, so the sanitizing is not copied.

**Registries that must learn `/signup`:** the client and server `SIGN_IN_FLOW_ROOTS` (`lib/safe-return-to.ts`, `api-server/src/lib/safeReturnTo.ts`), so `/signup` is never a return-to destination. `setup-redirect.ts` `SETUP_EXEMPT_ROOTS`. `identity.ts` `SUPPRESSED_ROOTS` (`"signup"`), so the welcome sheet does not cover the page. `analytics.ts` `STATIC_ROUTES`. `App.tsx` routes.

**Callers.**

| Side | Caller | Change |
|---|---|---|
| Create account | Make your own (`lib/loop-journey.ts`) | `signupHrefFrom(destination)` |
| Create account | Guest photo panel (`GuestPhotoSignupPanel.tsx`) | `signupHrefHere()` |
| Create account | Pricing free **Sign up** (`Pricing.tsx:172`) | `signupHrefHere()` |
| Create account | Meme page Free tier teaser (`memePage/cta/CTABar.tsx:106`) | `signupHrefHere()` |
| Sign in | Navbar, WelcomeModal "Sign in", private meme and Overhype "Sign in", AccountDeletion, ActivityFeed "Sign In", ForgotPassword and SignInConnect back links, CheckEmail, server error redirects, reset success, reinstated email | unchanged (`/login`) |
| Shared arrival, else device history | FactComments (ask + link), ReactionRow ask, AccessGate (Submit, Library, Profile, comments), CreditPacks buy | `accountHrefFrom` / `accountHrefHere()`. The AccessGate buttons ("Sign In to Continue", "Sign In") and FactComments' "Sign in to comment" become "Sign up or sign in" / "Sign up or sign in to comment", matching the guest photo panel's existing words (Astra, round 1, P2) |

## Admin/User UX Impact

Every signed-out person sees the switch. A returning member who taps a reaction or a comment on a device they have signed in on still gets Sign in. On a new device they get Create account, with Sign in one tap away in the switch. That is the trade David's fallback accepts.

## Security, Permissions, and Validation

No new input reaches the server. `/signup` joins both `SIGN_IN_FLOW_ROOTS`, so a crafted `from=/signup` cannot loop the return-to. The helpers reuse `getSafeReturnTo` unchanged.

## Testing Plan

- **Regression (first, failing before the fix):** `lib/loop-journey.test.ts` asserts that signed-out Make your own goes to `/signup?from=%2Ffacts%2F<id>%2Fmeme`. `Login.test.tsx` asserts that `/signup` renders with Create account selected and its fields shown.
- **Explicit sides beat device history:** with a last sign-in stored, `/signup` and Make your own still open on Create account. With none stored, `/login` and the header still open on Sign in. Only the `account*` helpers read device history.
- Shared arrival: with a last sign-in stored and `SHARED_ARRIVAL` true, `account*` gives `/signup`. With it false, `account*` gives `/login`. With no history, `account*` gives `/signup`. `SHARED_ARRIVAL` is true for `/m/x`, for `/o/x`, and for `?displayName=`, and false for `/facts/1`. The marker survives a reload in the same tab, after the parameters were stripped.
- With the real Wouter router, not the mock the current Login tests use: navigating `/signup` → `/login` while mounted lands on Sign in. Typing an email and then switching tabs keeps it. The tab switch keeps `from`.
- The reset-success and `error=` notices still show on `/login`, and Create account is still paused when the site is read-only.
- `Login.test.tsx`: `/login` renders Sign in selected. Both tabs are visible on both sides. Selecting a tab switches the form and replaces the address, keeping `from`. The old "Don't have an account?" text is gone.
- `safe-return-to` tests: the `signup*` and `account*` helpers sanitize as `login*` does. `account*` picks a side by `lastSignInMethod`, and `/signup` is a sign-in-flow root on both client and server.
- `identity` / `setup-redirect` tests where they enumerate roots.
- Browser: `e2e/loopJourney.spec.ts` drops the "Sign up" click and asserts that Create account is selected on landing. `authJourney.spec.ts` and `analyticsOutbound.spec.ts` select the `Create account` tab in place of the old link. The loop spec adds one shared-arrival case on a browser that already holds a last sign-in: reacting on the shared meme opens Create account. Specs and unit tests that name the old gate words are updated.

## Implementation Steps

1. Regression tests (failing).
2. Helpers and registries.
3. Page tabs and route.
4. Caller re-pointing.
5. Browser specs.
6. `@purpose` headers on `Login.tsx`, `loop-journey.ts` and `safe-return-to.ts`. The accounts-auth subsystem doc and the Manual's sign-in chapter, if they describe the link.

## Risks and Mitigations

- **A returning member on a new device lands on Create account** and types a password into the wrong form. The register endpoint refuses an existing email with its current message, and the switch is in view. This is accepted by the direction.
- **A missed registry** strands `/signup` behind the setup redirect or the welcome sheet. The registries are listed above, and the browser test walks the full path.

## Definition of Done

Every row of the caller table points where it says. `/signup` and `/login` open on their sides with the switch visible. The loop browser test passes without clicking a small link. CI is green. David's UAT T3 passes.
