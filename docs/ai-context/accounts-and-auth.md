# Accounts and Authentication

> The operational shape of sign-in, account creation, and the account
> lifecycle. **This is not the security posture** — trust boundaries,
> CSRF, rate limits, and session-security properties live in
> [`security-model.md`](./security-model.md#authentication--sessions); read
> both for auth work. Primary code: `artifacts/api-server/src/routes/auth.ts`
> (OAuth), `artifacts/api-server/src/routes/localAuth.ts` (local
> email/password + verification + reset), `artifacts/api-server/src/lib/auth.ts`
> (session primitives, admin bootstrap), `artifacts/api-server/src/lib/userRole.ts`
> (role derivation), `lib/replit-auth-web/src/use-auth.ts` (client-side
> `useAuth()`).

## Sign-in methods

Three, all converging on the same server-side session:

1. **Google OAuth** (OIDC via `openid-client`) — `GET /login/google`
   (`auth.ts:644`; bare `/api/login` defaults to Google, `auth.ts:637`),
   callback `GET /callback/google` (`auth.ts:766`). PKCE + state persisted
   in `oauthPendingStatesTable` (`lib/db/src/schema/auth.ts:174`) so a
   server restart mid-flow doesn't loop.
2. **Apple OAuth** (OIDC, `response_mode=form_post` since Apple posts back
   in the request body, not the query string) — same `GET /login/apple`
   route, callback `POST /callback/apple` (`auth.ts:776`).
3. **Local email/password** — register `POST /auth/register`
   (`localAuth.ts:96`), login `POST /auth/local-login`
   (`localAuth.ts:255`). Every failed login gets one answer,
   `SIGN_IN_FAILED_MESSAGE`, after the same bcrypt comparison, whether the
   address has no account, only Google or Apple, or a wrong password, so it
   never says which addresses have accounts or how they sign in (Issue #1717,
   part 2). Register still answers `409` "Email is already in use" for a taken
   address (`decisions.md`, 2026-12-17).

Both OAuth providers share `handleOAuthCallback()` (`routes/auth.ts`). Since
Issue #846 (plan [`PLAN_LINKED_SIGN_IN.md`](../plans/PLAN_LINKED_SIGN_IN.md))
it resolves the sign-in by the provider's permanent subject, not by email
(`resolveProviderSignIn`, `artifacts/api-server/src/lib/signInIdentities.ts`):

1. A connected `user_sign_in_identities` row names the account, whatever the email.
2. A disconnected row is never reattached.
3. An unseen identity attaches by the verified-email rule (S7/S20). The attach
   verifies the account's address if it never was, and ends none of its other
   ways in: the sign-up's password, connected identities and sessions stay
   (David, Issue #2104, reversing Issue #1714 here).
4. Anything else creates nothing. It waits on the "Already have an account?"
   step (`/sign-in/connect`, a `pending_sign_in_identities` row bound to the
   browser), where "Create a new account" or "Sign in and connect it" completes
   it in one transaction with the session.

Every journey is bound to the browser that started it (`oauth_pending_states.browser_binding_hash`).
The binding is one cookie per browser, so a second start replaces the first's
and only one of two overlapping journeys can finish. On `/login`, `/signup` and
`/sign-in/connect` the first tap therefore holds every provider button
(`hooks/use-provider-sign-in.tsx`) for 10 seconds; a page still showing then
says the sign-in has not finished and lets the person try again. Back from the
provider says the same at once, whether the browser restores the page or
rebuilds it, but only after a fresh account read finds nobody signed in: a
restored page still holds what it knew before the trip. A callback deletes its journey's row, so one left to expire
never came back: `sweepExpiredJourneys` (`routes/auth.ts`) reports it to the
log and Sentry as `OAuth journeys never finished` (tag `auth:oauth-unfinished`)
with its provider, start time and kind. Cancelled sign-ins are in that report too.
`users.google_linked` / `apple_linked` stay true exactly while the account has a
connected identity of that provider, or is still unconverted for it.

**There is no magic-link/passwordless sign-in.** The password-reset email
link is a *reset* mechanic (§ Password reset), not a login mechanic. The one
emailed link that signs a person in is a sign-up's verification link, and only
the first time, when it verifies the address (§ Email verification).

**Correcting a documentation drift found while writing this spec:**
[`threat-model.md`](../threat-model.md) and
[`architecture-map.md`](./architecture-map.md) both stated "Replit OIDC +
Google/Apple OAuth + local email/password" as the auth stack. No live Replit
OIDC integration exists anywhere in the runtime code (verified: no
`replit.com/oidc`, no issuer/client-ID wiring outside the unrelated
`@workspace/replit-auth-web` package name, which is a generic React
auth-context helper, not an OIDC client — `lib/replit-auth-web/src/use-auth.ts`).
The `users` and `sessions` schema comments (`lib/db/src/schema/auth.ts`) now
say what the tables are and that Replit Auth is retired; the starter
template's "mandatory for Replit Auth" boilerplate went in launch Phase 4,
removal 7, with the admin access screen's "your Replit user ID" setup tip.

There is also a **dev-only admin bootstrap login** (`POST
/auth/dev-admin-login`, `localAuth.ts`), fail-closed and gated by
`isDevAdminLoginEnabled()`, never live in production — already fully
documented as security-model.md's C1 finding; this spec doesn't duplicate it.

## Account creation

`POST /auth/register` (`localAuth.ts:79`) requires `email`, `password`
(8–128 chars, `localAuth.ts:109-117`), `firstName`/`lastName`
(`localAuth.ts:152-167`), and a sanitized `displayName`
(`localAuth.ts:119-124`). **`pronouns` is optional at the API layer**
(`localAuth.ts:142-150`) — `Login.tsx` asks no pronoun question of its own
and sends `body.pronouns` only when a choice is already held
(`Login.tsx:154-157,246`); the server accepts a registration with no
`pronouns` field and stores `null`. Google/Apple signups present no pronoun selection at sign-up; since launch
Phase 5 (0114) the column has **no default**, so such an account's pronouns
are null — "not chosen yet" — until the onboarding screen asks. No account
is assigned pronouns without a screen having been shown (the admin user
editor sends pronouns only when it holds a value).

On success: the row is inserted `isActive: true`
(`localAuth.ts:177-193`); **a session is created and the cookie set
immediately** — the user is logged in before doing anything else
(`localAuth.ts:209,217`); a verification email fires asynchronously,
non-blocking (`localAuth.ts:220-225`).

**There is no separate anonymous/guest account type.** Every `usersTable`
row is a full account. Since launch Phase 5 (increment 3, #795) a signed-in
account moves through one order — **verify, then onboard, then act** — and
the server enforces it:

- **Eligibility** is derived from the row on every request
  (`artifacts/api-server/src/lib/eligibility.ts`, `eligibilityOf`), first
  reason wins: `suspended` while `suspended_at` is set (§ Suspension),
  `underage` while `age_refused_at` is set or an onboarded account's
  `date_of_birth` is under 18 (§ Age, audience and the NSFW opt-in),
  `deletion_pending` while the account has an active deletion request
  (`userLeaving()`, § Account deletion), `unverified` while
  `email_verified_at` is null, `unonboarded` while
  `onboarding_completed_at` is null, `terms_unaccepted` while the account
  holds no `legal_acceptances` row, for both the Terms and the Privacy page,
  at a version that still counts (`legalAcceptedExpr`, `artifacts/api-server/src/lib/legalAcceptance.ts`:
  the current one and, after an editorial version, the substantive one it
  follows and any editorial ones between; § Terms and Privacy acceptance), `uninvited` while
  no seed invite names the account as `joined_user_id` and it holds no admin
  tick (`invitedExpr`, `artifacts/api-server/src/lib/seedParticipation.ts`; launch Phase 18 — last,
  because its fix is not in the account's hands), else `eligible`.
  `authMiddleware` puts it on `req.user.eligibility`, with `is18Plus`
  derived from `date_of_birth` at read time, never stored.
  `identityFieldsOf(row)` is the one derivation, spread by `requestUserOf`
  (`lib/authUser.ts:71`, the `req.user` rebuild `authMiddleware` calls) and by
  the test app (`buildTestApp`), so a test double cannot drift from
  production.
- **The verified-actor gate** (`middlewares/requireEligibleActor.ts`,
  installed after `authMiddleware` in `app.ts`) refuses every unsafe-method
  request, and the inventoried GETs that write (`GET /link/:provider`), from
  a signed-in account that is not eligible: 403 with
  `ACCOUNT_SUSPENDED`, `UNDER_AGE`, `DELETION_PENDING`,
  `EMAIL_VERIFICATION_REQUIRED`, `ONBOARDING_REQUIRED`,
  `TERMS_ACCEPTANCE_REQUIRED` or `INVITE_REQUIRED`. Its exported `GATE_EXCEPTIONS` table (state →
  routes) is the only statement of who may write in each state: the
  recovery routes (register, local login, forgot/reset password, resend
  verification, logout, the Apple callback, the dev-admin login) for an
  unverified or un-onboarded account, the two onboarding routes and a
  deletion request (a verified account that never finished set-up may still
  leave) for an un-onboarded one, "Keep my account" (`POST /users/me/deletion/cancel`)
  (beside the recovery routes) for a pending deletion, only logout for
  a suspended account, logout, a deletion request and the Apple sign-in
  callback for an under-age account (the callback is the deletion request's
  identity proof for an Apple-only account; not cancelling a deletion, not
  resubmitting set-up, no other sign-in or recovery route), and the recovery
  routes, `POST /users/me/legal-acceptance`, a deletion request and the
  two membership-cancelling routes (`POST /stripe/portal`, `POST
  /stripe/subscription/cancel`) for one that has not accepted the current
  Terms: a member need not agree to a new version to stop paying (David,
  Q25: 1, 2026-11-24). The contact form is open in
  every state. **An under-age account's reads are narrowed too**: every GET
  outside `UNDER_AGE_READS` (`GET /auth/user`, `GET /logout`,
  `GET /users/me/deletion`) runs with `req.user` cleared, exactly as a
  signed-out visitor's would — how a suspended account, holding no session,
  already reads.
  `phase5.verifiedActorGate.test.ts` keeps a hand-written copy of that
  table from the plan and diffs it. The gate matches paths and methods the
  way Express does — case-insensitively, and HEAD as GET — because a gate
  that matches more strictly than the router lets the router's looser match
  through. Anonymous requests are untouched, so **an anonymous auth route
  (one that acts on an email, a token or a provider claim) is outside the
  gate and reads its target's state itself, before any write** — as
  forgot-password, reset-password and the OAuth callback do for
  suspension. Photo uploads
  (`POST /storage/upload-avatar`, `/storage/upload-overhype`) also need
  `is18Plus` (`ADULT_REQUIRED`). The test
  that drives every declared unsafe route through the real app is
  `phase5.verifiedActorGate.test.ts`.
  The browser journeys for every sign-in method run in production mode:
  `e2e/authJourney.spec.ts` (local sign-up), `e2e/oauthJourney.spec.ts`
  (Google and Apple connected to an account and opening it) and the locked
  `e2e/acceptance/verifyLinkSignsIn.spec.ts` (a new account with either), the
  last two through
  `artifacts/api-server/src/testing/fakeOAuthIssuer.ts`, a fake sign-in page
  the production-mode launcher serves only when given `E2E_FAKE_OAUTH_PORT`.
- **Onboarding** is one screen for every sign-in method (`pages/Onboard.tsx`,
  `routes/onboarding.ts`): `GET /auth/onboarding` (the draft, the account's
  stored pronouns and name, the mailing lists in registry order, each box's
  starting state — the draft's answer, else the default: ticked when
  Cloudflare's `CF-IPCountry` is `US`, unticked otherwise or when absent — and
  the list wording version; an older single-box draft answers every list), `PUT /users/me/onboarding/draft` (saves the
  half-finished form; a complete date under 18 is refused `UNDER_AGE` and
  nothing is written, and no refusal is recorded: a draft is not an answer),
  and `POST /users/me/onboarding` (a submitted date under 18 is recorded as
  `age_refused_at` on the account — the date itself is not stored, nothing
  is destroyed — and answered `UNDER_AGE`. A mistyped date is corrected
  through support: an admin's "Correct date of birth" on the user page
  (`POST /admin/users/:id/correct-date-of-birth`, `routes/ageCorrection.ts`)
  stores a corrected date of 18 or over and clears `age_refused_at` in one
  write, logged without the date; set-up then keeps that stored date whatever
  the form sends, and shows it instead of asking. The browser's own mark
  (`artifacts/overhype-me/src/lib/age-refusal.ts`, no expiry) is never
  lifted. It holds only accounts that have not given an adult date: no
  account, a fresh sign-up, an unverified or an under-age one. An account that
  is not under age and is 18 or over by a stored date (`isPastAgeMark`) — a
  support-corrected one, or one whose set-up is finished — is never asked the
  date, so the set-up page lets it through (a corrected one finishes set-up and
  reaches the photo step) and the adults-only screen moves it on home; both use
  the one condition, so neither sends an account the other sends back.
  Otherwise, in this order: the date of birth (a stored one wins), a display
  name, pronouns, a handle the member left on the screen (checked, then
  claimed under its lock in the transaction), each list's answer, the current
  Terms and Privacy versions the screen showed, `legalAcceptance: { terms, privacy }`,
  checked server-side, then a fresh Turnstile token, then the writes: date of birth,
  name, pronouns, each list's sign-up record — one `signup` row per list in
  `email_list_choice_history` with `signup_method`
  `default_checked`/`ticked`/`declined`, the wording version and the time,
  written whether or not a choice row already exists (Issue #1535; the
  account's `marketing_consent_*` columns are no longer written), with a
  true/false answer required for every list and an old screen's single-box
  completion refused `ONBOARDING_RELOAD` — and
  `onboarding_completed_at` in one transaction with the acceptance rows, the
  draft cleared; completing twice changes nothing). The date question states
  no age before it is answered, and a young date in a draft says nothing.
  Every account that completes set-up is 18 or over and is then offered the
  optional profile photo, which becomes their picture ([*A member's picture*](#a-members-picture)).
- **The web shell** (`App.tsx`'s `SetupRedirect`, rule in
  `artifacts/overhype-me/src/lib/setup-redirect.ts`) sends a suspended
  account to `/account/suspended`, one scheduled for deletion to
  `/account/deletion` ("Keep my account"), an unverified account to
  `/check-email`, an un-onboarded one to `/onboard`, an under-age one to
  `/account/adults-only`, and one without a current acceptance to
  `/account/terms` (until it chooses "Not now", which lasts the browser
  visit), `/check-email`, `/onboard` and `/account/terms` with `returnTo`
  (built from the raw `window.location.search`, because wouter's
  `useSearch` decodes it); the verification link lands on `/onboard`.
  Convenience only: the gate is the enforcement. Google/Apple sign-ups are
  still sent to `/onboard` on their first login (`POST
  /auth/pending-identity/create` answers `/onboard?returnTo=…&signup=<provider>`),
  which the shell would do anyway (`setupRedirectFor`, state `unonboarded`).
- **The challenge is Cloudflare Turnstile** (launch Phase 5, increment 1,
  replacing hCaptcha): `artifacts/api-server/src/lib/captcha.ts` verifies the token server-side for
  every challenge-gated route. **Nobody signed in meets one** once set-up is
  finished (David, 2026-12-22, [`decisions.md`](./decisions.md)): it is asked
  at onboarding, and of anyone without a finished account when they tokenize a
  fact, use the contact form or send a legal report (`passedPersonCheck`), and
  of a request with no valid session when it shares by email
  (`routes/share.ts`). It runs with a 10-second siteverify timeout that fails closed. With no
  secret configured it fails closed in production and skips with a warning
  elsewhere.
  The live site needs `TURNSTILE_SECRET_KEY` and `VITE_TURNSTILE_SITE_KEY`;
  without them no account can finish onboarding. On AWS a production or staging
  `api` or `web` refuses to start without its own.
- **`captcha_verified` is no longer read or written** (plan S23): the
  submit-review and tokenize-fact bypass reads `onboardingCompleted`
  instead, since every onboarded account passed a challenge at onboarding.
  Increment 7b removed it from the Drizzle model, and migration 0122
  (Increment 7c) dropped the column once that release was the published one
  — the expand, then contract rule. The declaration counts as a use:
  Drizzle names every declared column in a full-row `select()`, an `insert`
  and a `returning()`, so a release that still declares a column breaks the
  moment it is dropped. 0122 also dropped `nsfw_mode_enabled`
  (§ Age, audience and the NSFW opt-in).

### Seed invites consumed at account creation

Launch Phase 13, increment 4 (plan `PLAN_PHASE13_ADMIN_CONSOLE.md`; table
`seed_invites`, migration 0209; code `artifacts/api-server/src/lib/seedInvites.ts`).
An admin's invite email links to `/invite#t=<token>`; the token rides in the
fragment, so it is never in a request line, a Referer or analytics. The page
posts it to `POST /invite/open`, which records the first open since the
latest send and, for a working invite, sets the HTTP-only `oh_invite`
cookie. Nothing reached by that step consumes the invite, so a mail scanner
cannot use it up.

**Every journey that creates an account consumes it, inside the account's
own transaction**: password sign-up (`POST /auth/register`, whose insert now
runs in a transaction for this) and the Google and Apple path
(`POST /auth/pending-identity/create`) call `admitBySeedInvite`, which runs
`consumeSeedInvite`, one
`UPDATE … WHERE token_hash = $1 AND status IN ('sent','opened') AND
expires_at > now()`. A sign-up that fails leaves the invite usable; an
invite is consumed once, ever, by whoever holds the link (Q11: 1); the
Invites screen shows the joined account's address beside the invited one.
Admins create no accounts (Add User is retired). `phase13.invites.test.ts` fails when
a new account-creating route does not call it. **Since launch Phase 18 a
sign-up without a working invite is refused** (`PLAN_PHASE18_SEED.md`,
increment 1): `admitBySeedInvite` throws `InviteRequiredError` inside the
transaction, so no account, session or invite change is kept, and the route
answers 403 `INVITE_REQUIRED` with the invite-only message. A pending Google
or Apple identity is left unclaimed to expire. Both account-creation surfaces — the sign-in
page's Create account side and the Create a new account choice on the Google
or Apple "Already have an account?" step (`/sign-in/connect`) — ask whether
this browser holds a working invite (read-only, records no open, `no-store`)
and show their creation controls (the form, the Google and Apple buttons, the
create choice) only once it answers `held: true` (#1816,
`PLAN_SEED_NO_SIGNUP_WITHOUT_INVITE.md`). The connect step asks
`GET /invite/held`, which says nothing more. Create account asks
`GET /invite/registration`, which for a working invite also returns who it was
sent to, `{ held: true, invitee: { firstName, lastName, email } }` (names null
on an invite sent before invites had names), and `{ held: false }` for anything
else (#1600, `PLAN_INVITE_NAMES_PREFILL.md`). Both read the token's state
through the one evaluator `openSeedInvite` uses. Until then `InviteRequired`
(`components/account/InviteGate.tsx`) stands in: a checking line, a retry
after a failed check, or the invite-only panel. The connect step's Sign in and
connect it never waits on the check. The page is presentation only; the
server decides.

**Every invite is named (#1600).** An admin gives each invitee's first name,
last name and email; the names are validated by the shared personal-name rule
and stored on the `seed_invites` row (migration 0243), the invite email opens
"Hi {first name},", and a resend of a row sent before names asks for them
(409 `NAMES_REQUIRED`). Create account fills First Name, Last Name and Email
from the registration read, ahead of the browser's saved personalization name;
Display Name is "First Last", cut at the name limit, until the person edits it;
every field stays editable, and the account holds what was submitted, never the
invite's values (a Google or Apple sign-up keeps the provider's). The values
stay in memory: never browser storage, never the personalization identity. The
names follow the address's retention (cleared with it, and any name left beside
an address already cleared is cleared on the next run). Send, resend and the
email delivery record replace a raw database error, whose message quotes the
statement and its values, with `SafeDbError` (`artifacts/api-server/src/lib/safeDbError.ts`: context,
error class and SQLSTATE only) before anything logs it, and the no-transport
log leaves out a seed-invite email's body; `invites.noSecretsInLogs.test.ts`
fails if a name, the address or the link reaches a log line or a stored error.

**Participation follows the joined account.** An account that holds no
joined invite and no admin tick is `uninvited` (§ Eligibility above): it reads
as itself and keeps the `terms_unaccepted` set of writes (recovery, support,
unsubscribe, support access, legal acceptance, deletion, the Stripe portal
and cancel), and is refused every contribution with `INVITE_REQUIRED`; the web
app answers that refusal, for a signed-in account, with a toast saying the
site is invite-only for now and linking to support
(`artifacts/overhype-me/src/components/account/InviteOnlyNotice.tsx`, fed by `artifacts/overhype-me/src/lib/inviteOnly.ts` in the
global fetch wrapper), which leaves the page as it was and traps nothing. The gate is code, not a
setting: Phase 20 (Full US) removes it in a pull request.

The invite email's "Don't send me these" link carries the invite's own
`block_token`, not the shared per-address token a friend's share invite
uses: `resolveInviteToken` accepts it only while the invite keeps its
address, so the link ends when the retention job clears it and no second
copy of the address outlives the invite. A block already made stays in
`email_suppressions`.

## Email verification

`GET /auth/verify-email?token=...`, `GET /auth/email-status` and `POST
/auth/resend-verification` (rate-limited), all in `localAuth.ts`, and an
admin override `POST /admin/users/:id/verify-email`
(`routes/admin.ts:1262-1263`).

A link is sent at registration and on resend — and by the "Check your email"
screen on arrival, which calls resend with `{ ifNoneOut: true }`: that sends
only when the account has no live, unused link for its address, counts only
an actual send against resend's limit, and is awaited, so the screen says
"We've sent a link" only once one is out. Without it, an unverified account that
never registered locally (Google-made, or from before Phase 5) reached the
screen with nothing sent (#868). It is the same route, so the verified-actor
gate's exception table is unchanged.

**The page a sign-up came from** (Issue #1203, Q6; 0166). `POST /auth/register`
takes an optional `returnTo` (the login page's safe `from`). `getSafeSignupReturnTo`
(`artifacts/api-server/src/lib/safeReturnTo.ts`) keeps it only if it is a safe same-site path that is not
`/` or a sign-in-flow page (`SIGN_IN_FLOW_ROOTS`, mirrored from the client), and
it is stored on `users.signup_return_to` (nullable `text`, so no length the
validators accept can fail registration). A registration verification — never
an email change — reads it and returns it as `returnTo`; finishing set-up
(`POST /users/me/onboarding`) clears it, so a link opened again part-way
through still finds it (Issue #2104). An account made from a Google or Apple
sign-in whose address the provider did not vouch for stores its page too. `VerifyEmail.tsx` re-checks it (`onboardAfterVerify`) and sends the
account to `/onboard?returnTo=<page>&verified=1`, or with no page to the home
page (David, 2026-12-22: *"once their account is fully set up, they should land
on the home page, not their profile page"*). A confirmed change of address goes
back to the profile instead (`ONBOARD_AFTER_EMAIL_CHANGE`). Because the page lives on the account, not the link, any registration
link — first, resent, after an expired one, or the "Check your email" screen's
`ifNoneOut` send — returns there, in any browser. Roll back by restoring the code and keeping the column.

**The link signs its holder in** (Issue #2104; David, 2026-12-22, reversing
Issue #1714's Q1: 1 and Q2: 2). Owning the inbox is owning the account, so a
sign-up link verifies the address and signs in on any browser or device, with
no password. The sign-up's password, connected identities and sessions stay.
A password reset ends all three only while the address was never verified
(`endUnprovenWaysIn`, Issue #1714). Once it is verified, a reset replaces the
password and ends every session, and connected Google and Apple sign-ins stay
until they are disconnected in Profile; a reset cannot reach an account whose
address has since been changed.
`redeemSignupLink` (`artifacts/api-server/src/lib/signupLink.ts`) does it in one
transaction under the account's row lock:

- It reads the link and the account again under the lock. A used, expired or
  missing link, or a suspended account, verifies nothing and signs nobody in.
- The address, the end of every other sign-up link of the account
  (`endSignupLinks`) and the session commit together. The cookie is set after
  the commit, and `VerifyEmail.tsx` drops a stored Bearer token, which would
  outrank it.
- Only our own page may redeem a link: a request whose `Sec-Fetch-Site` is not
  `same-origin` is refused, so another site cannot load a link unseen and
  switch its visitor into somebody else's account.
- An address already verified, by any route, answers `already_verified` and
  makes no session. `signedInHere` says whether this browser is signed in to
  that account, and only then is `returnTo` told.

A link does not record its address, so it must never outlive it.
`sendVerificationEmail` makes a sign-up link only under the same lock and only
for the account's own unverified address (else it answers `changed` or
`verified`), and an admin's change of address or a confirmed email change ends
the outstanding ones. **Any new code that changes an account's address calls
`endSignupLinks` and `endWaitingEmailChange`.** The email's body is never logged
(`wouldHaveSentLogFields`). An email-change link is unchanged.

**"Check your email" watches the server** (`use-verified-elsewhere.ts`): it asks
`/auth/email-status` every three seconds while visible and at once when shown
again. Only an answer about the account and address the window opened with counts.
Verified, it says "You're verified" and offers "Continue here"; it never moves
on by itself, whatever the signed-in user's refresh says. A session that ended,
or another account, says "Signed out here".

**Asking for an email change proves it is the owner** (Issue #1717, part 1;
David, Q9: 1, 2026-12-08). `PATCH /users/me` with `email` is limited per
account (`users.email-change`, 5 an hour, every attempt counted, wrong
passwords included, before any proof is checked), then needs one of two
proofs: the account's password typed in the same body (`401 REAUTH_FAILED`
when wrong), or a sign-in on this session in the last 10 minutes by any
method, Google and Apple included (or a password confirmed on it in that
time). Without either it answers `401 REAUTH_REQUIRED` with `hasPassword` and
the account's `providers`. A password account takes the recent sign-in too
(David, UAT T1 of PR #1741, 2026-12-09: a member who signs in with Google or
Apple "may or may not have a password"), reversing the first version's
password-only rule for such accounts. An accepted request sends the link to
the new address and `email_change_requested` to the address the account has
now (`buildEmailChangeRequestedEmail`), so an owner whose signed-in browser
someone else holds hears of it before the link is opened. **The member never
has to know when they last signed in** (David, UAT of PR #1748, 2026-12-09):
`GET /users/me/email-change` answers `confirmedUntil` (this session's sign-in
or password confirmation plus 10 minutes, or null), `hasPassword` and
`providers`. The Profile email card reads it on Send link: still confirmed
(with 30 seconds to spare) sends at once; otherwise **a *Sign in again*
dialog opens over the page** (David, 2026-12-09: "pop open a sign-in again
dialog for re-authentication … make it simple for the user"), offering the
account's own methods: Continue with Google / Apple for its connected
providers and, on a password account, its password; signing in sends the
link. Google and Apple open in a popup window (`/api/login/<provider>?popup=1`),
so the member never leaves the profile page; only a browser that blocks the
popup takes the full-page route. Either way the typed address is kept, with
the account that typed it, in this tab's `sessionStorage`, the sign-in
returns to the page with `?emailChange=confirm`, and the card sends the
change on its own, **only when the account on the page is that account**
(PR #1758 round 1: the sign-in signs in whichever account the chosen identity
reaches). A different account, or a record naming no account, sends nothing
and is told so. An account with no way to sign in again (no password, no
provider — a seeded or admin-made account) gets one plain line, *Add a
password or connect Google or Apple below to change your email*, and no
dialog (David, Q10: 1, 2026-12-09). No code is emailed to confirm a change:
the emailed-code step of PR #1768 was reverted on David's word ("No emailing
codes, no hurdles"). A server `REAUTH_REQUIRED` always reopens the dialog, so
the server stays the judge.

**A pending change can be cancelled** (Issue #2083; David, 2026-12-22:
"I need a way to cancel an email address change if I've changed my mind").
*Cancel change* sits beside Resend in the pending notice and calls
`POST /users/me/email-change/cancel`: no password, sign-in or second press,
since it only keeps the address the account has. It clears `pendingEmail` and
**deletes every unused email-change link the account has**, whichever address
each went to, resent ones included.
Deleted, not marked used: a used link answers "already verified", a missing
one answers invalid or expired. Sign-up links (no `pendingEmail`) are
untouched, no mail is sent, and the hourly request allowance is neither used
nor given back. The body names the account whose notice was pressed; when
someone else is signed in by then it answers `409 ACCOUNT_CHANGED` and
changes nothing. It is allowed in read-only mode, where the emailed link
works too. **The ordering rule** (`artifacts/api-server/src/lib/emailChange.ts`): requesting,
resending, confirming and cancelling each take the account's row lock first
and the links after, and confirming re-reads its link under that lock and
uses it up in the same transaction, so whichever comes first wins whole. A
new path that makes or consumes a change link takes the same lock.

**A password reset, a password change in Profile and an admin's change of
address end a waiting change** (Issues #2088 and #2121; David, 2026-12-22), each in its own transaction and under the
same lock, through `endWaitingEmailChange`: the change may have been asked for
with the password being replaced, and its link signs its holder in. An admin
edit that leaves the address as it was ends nothing. A request let in before a
reset and saved after it is refused: `startEmailChange` reads the asking
session again under the lock, and the reset has ended it. Someone who really
was changing their address asks again. Setting a first password counts as a
change. The password change re-reads the hash it compared under the lock, so one
let in before a reset cannot replace the reset's password.

**A new request ends the earlier ones** (Issue #2089; David, 2026-12-22).
`startEmailChange` deletes the account's unused change links in the
transaction that saves the new one, so only the newest request's link can
change the address, the same address asked for again included. A resend is
not a request: it adds a link and ends none. A request that is refused, or
whose save fails, ends nothing; once saved, the earlier links stay dead even
if its email never arrives, and Resend sends another.

Part 2 of Issue #1717 (the
register and sign-in answers that tell whether an address has an account)
is still open on it.

**A sign-in in flight across that clean-up gets no session** (PR #1722 round 1). `createSignInSession` takes an optional re-check run under its share lock on the account row: password sign-in re-checks the stored hash is still the one compared; a Google/Apple sign-in re-checks its identity is still connected. A stale one is a failed sign-in (`StaleSignInCredentialError`). Registration's first session commits in the same transaction as its account (round 4), so a reset can never see an account whose session is still to come.

Token: raw 32-byte random value, only its SHA-256 hash stored
(`emailVerificationTokensTable`, `lib/db/src/schema/auth.ts:145`), a fixed
expiry, single-use via `usedAt`.

**`emailVerifiedAt` gates every write** since launch Phase 5's Increment 3:
`authMiddleware` derives `req.user.eligibility` from it, and the
verified-actor gate refuses an unverified account's writes outside the
recovery routes (see *Account creation*, above).

**A provider's verified claim sets it** (launch Phase 5, increment 2).
`providerEmailVerified` (`artifacts/api-server/src/lib/signInIdentities.ts`) reads the ID token's
`email_verified` — Google sends a boolean, Apple the string `"true"`; anything
else is unverified. A verified claim sets `email_verified_at` on a new account
(made only by `POST /auth/pending-identity/create`, `routes/auth.ts:895`; the
callback no longer creates accounts) and, in `resolveProviderSignIn`
(`signInIdentities.ts:274`), on an existing one that was never verified,
without moving an earlier time. **An unverified claim that matches an existing
account is refused** (`resolveProviderSignIn` returns `{ kind:
"unverified_email" }`, `signInIdentities.ts:248`; the callback redirects
`/login?error=unverified_provider_email`, `routes/auth.ts:459-461`, no session
minted), because matching by email alone would hand that account to whoever
controls the unverified claim; on a new account it is created unverified.
`resolveProviderSignIn` also writes `lastSignInAt` for a connected identity
(`:238`) before the session step.

**Backing out of a purchase's sign-in** leads to Pricing, not to the checkout
that would only ask for a sign-in again: the sign-in page's Go back, *Not now*
on connecting Google or Apple, and a provider error the person can retry. The
tab remembers which checkout a Google or Apple sign-in is for, and any other
sign-in clears it.

## Password reset

`POST /auth/forgot-password` (`localAuth.ts:379`) →
`POST /auth/reset-password` (`localAuth.ts:421`).

- Always returns the same generic confirmation regardless of whether the
  email matches an account (`GENERIC_RESET_MESSAGE`, `localAuth.ts:377`) —
  no account-existence disclosure. A suspended account is sent nothing,
  behind the same reply, and reset refuses a suspended owner's link before
  claiming it (§ Suspension).
- Rate-limited by IP (`localAuth.ts:44-45,383-386`).
- **An account with no password yet (made by Google or Apple sign-in) gets
  the link too**, and following it sets its first password (#800): the
  sign-in refusal for an unconfirmed provider email points here, and before
  the fix this route skipped such accounts, so the person was locked out. A
  signed-in account can also add a first password with
  `POST /auth/set-password` (below).
- Token: 32 random bytes, SHA-256 hash stored, fixed expiry
  (`RESET_TTL_MS`, `artifacts/api-server/src/lib/accountEmails.ts`), row in `passwordResetTokensTable`
  (`lib/db/src/schema/auth.ts:159`). The exact duration is already
  user-facing product copy on `ForgotPassword.tsx`, not just an internal
  config value.
- **A reset that interrupts a purchase** carries `continue`, a random reference
  the buyer's own browser keeps that checkout under
  (`src/lib/purchaseMemory.ts` in the web app; PLAN_UPGRADE_RETURN.md). The
  server accepts only the reference's shape and puts it on the emailed link
  (`passwordResetLink`), so the page being bought from and the reset token
  never sit in one address. In any other browser the reference finds nothing.
- On successful reset: **atomically single-use** (launch Phase 5,
  increment 2). A cheap read refuses an unknown, used or expired token
  before any bcrypt work; then one transaction claims the token with a
  conditional `UPDATE … WHERE used_at IS NULL AND expires_at > now()
  RETURNING`, writes the new hash and **deletes every session of the
  user**, so of two concurrent requests exactly one changes the password
  and the other is told the link was used, and a failure after the claim
  rolls the claim back. The deletion is `revokeUserSessions` in
  `artifacts/api-server/src/lib/auth.ts`, covering the indexed `sessions.userId` column and the
  legacy `sess->'user'->>'id'` JSON path (also security-model.md's C8).

**`POST /auth/set-password`** (`localAuth.ts:874`) is a distinct,
authenticated in-session path: requires the *current* password only if one
already exists (`localAuth.ts:912-919`), so an OAuth-only user can set a
first local password with no current-password check — this is how a
Google/Apple user adds a local-login fallback. It **ends every other session
of the user** in the same transaction as the write and keeps the caller's
own (launch Phase 5, increment 2) — "the caller's own" being
`req.authSessionId`, the session the middleware actually authenticated, not
`getSessionId(req)`, which names a stale Bearer token even when the cookie
beside it is what signed the request in. There is no operator route that
sets a member's password: `POST /admin/users/set-password` was retired
(PLAN_ADMIN_USERS_SUPPORT.md, Q4: 1); a member who cannot sign in resets it.

## Account lifecycle: suspension and deletion

Two states for an account that stops being an ordinary one, kept apart since
launch Phase 5 (#795): **suspension** blocks the person and touches nothing
else; **deletion** is its own state machine, which ends with the account
gone. *"One state machine for leaving, one flag for being removed"* (the
Phase 5 plan's settled decisions).

**The admin soft delete and the set-inactive edit are retired** (Increment
7a, PR #837). `DELETE /admin/users/:id` without `?hard=true` answers 400
(*"Soft delete is retired: suspend the account, or delete it with
?hard=true."*), `PATCH /admin/users/:id` ignores `isActive`, and the
reinstatement path that flipped an account back to active went with them.
Nothing writes `users.is_active = false` any more. The column is still
read, though: `authMiddleware` and local sign-in resolve only
`is_active = true` rows, and `isReachableAdminSql` counts only those. The
legacy deactivated rows were moved to suspension by 0120 (there were none on
dev).

### Suspension

`POST /admin/users/:id/suspend` (body `{ reason, memberNote? }`: the
reason is required, under 500 characters and seen only by admins; the note
is optional, under 1,000 characters, and goes to the member) and
`POST /admin/users/:id/unsuspend`
(`routes/accountSuspension.ts`; engine `artifacts/api-server/src/lib/accountSuspension.ts`).

**Each real transition emails the member once** (Issue #1110, Q7): kind
`account_suspended` (what suspension means, that content and membership are
untouched and charges continue unless cancelled, support without signing in,
and the note to the member when written) or `account_reinstated`. The engine
returns the recipient only on a real transition, read under the row lock (or
in the unsuspend `UPDATE … RETURNING`), so a repeated or concurrent request
queues nothing more. The route queues the notice **after** the change
commits, opting in to the outbox insert as the support route does, and
reports `notice`: `queued` (a job exists, not that it was delivered),
`not_queued` with `why` (`no_address`, `email_unavailable`, `failed`), or
`not_owed`. When nothing was queued there is no job to retry, and repeating
the action does not resend. The reason is never an input to either template.
These two notices are the only mail suspension sends.

**Ordinary mail is held back while an account is suspended** (Issue #1212;
plan `docs/plans/PLAN_SUSPENDED_MAIL.md`; David's Q21–Q24, all 1). The rule is
decided at delivery, in `runEmailJob` (`artifacts/api-server/src/lib/email.ts`),
from the recipient's account state at that moment, never at enqueue and never by
who caused the send. The recipient is the address the worker will send to (the
frozen `delivery.message.to`, else the payload's `to`), matched to an account's
`email` case-insensitively. When that account is suspended and the job's kind is
not in `SUSPENSION_PERMITTED_KINDS`, the job finishes `done` with result
`{ skipped: true, reason: "recipient_suspended" }`: no provider call, no retry,
no abandoned-email alert. New jobs, jobs queued before the suspension, retries,
recovery after an interruption and an admin's Retry all pass the same check.
- **Still sent:** the two suspension notices, `support_ack`, billing
  (`billing_payment_action`, `billing_renewal_reminder`, `billing_card_updated`,
  `access_revoked`; Q21) and account lifecycle
  (`account_deletion_scheduled`, `account_deletion_cancelled`; Q22), the
  report notices (`report_owner_notice`, `report_outcome`) and the
  support-viewing asks (`support_access_request`, `support_access_approved`).
  Every
  other kind, and a job with no kind, is held back.
- **Held-back mail is dropped for good** (Q23): nothing replays it on
  reinstatement.
- **The cutoff** (Q24): the check runs first, before the delivery-failure
  branches, so a held-back job is skipped rather than failed, keeping its
  delivery history; it runs again inside the transaction that records the
  authorisation to send, reading the account `FOR SHARE` against
  `suspendAccount`'s `FOR UPDATE`. A suspension that commits first skips the
  send; an authorisation that commits first may still send that one attempt,
  and every later attempt decides afresh.
- **A job with no kind** (queued by an earlier release, including the
  outgoing one while two releases overlap) is judged at delivery by
  `effectiveEmailKind`: one of the five fixed billing and access subjects
  (four exact, one prefix) gives its kind, and anything else stays ordinary.
  A job with a kind is judged on that kind alone. This replaced the plan's
  one-off labelling step (item 5), which could lose a billing notice the
  worker reached before it ran, and which could only have run against the
  development database (PR #1229 round 1).
- **The Email Queue** shows such a job as *"Skipped — recipient suspended"*,
  never "Delivered"; its filter for finished rows is "Finished" and its clear
  control "Clear finished". Queue Health knows `recipient_suspended` as a skip
  reason.
Suspension has its own columns — `suspended_at`, `suspended_reason`,
`suspended_by` (0120) — and never writes `is_active`. It runs under the
admin population lock, then the user row `FOR UPDATE`. An admin can never
suspend their own account or the last administrator who can reach the
console: a suspended admin drops out of `isReachableAdminSql`. Every
session of the person ends in the same transaction. **It blocks the person,
never the catalogue**: their content stays live, and billing is not
cancelled.

The block has two layers:

- **Every sign-in door refuses a suspended account**: local sign-in (403
  `ACCOUNT_SUSPENDED`), Google and Apple sign-in (decided before anything is attached or
  created: `resolveProviderSignIn` changes nothing for a suspended account and the
  session step refuses; redirect `/login?error=account_suspended`), and provider
  linking. Every door creates its session through `createSignInSession`
  (`artifacts/api-server/src/lib/auth.ts`). That function reads `suspended_at` `FOR SHARE` and
  inserts the session in one transaction, so it serializes with
  `suspendAccount`'s `FOR UPDATE` and revoke-all. A sign-in and a suspension
  that overlap therefore leave no session. It uses `FOR SHARE` rather than
  `FOR KEY SHARE` because a plain `UPDATE` of the row conflicts only with
  `FOR SHARE`. **Never copy that helper into a transaction that writes the
  same users row**: that is a lock upgrade, and two concurrent resets of one
  link would deadlock. A write lock taken before the token claim is the
  shape there.
- **The gate refuses every write by a session it still holds**, logout
  aside. A held session may read: that is the approved design, and it
  leads the person to `/account/suspended`, which says only *"This account
  is suspended."* — never why.

**Recovery is closed while suspended.** Forgot-password silently issues
nothing and gives the same reply as for any address, so it tells nobody
which accounts are suspended. Reset-password refuses a suspended owner's
link before claiming it, so the link still works after an unsuspend.
**Recorded gap:** a stored-field write that lands in the instant a
suspension commits — a reset's new password, a confirmed email change, a provider
link. Its end state is the one a moment-earlier action would have left,
with no session and no capability (PR #835, round 3). Ruled out, so not
re-proposed: a request-time suspension check in `authMiddleware` or
`requireAdmin` (it would orphan the suspended screen and the held-session
design), and a lock-free re-check before creating a session (it only
narrows the race).

A member who asked to delete their account and is then suspended cannot
keep it: keeping it is a write the suspended state does not allow (by the
plan; from PR #835's build report).

### Account deletion

**One engine owns every account deletion**: `artifacts/api-server/src/lib/accountDeletion.ts`, with
one row per request in `account_deletion_requests` (0117). Its stages are
`accepted → subscription_cancelled → notified → (held) → purging → done`.
Each advances by compare-and-set, fenced to the request's generation
(`requested_at`), so a crash or a concurrent run resumes or no-ops rather
than repeating a destructive step. "Keep my account" and entering `purging`
are a compare-and-set on the same stage, so exactly one wins. The routes
only authenticate, rate-limit and answer. Who asked is recorded in
`requested_by`: `self`, `admin`, or `unonboarded`.

- **Accepting a request** writes the row and revokes every session in one
  transaction, under the admin population lock: removing access can never
  remove the last administrator. From that commit the person's own media —
  Overhypes, uploads and generated images — is no longer live
  (`liveContent`/`ownerLeaving` in `artifacts/api-server/src/lib/contentVisibility.ts`,
  the only spellings of "this account is being deleted"); their facts and
  approved comments stay readable until the purge decides them, and a copy
  already in a browser or at the edge can be seen for up to a day (the
  residue David accepted, plan answer 5(b)). After the commit the engine
  kicks the non-destructive stages without awaiting them. **Cancelling every
  cancellable subscription starts at once** — a cancel Stripe does not
  confirm is recorded and retried, so acceptance does not prove billing has
  stopped (`active`, `trialing`, `past_due`, `unpaid`, `paused`,
  `incomplete`), and the remaining entitlements survive a cancel. The
  person is emailed. A billing dispute holds the purge (`held`). The hourly
  worker (`runAccountDeletionWorker`) is recovery for anything that kick
  did not finish, and — an admin's purge-now aside — the only path to the
  destructive stage.
- **Billing is fenced against crashes and races.** A refresh that did not
  apply throws, so the stage stays and the worker retries. A kept account is
  settled refresh-only. `billing_version` fences settlement against a cancel
  that returned during its observations, and `billing_cancel_started_at`
  stops settlement from trusting an observation within 10 minutes of a
  cancel whose return was never recorded. No lock is held across a Stripe
  call (`membershipLease.ts` forbids it).
- **The purge** runs at `purge_after` under the owner content lock
  (`lockOwnerContent`, shared with the content purger) and restates its
  premises — the deadline has passed, no open dispute — in the claim
  itself. Lock order: population lock → owner content lock → user row. Any
  other order deadlocks, because the purge holds the owner lock while it
  deletes the user row. It deletes the person's files through preserve (the
  7-day backup, `decisions.md` 2026-10-29), their Overhypes and baked files,
  uploads (the profile photo included) and generations. A fact gallery's
  background is never destroyed with the account it was filed under
  (`aiImageIsOwnersOwn`). The user row goes last, and its cascades take
  sessions, tokens, entitlements and preferences. `ncmec_reports` and
  `quarantined_overhypes` keep their rows with the person set null. **Who
  asked is read under the owner lock, inside the final transaction**,
  never from the worker's earlier read, because an admin's takeover can
  land mid-purge.
- **What the purge keeps is split by who asked, not by data type** (David,
  2026-11-02; `decisions.md`). When the member left (`self`), or an
  unfinished sign-up was cleaned up (`unonboarded`), their votes and hearts
  stay in the totals without their name (`reactions.user_id` null). Their
  comments, submissions awaiting review and links stay too, credited to a
  former member. **An admin's removal (`admin`) deletes those instead**: the
  abuse case. The purge then recounts every surviving aggregate fed by the
  rows it removed — reactions through `refreshTargetCounts`, and
  `facts.comment_count` from the approved, unflagged comments. **Facts
  persist forever, whoever asked**, credited to a former member. Every
  kept contribution carries a former-member marker, never a bare null,
  because a null author also means "system import": `facts.submitter_deleted_at`,
  `comments.author_deleted_at`, and the pending review's
  `submitter_deleted_at` (0119), which `ensureStagingFact` carries onto the
  fact a later approval creates. A kept comment shows "Former member".

The callers:

- **Self-service** — `POST /users/me/deletion` (`routes/accountDeletion.ts`;
  the "Delete my account…" section on Profile) schedules the purge **14
  days out** (`DELETION_COOLING_OFF_DAYS`). It re-authenticates first,
  because *"it should be HARD to do without really meaning to"* (David): the
  password for an account that has one, or for a Google- or Apple-only
  account a provider sign-in from the last ten minutes
  (`FRESH_SIGN_IN_MS`). Deleting and keeping are rate-limited to 5 an hour
  per account. The request signs the account out everywhere and forgets it
  in this browser (`useForgetThisBrowser()`, the same hook Sign out uses).
  Signing back in lands on `/account/deletion`, where **"Keep my account"**
  (`POST /users/me/deletion/cancel`, the one write a pending deletion
  allows) cancels it until the purge has started (409
  `DELETION_IN_PROGRESS` after that). Keeping makes the content live
  again; what had been deleted by hand stays deleted, and sessions are not
  restored. `GET /users/me/deletion` reads the pending request.
- **An admin's removal** — the member sheet's "Delete member" (Content tab), confirmed by the
  dialog's "Confirm Hard Delete" / "Delete Forever" (`DELETE /admin/users/:id?hard=true`) purges at once
  (`adminPurgeNow(id, { takeOver: true })`). It takes over a member's own
  pending request, so the admin rule applies to their contributions. A
  failed stage is recorded and answered with a 500 naming the stage, and
  the worker resumes it.
- **The deletion panel** on `/admin/users` (`GET /admin/account-deletions`,
  at most 200 rows) lists every request in progress — errored rows first,
  then the soonest purge — and every kept account whose billing clean-up is
  unfinished. Its **"Purge now"** (`POST /admin/users/:id/deletion/purge-now`)
  brings a request's date forward and keeps who asked; on a stuck purge it
  is also the retry. Its keep (`POST /admin/users/:id/deletion/cancel`)
  keeps the account on its owner's behalf and emails them.
- **Unfinished sign-ups** — a self-registration
  (`users.registered_under_onboarding`, set only by the two sign-up paths,
  0118, with **no column default**, so a publish that added the column
  before our migration ran marks nobody) still not onboarded 30 days after
  it was created is scheduled by the worker, at most 100 a run, with its
  own email. An account that has ever had a request is never scheduled
  again: it kept itself once. Admin-made accounts are never selected.

### Content a member deletes from My content

Separate from account deletion: deleting an upload, a generated image, a
derivative or an Overhype from the Library moves it to **Recently deleted** for
30 days, restorable in one click, after which an hourly purge removes it
(`decisions.md`, 2026-10-30; Increment 4b). `liveContent(table)` in
`artifacts/api-server/src/lib/contentVisibility.ts` is the only statement of "live", and
`byteAccess(row, viewerId)` decides the byte paths: a live item is served,
a not-live one goes only to its owner and is never cached (so Recently
deleted can show thumbnails), and anything else is 404. A class-guard test
fails if any file outside `contentVisibility.ts` spells `deleted_at IS
NULL`. The current profile photo cannot be deleted (it is the member's picture: [*A member's picture*](#a-members-picture)). A deleted Overhype's page
keeps its "removed" 410, which says only "This Overhype has been removed.":
the same page answers a creator's delete, an account deletion and an admin
takedown, so it never names who removed it.

**Delete now** (image-surface audit R7, #875): from Recently deleted the
owner can end an item's window at once (`POST
/users/me/recently-deleted/purge`, `purgeNow` in `artifacts/api-server/src/lib/myContent.ts`); it
leaves the list, can no longer be restored, and the next hourly purge
removes it. **Admin takedown** (R9): `POST /admin/content/takedown` with a
recorded reason (`artifacts/api-server/src/lib/contentTakedown.ts`) does the same to any member's
Overhype or photo, live or still restorable, clears a taken-down profile photo
from the account, never touches quarantined content (it is evidence), and
writes a `content_takedown` admin action. Its control is on Image Trace and, for a profile photo, the member sheet's Account tab.

### A member's picture

A member's picture is the photo they uploaded and chose as their profile
photo, for every member, free or Legendary, or none, when the browser shows
their initial (plan `docs/plans/PLAN_PHOTO_IS_YOUR_PICTURE.md`; David, Q1
2026-11-21 and Q11 2026-11-23, Issue #849). The generated-avatar system (DiceBear
icons, the style picker, the Avatar/Photo switch, the `custom_avatar` feature)
was removed by migration 0163; recovery is the `pre-cut/avatar-system` tag plus
a forward migration ([`docs/retired/README.md`](../retired/README.md)).

- **One reader.** `profilePictureUrl` in
  `artifacts/api-server/src/lib/profilePicture.ts` passes only a first-party
  `/api/storage/objects/` path; `GET /users/me`, the admin users list and the
  three fact and comment projections all use it.
- **One setter.** `POST /users/me/profile-image` (through `makeProfilePhoto` in
  `artifacts/api-server/src/lib/profilePhoto.ts`) makes the upload public, then in one
  transaction moves the `is_profile` marker and points the account at it, so
  the shown photo, the Profile-marked photo and the deletion-protected photo are
  one. `PATCH /users/me` refuses a picture.
- **The AI Image photo check gates the setter** (plan
  `docs/plans/PLAN_PROFILE_PHOTO_CHECK.md`, Issue #1826). Before
  `makeProfilePhoto`, the endpoint reads the photo's stored subject check
  (`artifacts/api-server/src/lib/profilePhotoCheck.ts`), waiting up to 30 s while it is pending: a
  person or pet is set, an unusable verdict is refused (422 `photo_unusable`,
  its own wording, saying the photo stays in the Library when `justUploaded`),
  and no verdict in time — pending, failed, never checked — is accepted
  (David's Q2: 1). It only reads, so it never causes a paid call: every
  upload awaits its check's admission before it answers, so the check is
  already pending when the photo is chosen. The photo already the profile photo
  is a no-op, and Google's copy calls `makeProfilePhoto` directly, outside the
  gate (Q4: 1). The API test runner sets `PROFILE_PHOTO_CHECK_WAIT_MS=0`
  because no job worker runs there.
- **Google's picture is offered, then copied in on Confirm.** A Google
  sign-in keeps the picture's address in its server-side session only
  (`SessionData.providerPicture`, `artifacts/api-server/src/lib/auth.ts:43`);
  nothing is fetched then. The web app asks `GET /users/me/provider-picture-offer`
  and, when it answers `offer: true`, asks once "Use your Google picture as your
  photo?" with the photo confirmation (launch Phase 14, increment 5; David's
  Q28 → 1). Only `POST /users/me/provider-picture-offer` with `accept: true` and
  the current confirmation version fetches it
  (`artifacts/api-server/src/lib/providerPicture.ts`): Google's image host over
  https only, no redirects, a timeout and a 5 MB cap, then the full upload
  pipeline, which records the confirmation before the moderation scans. Either
  answer ends the offer for that sign-in — except an accept answered `paused`
  (paid AI work paused, #1928), which puts the offer back (`routes/users.ts`,
  `returnProviderPicture`; `OFFER_WAITS` in `artifacts/api-server/src/lib/providerPicture.ts`) — and "Cancel" changes nothing on the
  account, so a later Google sign-in may offer again. The provider URL is never
  stored on the account or served. The offer is made only to a member it could
  apply to: an adult with no photo who never removed one or had one taken
  down. An account the verified-actor gate would refuse (suspended, under age,
  awaiting deletion, unverified, not onboarded or behind on the Terms) is not
  offered it yet, and the offer waits in the session until the account is set
  up, so a brand-new Google member is asked after onboarding. An offer that can
  no longer apply is dropped. The copy sets the picture only if the member
  still has none when it saves: every selection takes the owner's content lock
  and the account row first (`artifacts/api-server/src/lib/profilePhoto.ts`),
  so a photo chosen meanwhile wins, and the copied upload is discarded for the
  purger. Apple sends no picture. A failure leaves the member photo-less and
  says so.
- **Removing a picture, and a takedown, end the copy for good** (plan
  `docs/plans/PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md`; David, Q16, Q17 and Q18
  2026-11-24). "Remove my picture" on Profile (`DELETE
  /users/me/profile-image`, `removeProfilePhoto`) clears the picture and the
  Profile marker and keeps every photo in the library; the former picture loses
  only its deletion protection. An admin takedown of the profile photo
  (`takeDownContent`) clears the picture the same way. Both set
  `users.no_auto_picture` (0164; backfilled from earlier takedowns' audit
  rows), which only the Google copy reads: it is skipped from then on, and a
  copy already in flight loses under the lock. Nothing clears the flag; a photo
  the member chooses afterwards works as normal. Removing changes nothing about
  Overhype making: the builder still offers the member's saved photos.
- **Every picture write takes one lock order**: the owner's content lock, then
  the account row, then the upload rows — `makeProfilePhoto`,
  `removeProfilePhoto` and a photo takedown alike. `makeProfilePhoto` re-checks
  under the lock that the upload is still live and the member's, so a
  selection that checked before a takedown cannot put the photo back.

## Profile, the settings page

Profile (`artifacts/overhype-me/src/pages/Profile.tsx`) is the account's one
settings page; content lives in the Library (Issue #1549 Q7, plan
[`PLAN_PROFILE_REDESIGN.md`](../plans/PLAN_PROFILE_REDESIGN.md)). It has five
groups, each a landing target `/profile#<id>` (`src/lib/profileLanding.ts`):
**You** (`#you`: picture, display name, pronouns, first and last name, the
handle), **Account** (`#account`: email and its change, sign-in methods and
password, Sign Out and the admin-only session controls), **Membership and
Hypium** (`#membership`), **Email and notifications** (`#email`, which every
email footer links to) and **Delete account** (`#delete-account`).

There is no edit mode. Its rules:

- **A Save per server operation, never per group.** Display name, pronouns and
  first/last name share one (one `PATCH /users/me`); the handle, the email
  change and the password each have their own. A Save is enabled exactly when
  its unit differs from what is saved, and sends only that unit.
- **A draft belongs to its field** (`src/lib/fieldDrafts.ts`): it starts as the
  saved value and changes only when the person types or when that field's own
  save is confirmed by the re-read. A profile re-read for any other reason
  never overwrites typing, and typing after a Save was pressed stays unsaved,
  even typing back the value the save is about to replace; when the save
  finishes, either way, a field equal to what is then saved is clean. The
  password form, which clears itself on success, is locked while its save runs.
- **Switches and the photo save at once** and say "Saved", leaving every draft
  as it was.
- **One leave guard** (`src/lib/unsavedChanges.tsx`): while any unit is
  unsaved, every way of leaving asks first — an in-app navigation (the history
  write is held back), Back/Forward (cancelled at the Navigation API's
  `navigate` event where the browser allows it; otherwise the address has
  already moved, and the router is held on Profile until the question is
  answered — `src/lib/routeHold.ts`, the app router's location hook — so
  Leave shows the page Back or Forward went to and Keep editing puts Profile's
  address back. A `popstate` listener cannot do this: window listeners run in
  registration order whatever their capture flag, so the router's always runs
  first, measured in Chromium on PR #1584), Sign Out, Manage billing and connecting a sign-in method; reload and close
  get the browser's own question, which iPhone Safari does not show (Q9).
  Account deletion keeps its own confirmation as the only one. Choosing to
  leave lets that one leave through; if it does not happen (the portal
  refused), the person's next tap or key press on the page arms the guard again.
- **Read-only mode** keeps each operation's own rule: of the profile fields
  only a name and pronouns save, the rest staying in their fields shown as not
  saved (#1109).

## Age, audience and the NSFW opt-in

- **An account requires 18+** (launch Phase 14, Q3; `MINIMUM_AGE = 18` in
  `artifacts/api-server/src/lib/eligibility.ts`). **Age is a date, derived at read** (`date_of_birth`,
  required at onboarding, no fallback), so an account turns 18 with no job
  and no migration. The question is neutral: a full date, no age stated
  before it is answered.
- **A submitted date under 18 is a refusal recorded on the account**
  (`users.age_refused_at`, 0162), not the date: the account is `underage`
  for good — it can sign out or ask for deletion and nothing else, reads
  included — and set-up cannot be resubmitted with another date. Nothing is
  destroyed (decisions.md, 2026-10-30): the unfinished-sign-up clean-up
  removes the account at 30 days as before, unless its owner asked for
  deletion first. The browser is marked too (`localStorage`
  `overhype.ageRefused`, no expiry, no personal data), so a fresh sign-up
  there is shown `/account/adults-only` without being asked; another browser
  and email is an accepted limit, and no identity check exists. A mistyped
  date is corrected through support, and the screen says so.
- **An onboarded account whose stored date is under 18** is `underage` by
  the same derivation, with the same restriction and the deletion journey
  open. `/account/adults-only` offers sign-out and the deletion form; the
  form's provider re-sign-in returns there, and `GET /users/me/deletion`
  says how the account confirms (`confirmWith`), since it reads nothing
  else as itself. 18+ (`is18Plus`) is still checked at every photo-upload
  route, which now catches only an onboarded account with no date.
- **The data model is ready for adult content without shipping it**
  (Increment 6b, 0121). `facts`, `overhypes` and `user_ai_images` carry an
  `audience` marker (`general|adult`, CHECK, default `general`), and
  `users.adult_verified_at` is kept apart from the date-derived 18+. Nothing
  reads either yet. The `beta_overlay` feature-grid row exists and is off
  everywhere. It is a declared exception in the "every grid key is
  consulted" test rather than a `FEATURE_KEYS` entry, because nothing reads
  it; it stays editable at `/admin/features`.
- **The NSFW opt-in is withdrawn** (plan S13). `nsfwModeEnabled` left the
  profile PATCH, the admin editor, the API and the auth middleware; a body
  that still sends it is ignored. Both NSFW-classifier callers (photo
  upload and the AI meme pipeline, since deleted) pass a literal `false`, so a photo over
  the threshold is rejected and quarantined for everyone. The classifier
  keeps the parameter for when adult content ships. The
  `users.nsfw_mode_enabled` column left the Drizzle model in Increment 7b
  and was dropped by migration 0122 once that release was published. Overhype generation always passed "off", so the
  withdrawal changed photo uploads only. Scoring a baked Overhype as a whole is
  carried to Phase 9 (moderation).

## Terms and Privacy acceptance

- **Agreeing to the Terms and acknowledging the Privacy page is recorded**
  (launch Phase 14, increment 4; plan S-b): one `legal_acceptances` row per
  (account, document, version) with its time, document `terms` or
  `privacy`; the unique index (partial, on rows with no `upload_object_path`) makes a repeated acceptance of one version add
  nothing, and a new version is a new row beside the old. Never updated —
  append-only by convention (the code has no update path; the database does
  not refuse one) — and removed with the account by cascade. The table also
  holds photo-confirmation rows (documents `photo` and `friend_photo`, with
  `upload_object_path`; migration 0182; their own unique index per photo):
  `lib/db/src/schema/legalAcceptances.ts`.
  No backfill: no account had accepted anything when it shipped.
- **The current version is the one the page renders**: the legal generator
  writes `lib/db/src/generated/legalVersions.ts` (`CURRENT_LEGAL_VERSIONS`)
  from `docs/legal/`, beside the web pages, and its check fails on drift, so
  the server and the pages cannot name different versions. A client names
  the versions it showed; `checkAcceptance` (`artifacts/api-server/src/lib/legalAcceptance.ts`)
  refuses a missing one (`LEGAL_ACCEPTANCE_MISSING`) or one that is not
  current (`LEGAL_VERSION_OUTDATED`), so an old or invented version is
  never recorded. What counts as accepted is wider than what is
  recorded: `acceptedLegalVersions()` (`ACCEPTED_LEGAL_VERSIONS`) is the
  current version and, after an editorial one, the substantive version it
  follows and any editorial ones between.
- **New accounts accept at set-up**, a required tick on the onboarding
  screen, recorded in the same transaction as the completion. **Existing
  accounts are asked once**, on `/account/terms` (`GET`/`POST
  /users/me/legal-acceptance`), and again when either document changes substantively (an editorial version
  does not ask again). Until
  then they are `terms_unaccepted`: they read everything and act on
  nothing but accepting, leaving, asking for help and cancelling a
  membership; "Not now" lets them keep reading for the browser visit, and
  the screen's "Leaving instead?" line takes a member who wants to leave to
  Profile to cancel, deferring the question the same way (Q27: 1).

## Session management

Server-side opaque tokens in a Postgres `sessions` table — not JWT, no
client-trusted claims (schema: `lib/db/src/schema/auth.ts:131`). `sid` =
32 random bytes hex-encoded (`lib/auth.ts:162`). A fixed TTL applies to every
session with no "remember me" variant — the same constant is exported from
`lib/auth.ts:13` and separately re-declared (not imported) inside
`localAuth.ts`'s `setSessionCookie()` at `localAuth.ts:68`; keep both in
sync if it ever changes. Cookie: `httpOnly, secure, sameSite: "none"`, name
`"sid"` — `SameSite=None` specifically because the app runs inside the
Replit preview iframe (`setSessionCookie()`, `routes/auth.ts:217`).

**Dual resolution: Bearer header, then cookie fallback**
(`getSessionId()`, `lib/auth.ts:362`; `authMiddleware.ts:96-103`) — works
around third-party-iframe cookie partitioning (Chrome/Windows CHIPS drops
`Set-Cookie` in the Replit canvas preview). A global fetch interceptor
(`main.tsx`) sends `localStorage["auth_token"]` as a Bearer header on every
request when present, but **ordinary Google/Apple/local sign-ins never
write that key** — the runtime paths that do are the wordmark gesture's call to
dev-admin-login (`Navbar.tsx`), which stores the token that dev-only route
returns in its JSON body (launch Phase 15, increment 2), and, when support
viewing was entered with a Bearer token, `exitViewing` in
`artifacts/overhype-me/src/lib/supportViewing.ts:86`, which stores the admin's
parked token back through `storeBearerToken`. A stale Bearer
session **is** evicted server-side — `authMiddleware.ts:105-116` deletes its
DB row on the next request that presents it — but the server has no way to
clear the browser's `localStorage` copy itself (no `Set-Cookie`-equivalent
for that store), so the client keeps sending a token that will keep
resolving to nothing.

**The dev shortcut's cookie follows its token.** A picture tag or a link sends
only the cookie, so when the cookie is missing or another account's, pages
work by token while every private picture on them is refused.
`devAdminCookie` (`middlewares/devAdminCookie.ts`, mounted on `/api/admin` and
on the reads that hand out a member's own private pictures, listed there, never
on one the sign-in or verify-email page makes) sets the cookie back to the session the token named, for an administrator and
only where the shortcut is enabled, never in production. A Replit embedded
pane that drops the cookie is still not covered (Issue #1668).

**`req.user` is rebuilt from the DB on every authenticated request** — role,
admin, and membership are never trusted from the session blob
(`authMiddleware.ts:121-132` calling `loadRequestUserRow`/`requestUserOf`, `artifacts/api-server/src/lib/authUser.ts`; also security-model.md invariant #3).
There is no session-blob exception any more: the captcha flag that used to
be OR-ed in from the session was retired in launch Phase 5.
**No sliding expiration** — each session's `expire` is set once at creation
and only bumped by specific `updateSession()` callers (e.g. the admin-mode
toggle, an email-verification-triggered refresh), not on ordinary
authenticated requests. **Concurrent sessions are unlimited** — nothing
caps how many `sessions` rows one `userId` can hold; logging in on a new
device just inserts another row. **Every sign-in creates its session
through `createSignInSession`** (`artifacts/api-server/src/lib/auth.ts`; § Suspension), never by a
bare `createSession` after an unlocked read. The bulk-revocation paths all
go through `revokeUserSessions` in the transaction that makes the change:
a password reset (all sessions), a member's own
set-password (all but the caller's), a suspension, the acceptance of an
account deletion, an admin's `POST /admin/users/:id/sign-out-everywhere`
(`routes/adminMemberSupport.ts:180`) and `endUnprovenWaysIn`
(`lib/signInIdentities.ts:121`, Issue #1714; § Sign-in methods). The purge's deletion of the user row then cascades to any
that remain, via `sessions.userId`'s `ON DELETE CASCADE`. None of them
revokes selectively, and a member has no list of sessions to review; the
admin console's member sheet lists a member's live sign-ins (when, method,
expiry, never the session id; `lib/adminMemberSupport.ts:155`).

## Role derivation

`role` is never a stored column. It's derived from two independent
inputs — `usersTable.isAdmin` (a real stored boolean,
`lib/db/src/schema/auth.ts:38`) and `membershipTier` (itself computed; see
[`membership-entitlements.md`](./membership-entitlements.md)) — via
`deriveUserRole(membershipTier, isAdmin)` (`lib/userRole.ts:38-46`):
admin beats Legendary beats registered beats unregistered.

`authMiddleware` populates **two** role fields on `req.user`:
`userRole` (uses the admin-mode-aware `isAdmin`, i.e. respects a "view as
user" toggle) and `realUserRole` (uses `isRealAdmin`, ignoring that
toggle). **`requireRole()`/`requireAdmin` gate on `realUserRole`
specifically** (`tierMiddleware.ts:19-58`; `requireAdmin` is `requireRole("admin")`,
defined in `routes/admin.ts:99`), never the toggle-able one, so
backend authorization can never be affected by an admin's own UI view-mode.
Client-side `useAuth()` mirrors this with `role`/`realRole`
(`lib/replit-auth-web/src/use-auth.ts:41-42,274-275`); the client-only `UserRole` type additionally
has an `"anonymous"` value for the logged-out case, which the server-side
type doesn't need (no session ⇒ no `req.user` at all).

**Role is for PRIVILEGE; entitlements come from the grid.** Since the
permission chokepoint landed, `deriveUserRole`/`isAtLeastLegendary` govern
operational privilege only — console access, user management, moderation,
config. Product-feature permissions resolve through
`artifacts/api-server/src/lib/featureAccess.ts`'s `can(principal, key)` and never from the role, so a
new `isAtLeastLegendary(...)` gate on a product capability now fails CI. That
separation is what makes admin lockout impossible by configuration: nothing
that grants console access lives in the grid. See
[`membership-entitlements.md`](./membership-entitlements.md).

**`isAdmin` is granted one way: the stored `users.is_admin` tick**, set by
an admin from `PATCH /admin/users/:id` or, for the first admin of a fresh
database, on the database by whoever operates it. Until launch Phase 18 there
were two more — an env allowlist, `ADMIN_USER_IDS`, and a hardcoded bootstrap
address — and David's Q38: 1 (`PLAN_PHASE18_SEED.md`) removed both: a server
setting or an address can no longer make an account an admin. The address
survives only as `DEV_ADMIN_EMAIL` (`artifacts/api-server/src/lib/auth.ts`), the dev-admin account the
seed scripts create with the tick set and the dev-admin login (refused in
production) signs into; it grants nothing. An email change therefore never
removes admin standing, so the last-admin guard watches demotion, suspension,
deactivation and deletion only.

`artifacts/api-server/src/lib/adminIdentity.ts` is the single definition
(`isRealAdminSql`, `isRealAdminRow`, `isRealAdminRequest`), used wherever the
question is asked — the request path, the active-admin count that prevents
lockout, alert-recipient selection, the admin listing, support viewing, the
budget exemption, the test-purchase default and the invite exemption.

## Files to inspect before accounts/auth work

- `artifacts/api-server/src/routes/auth.ts` — OAuth login/callback, session
  cookie helpers, admin-mode toggle.
- `artifacts/api-server/src/routes/localAuth.ts` — register, local login,
  forgot/reset password, email verification, set-password, dev-admin-login.
- `artifacts/api-server/src/lib/auth.ts` — session primitives
  (create/get/update/delete), admin-flag helpers.
- `artifacts/api-server/src/middlewares/authMiddleware.ts` — `req.user`
  rebuild, Bearer/cookie resolution.
- `artifacts/api-server/src/lib/userRole.ts` — role derivation.
- `artifacts/api-server/src/lib/authUser.ts` — the `req.user` rebuild
  (`loadRequestUserRow`, `requestUserOf`, where `identityFieldsOf` is spread).
- `artifacts/api-server/src/lib/signInIdentities.ts` — Google/Apple identities:
  `resolveProviderSignIn`, `endUnprovenWaysIn`, the sign-in methods.
- `artifacts/api-server/src/lib/signupLink.ts` — `redeemSignupLink`,
  `endSignupLinks`: the sign-up link that signs its holder in.
- `artifacts/api-server/src/lib/accountEmails.ts` — the verify-address and
  reset-password senders and their link lifetimes.
- `artifacts/api-server/src/lib/devAdminLogin.ts` — `isDevAdminLoginEnabled`,
  the gate on the dev-admin login.
- `artifacts/api-server/src/lib/adminLockoutGuard.ts` — the last-admin guard.
- `artifacts/api-server/src/middlewares/tierMiddleware.ts` —
  `requireRole` (`requireAdmin`, its admin form, is defined in
  `routes/admin.ts`).
- `artifacts/api-server/src/lib/profilePicture.ts`,
  `artifacts/api-server/src/lib/profilePhoto.ts` and
  `artifacts/api-server/src/lib/providerPicture.ts` — a member's picture: the one reader, the one setter
  and its removal, and the Google copy ([*A member's picture*](#a-members-picture)).
- `artifacts/api-server/src/routes/admin.ts` — user PATCH, the hard
  DELETE (the engine's admin removal), verify-email override.
- `artifacts/api-server/src/routes/adminMemberSupport.ts` — the member sheet's
  tabs, including a member's live sign-ins and sign-out-everywhere;
  `artifacts/api-server/src/lib/supportViewing.ts` — sign in as a member, look
  only.
- `artifacts/api-server/src/routes/users.ts` — the `/users/me` routes (profile,
  email change, profile image, the Google picture offer).
- `artifacts/api-server/src/routes/ageCorrection.ts` — support's correction of
  a mistyped date of birth.
- `artifacts/api-server/src/lib/legalAcceptance.ts`,
  `routes/legalAcceptance.ts` — which versions count, the check, and the
  `/users/me/legal-acceptance` screen's routes.
- `artifacts/api-server/src/lib/seedInvites.ts`, `routes/seedInvites.ts`,
  `artifacts/api-server/src/lib/seedParticipation.ts` — seed invites and the participation (`uninvited`)
  read.
- `artifacts/api-server/src/lib/profilePhotoCheck.ts` — the photo check that
  gates the profile-photo setter.
- `artifacts/api-server/src/lib/eligibility.ts` and
  `middlewares/requireEligibleActor.ts` — the account states and the gate.
- `artifacts/api-server/src/routes/onboarding.ts`, `artifacts/api-server/src/lib/captcha.ts` —
  onboarding and the Turnstile check.
- `artifacts/api-server/src/lib/accountSuspension.ts`,
  `routes/accountSuspension.ts` — suspension.
- `artifacts/api-server/src/lib/accountDeletion.ts`,
  `routes/accountDeletion.ts`, `lib/db/src/schema/accountDeletion.ts` — the
  deletion engine, its routes and its table.
- `artifacts/api-server/src/lib/contentVisibility.ts` — the live rule, the
  owner content lock, "the account is being deleted".
- `artifacts/api-server/src/lib/dataLifecycle.ts` — admin data export,
  scheduled retention-window cleanup (stale invites, expired tokens, old
  search history).
- `lib/db/src/schema/auth.ts` — `usersTable`, `sessionsTable`,
  `emailVerificationTokensTable`, `passwordResetTokensTable`,
  `oauthPendingStatesTable`.
- `lib/replit-auth-web/src/use-auth.ts` — client `useAuth()`, role
  derivation, `AuthProvider`.
- Frontend: `pages/Login.tsx`, `pages/Onboard.tsx`,
  `pages/ForgotPassword.tsx`, `pages/ResetPassword.tsx`,
  `pages/VerifyEmail.tsx`, `pages/AccountDeletion.tsx`,
  `pages/AccountSuspended.tsx`, `components/account/DeleteAccountSection.tsx`,
  `components/admin/AccountDeletionsPanel.tsx`, `artifacts/overhype-me/src/lib/setup-redirect.ts`.
- Frontend, Profile's Account group: `components/profile/EmailAddressCard.tsx`
  (the email card and its change), `components/profile/SignInCard.tsx`
  (connected sign-ins and the password); `artifacts/overhype-me/src/lib/bearerToken.ts`
  — the `auth_token` Bearer slot.
- For everything about *what a session/role is trusted for* rather than
  *how it's produced*: [`security-model.md`](./security-model.md#authentication--sessions).
