# Only allowed accounts can make test-card purchases (Issue #1604)

## Summary for David

1. **Problem.** While Stripe is in test mode, anyone who registers on the
   public dev site and verifies an email can buy credits with Stripe's public
   test card and spend them on real AI pictures.
2. **What you get.**
   - Each account gets a "May make test purchases" switch, which you turn on
     or off in Admin → Users. Admins have it on by default, and you can turn
     theirs off. Everyone else starts with it off.
   - While Stripe is in test mode, starting a membership or credit-pack
     checkout without the switch is refused by the server. The person keeps
     the buy buttons, and tapping one shows: "Buying is open to testers only
     right now." Nothing is charged.
   - In live mode the switch does nothing: anyone may buy, exactly as today.
   - This controls **new** test purchases only. Credits and memberships
     people already hold keep working, and a checkout already open on
     Stripe's page still completes. Grants, webhooks, refunds and disputes
     are untouched.
   - The automated test accounts have the switch, so the buying tests keep
     working.
   - `decisions.md`, `launch-definition.md` and the launch plan record your
     Q14 and Q15: the exposure is closed now, testers buy with test cards
     through Seed, and Soft launch takes real cards only. One consequence of
     Q15 is recorded with it: the live-payment set-up checks that the launch
     plan schedules for Full launch now have to pass before Soft launch's
     first real payment.
3. **What it leaves out.** Turning Stripe live at Soft launch, and the Billing
   portal (it manages a subscription someone already has, and starts no new
   purchase).
4. **Questions for David.** None.
5. **How you'll check it.** The automated checks prove the refusal, the
   switch taking effect, and a successful checkout. At UAT on the dev site,
   https://1f4dceef-1d85-4176-b8e7-de6afe117cc4-00-2g4ys2kfyzqjj.spock.replit.dev,
   you judge two things: whether the control in Admin → Users makes it clear
   who can buy, and whether a refused buyer understands why.
6. **Costs and risks that are yours.** None. There are no paid runs, and the
   change can be undone by redeploying the previous release.

## Problem

`POST /stripe/checkout` and `POST /stripe/credit-pack/checkout` accept any
signed-in caller that passes `requireEligibleActor` (verified email, finished
set-up, accepted terms). Registration on the dev site is open
(`POST /auth/register`), and its address is public, so in test mode a
stranger can buy a credit pack with Stripe's public test card and spend it on
AI pictures billed to the real engine account. The 2026-11-30 decision
accepted that exposure until Phase 11. Q14 keeps it accepted only until this
closes it, before real customers.

## Direction

Launch Phase 10, Membership and money (#1494), and the launch definition's
payment row. This increment makes test-mode buying a tester privilege, so the
dev site stops being an open tap on the engine bill from now through Seed.

## Product Intent

While Stripe is in test mode, only accounts with "may make test purchases"
turned on can start a purchase, whether a membership or a credit pack.
Testers David picks, admin or not, can test buying from now through the
seed. In live mode the switch does nothing.

## Must Not Change

- Live-mode buying.
- Memberships, credits and admin grants people already hold.
- How a purchase already under way completes:
  `POST /stripe/checkout/confirm`, the return to Profile, and the webhook
  grant path are not gated.
- Webhooks, refunds and disputes.
- The Billing portal (`POST /stripe/portal`), which only manages an existing
  customer's subscription.
- What "entitlement" means: membership sources only.

## Settled Decisions

- **Q14: 1** (David, 2026-12-04). The test-mode exposure stays accepted until
  this ships. It closes before real customers. *"once we're ready to seed
  let's close it so that the only way purchases can be made is through real
  cards in a live environment."*
- **Q15** (David, 2026-12-04). Soft launch takes real cards only. *"lock down
  the site from now through seed. Once we get to Soft Launch, we'll only
  allow real cards."* The Soft-launch line "friends exercise test-mode
  payments" is removed.
- **Q16: 2** (David, 2026-12-04). A per-account switch, toggled by an admin in
  Admin → Users, so non-admin testers can buy. Admins have it on by default.
- **Q17: 1** (David, 2026-12-04). Without the switch, the buy buttons stay,
  and tapping one shows "Buying is open to testers only right now." Nothing
  is charged and nothing breaks.
- This is a plain account permission, never a membership entitlement. It
  does not touch `membership_tier`, entitlement sources or `deriveUserRole`.
- **Now:** the server-enforced switch at both purchase routes; the Admin →
  Users control; the refusal line; the test accounts get the switch; Q14 and
  Q15 recorded in the docs. **Next:** turning test mode off at Soft launch.
  **Never:** folding this into membership entitlements.
- **Ceremony:** full feature ceremony, production phase, plus the payments
  specialist review.

## Source-of-Truth Analysis

- **Who may buy in test mode:** one new column,
  `users.may_test_purchase`, read only through one helper that applies the
  admin default. Admin identity stays where it is (`adminIdentity.ts`) and
  is not copied into the column. The client never decides this.
  It only shows the server's refusal.
- **Which mode Stripe is in:** today's single source, `stripe_live_mode` in
  `admin_config`. The gate does **not** read it separately. It uses the
  `liveMode` that `getVerifiedStripeClient()` returns with the client that
  will create the session. The code's own comment (`stripeClient.ts`, above
  `getUncachableStripeClient`) records why: a gate that reads the mode
  through the cached `isLiveMode()` while the client comes from the strict
  read can pass as "test" and then act on the live account for the cache's
  TTL. Here the wrong-way split would refuse a live purchase (a Must Not
  Change breach) or let a test purchase through (the exposure). One read
  closes both.

## Proposed Design

**The gate.** Add one helper, `testPurchaseRefusal({ liveMode, user })`, in
`artifacts/api-server/src/lib/`. It returns `null` when `liveMode` is true or
`user.mayTestPurchase` is true. Otherwise it returns the refusal. Both
purchase routes switch from `getUncachableStripeClient()` to
`getVerifiedStripeClient()`, take `{ client, liveMode }`, load the user as
they do now, and call the helper **before** anything that talks to Stripe or
writes a row: before `prices.retrieve`, `checkoutCustomerFor`, the ledger
read and `checkout.sessions.create`. A refused caller therefore creates no
Stripe customer, no ledger row and no session.

**The refusal.** HTTP 403 with body
`{ error: "Buying is open to testers only right now.", code: "test_purchases_not_allowed" }`.
The shared `useCheckoutStart` hook already shows `data.error` under the
button for any response without a `url`, so the line appears on Pricing
(membership) and on the credit packs with no change to the page. The `code`
is exported beside `ALREADY_A_MEMBER_CODE`, so tests and any later UI can
match it without matching copy. The client does not pre-check or hide the
buttons (Q17: 1).

**What "already under way" means (Astra, scope C3).** Both routes reuse a
saved Checkout session when the same click is retried
(`resolveCheckoutRequestKey` and the request-ledger read). The gate runs
**before** that reuse. A buyer whose switch was turned off is refused even on
a retry that would have handed back an earlier session's URL. That retry is
a new request to start a purchase, and Must Not Change does not protect it.
Must Not Change protects completion: a Checkout page already open at Stripe
can still be paid, and `POST /stripe/checkout/confirm` and the webhook grant
path stay ungated, so it completes as it does today.

**The decision is fresh on every request.** Both routes already read the
user row per request (`stripeStorage.getUserById(req.user.id)`), and the gate
reads the switch from that row, never from the session. An admin's change
therefore applies to the next purchase attempt, without the buyer signing
out.

**Order relative to the existing refusals.** Sign-in (401) and
`requireEligibleActor` still come first. The tester check comes next, ahead
of the price validation and the "already a member" refusal. A non-tester
never learns more about prices or membership state than "testers only".

**The switch's default: a stored choice, or the admin default.** The column
is a nullable boolean. `null` means no admin has set it. Its effective value
is then whether the account is really an admin, by
`isRealAdminRow()` (`lib/adminIdentity.ts:95`). That function covers all
three ways to be an admin: the `is_admin` column, the `ADMIN_USER_IDS`
environment list, and the bootstrap email. `true` or `false` is an admin's
explicit choice and wins over the default. So:

- `effective = row.mayTestPurchase ?? isRealAdminRow(row)`, in one helper
  that the gate and the admin list both call.
- Every admin, whichever way they became one, has it on with no backfill and
  no write at promotion. A migration cannot see the environment, so a
  backfill on `is_admin` would have missed environment and bootstrap admins
  (Astra, scope C1).
- An admin can turn it off for any account, admins included. That is what
  "on by default" means, as opposed to "always on".
- Demoting an account whose value is still `null` turns it off with the
  admin status. A demoted account with an explicit `true` keeps it.

This decision does not use the request-level admin predicate. A check that
honours "view as user" would make an admin's permission depend on their
display toggle. `isRealAdminRow` ignores that toggle, as its header states
(`lib/adminIdentity.ts:26`).

**Admin → Users.**
- `PATCH /admin/users/:id` accepts `mayTestPurchase: boolean` beside
  `isAdmin` and `adminNotifications`. Any other type is ignored, as the
  route does for its other booleans.
- The list and detail responses carry the effective value and whether it is
  the default (`mayTestPurchase`, `mayTestPurchaseIsDefault`).
- `pages/admin/users.tsx` shows a "May make test purchases" on/off control on
  each user's row or detail panel, with a hint line: "Lets this account buy
  with Stripe's test card while payments are in test mode. Has no effect in
  live mode."
- Each change writes a structured `logger.info` line with the acting admin,
  the target, and the old and new value. `admin_actions` targets only facts
  and reviews, and a user-target audit table would be a scope addition, so
  it is taken as *next* if wanted.

**Test accounts.** `seed-e2e-test-accounts.ts` sets
`mayTestPurchase: true` in `upsertAccount`'s values. The bootstrap admin
already has it, through the admin default. Every API test fixture whose buyer must get
past the gate sets the flag in its insert. That includes the fixtures that
expect a URL and those that test later refusals, such as
`phase10.checkoutRefusal.test.ts`, whose "already a member" 409 and
"reached session creation" 501 come after the gate. A dedicated fixture
without the flag proves the refusal. CI runs Stripe as `fake-double`, in
test mode, so the gate is live in CI and CI proves both branches.

**The docs (Q14, Q15).**
- `decisions.md`: a dated line on the 2026-11-30 entry recording Q14: the
  exposure is closed by this switch (#1604), before Seed, and the brake the
  entry deferred is no longer the only answer. A new dated entry records Q15
  and Q16/Q17 in the house shape (Decision / Why / Revisit if).
- `launch-definition.md`:
  - Seed gains "test-mode purchases are limited to accounts an admin allows
    (#1604)".
  - Soft launch's "friends exercise test-mode payments" becomes "money is
    real: Stripe is in live mode".
  - Full launch (US)'s "The gate comes off and money is real" keeps the gate
    clause and no longer claims to be where money becomes real.
  - Readiness row 3's Soft cell, "friends' test-mode use", becomes the live
    configuration and the genuine payments watched.
  - Readiness row 3's Full (US) cell becomes "re-verified", or the equivalent
    the table already uses.
  - The table's *Payment mode* column follows.
  - Readiness row 3's live checks ("live account, price, credentials, webhook
    and boot guard verified on the deployed site") move from the Full (US)
    column to before Soft launch's first payment. This consequence of Q15
    is recorded, not decided anew (Astra, scope C2).
- `docs/plans/PLAN_GET_TO_LAUNCH.md`:
  - Phase 19 (Soft launch): "friends exercising test-mode payments through
    the full lifecycle" becomes real payments, and its exit evidence follows.
  - Phase 18 (Seed): "Depends on: 2–17 complete except Phase 10's live-mode
    items" now has those items due before Soft launch, not Full launch.
  - Phase 20 (Full launch) no longer claims to be where money becomes real.

  These are record edits to an approved plan, carrying a settled decision.
  They change no phase's scope beyond what Q15 says. The wording is drafted
  in the PR and checked against David's quoted words. Only the record
  changes. Turning Stripe live stays *next*.

## Data Model and Migration Impact

`lib/db/migrations/0211_may_test_purchase.sql`, plus the Drizzle column in
`lib/db/src/schema/auth.ts`:

```sql
ALTER TABLE users ADD COLUMN IF NOT EXISTS may_test_purchase boolean;
```

The column is nullable, has no default and gets no backfill. `null` means
"no admin has chosen", and the effective value is then the admin default
(Proposed Design).

Row states:
- **A row before the migration:** gets `null`. An admin has the switch on;
  anyone else has it off.
- **A re-run:** a no-op, through `IF NOT EXISTS`. An explicit choice is never
  overwritten, because nothing writes the column but an admin edit or the
  seed script.
- **A new row:** gets `null`.
- **A partial or failed run:** there is one DDL statement, which applies
  whole or not at all.

**Rollback** (by hand): redeploy the previous release. It ignores the
column, and buying returns to today's open behaviour. Dropping the column is
optional, and it loses the explicit choices admins made.

**Deploy order:** the migration runs before the new code serves requests, as
every migration here does. In the gap, the old code ignores the column, so
behaviour is today's.

## Admin/User UX Impact

- **Buyer without the switch, test mode:** buy button → brief busy state →
  "Buying is open to testers only right now." under the offer. The button
  stays enabled. A second tap shows the same line again and nothing else.
- **Buyer with the switch, test mode, and any buyer in live mode:** unchanged.
- **Signed-out visitor:** unchanged; sent to sign in first.
- **Read-only site:** unchanged; the hook returns before calling the server.
- **Admin → Users:** the new control shows the effective state, with "(admin
  default)" beside it while no one has chosen. Toggling it saves an explicit
  choice. On failure it reverts, with the page's existing error treatment.

## Security, Permissions, and Validation

- The check is on the server, inside the routes that create the session.
  The client cannot bypass it.
- The mode comes from the same strict read that builds the Stripe client
  (see Source of Truth), so the gate and the mutation cannot disagree about
  the mode.
- Only `requireAdmin` routes write the flag. No user-facing route accepts it.
  `PATCH /profile` and the like must not pass it through, and a test pins
  this.
- The flag is never an input to tier, role, entitlement or credits.
- A failure to read the mode follows today's path: `getVerifiedStripeClient`
  throws, and the route's existing payment-error response answers. That
  **fails closed**: no session is created.

## Testing Plan

Runner: `pnpm --filter api-server test` for API tests,
`pnpm --filter overhype-me test` for the frontend, and Playwright e2e through
the repo's existing script (`docs/tests/TESTING.md`).

**How a successful checkout is observed (Astra, round 1, C4).** The shared
fake refuses `customers.create` and `checkout.sessions.create` with a 501
(`stripeFakeDriver.ts:312`), and it keeps that behaviour. API tests for the
two start routes install a test-owned Stripe client through the existing
seam `__setRawClientFactoryForTests` (`stripeClient.ts:144`). That client
records customer and session calls and returns a controlled checkout URL.
Verified-client construction and mode selection stay real, so invariant 3
exercises the production boundary. Completion after revocation (invariant 6)
uses the fake account's existing payment scenarios, through
`/checkout/confirm` and webhook processing. The browser spec
`pricingAlreadyMember.spec.ts` intercepts the checkout route, so it is
regression coverage only. It is not evidence that a seeded account passes
the gate.

Invariants, each with its negative case:
1. **In test mode, no checkout session is created for a caller without the
   switch, on either route.** It is refused with 403 and
   `test_purchases_not_allowed`, and the fake Stripe records zero
   `customers.create`, `checkout.sessions.create` and ledger rows. With the
   switch, the same request returns the recording client's URL.
2. **In live mode the switch is irrelevant.** A caller without it gets a
   checkout URL on both routes. The recording client answers with the mode
   set to live.
3. **The gate uses the client's mode, not a second read.** With the cached
   mode and the strict mode deliberately disagreeing (the existing
   `__setStrictModeReaderForTests` seam), the decision follows the strict
   value both ways.
4. **The default is admin status, and an explicit choice wins.** For each of
   the three ways to be an admin (`is_admin`, `ADMIN_USER_IDS`, the
   bootstrap email), a `null` row is allowed and a non-admin `null` row is
   refused. Explicit `false` refuses an admin. Explicit `true` admits a
   non-admin. Demoting a `null` admin refuses them. "View as user" on an
   admin does not change the answer. The migration test covers the row
   states.
4b. **A change applies on the next request.** A buyer refused, switched on by
   an admin, then retrying in the same session gets a URL, and the reverse
   also holds. A retry that would reuse a saved session for a now-refused
   buyer is refused.
5. **Only admins can change it.** A non-admin PATCH is refused. A user-facing
   profile update carrying `mayTestPurchase` does not change it.
6. **Purchases under way still complete.** A session created while the
   switch was on still completes through `/stripe/checkout/confirm` and the
   webhook after the switch is turned off.
7. **The buyer sees the line, on the rendered page.** Extend
   `pages/Pricing.test.tsx`, which already drives the purchase buttons and
   server refusals. For both the membership and a credit pack, a 403 with
   the code renders exactly "Buying is open to testers only right now." The
   button is enabled again once the request settles, and a second tap sends
   a second request.
8. **The seeded e2e accounts carry the switch.** A seed-script test asserts
   `may_test_purchase = true` on each seeded buyer, and the gate helper
   admits it. The browser purchase specs keep passing as regression
   coverage.

UAT, judgement only (`uat-doc-format.md`, *Lanes*). Refusal, the switch
taking effect and checkout success are machine facts proven above. David
judges two things on the dev site: whether the Users control and its hint
make it clear who can buy, and whether the refusal line reads clearly to a
buyer.

## Implementation Steps

1. Migration `0211` and the nullable Drizzle column. Schema and migration
   tests.
2. The `testPurchaseRefusal` helper and the switch of both routes to
   `getVerifiedStripeClient()`, gate first. API tests 1–3 and 6.
3. The `effectiveMayTestPurchase` helper; admin PATCH, list and detail; and
   the audit log line. Tests 4, 4b and 5.
4. Admin → Users control. Frontend test for the control; test 7.
5. Seed script and test fixtures get the flag. Test 8 in CI.
6. The `decisions.md`, `launch-definition.md` and `PLAN_GET_TO_LAUNCH.md`
   edits.
7. The full review loop, including the payments specialist review.

## Risks and Mitigations

- **A test fixture that buys is missed, and CI goes red.** That is the
  intended signal. Fix the fixture; never weaken the gate.
- **Launch Phase 10, increment 5's sandbox pass (#1494, section G) buys in
  test mode as a test member.** After this ships, that member needs the
  switch, or the pass runs as an admin. That session has been told (session
  message, 2026-12-04). Its other blocker, onboarding's Turnstile, is not in
  this scope.
- **An admin is surprised to be refused after an admin turned their switch
  off.** That is by design. Admin → Users shows the effective state, and
  whether it is the default or an explicit choice.
- **The Billing portal stays ungated.** Stripe documents that the portal
  updates or cancels existing subscriptions and cannot create new ones
  (Stripe's customer-portal FAQ, cited by Astra in round 1). So the portal
  is existing-subscription management, which Must Not Change protects, and
  not a new purchase. This does not rest on who has a Stripe customer:
  checkout creates the customer before payment, and existing customers
  predate the switch.

## Questions for David

None. Q14–Q17 settle every product choice this plan makes.

## Definition of Done

- In test mode, on the dev site, a non-tester cannot start either purchase
  and sees the line; a tester can. In live mode nothing changes.
- The switch is visible and works in Admin → Users. Admins have it on by
  default, and it can be turned off for them.
- Testing Plan invariants 1–8 pass in CI. E2E buying specs pass.
- `decisions.md`, `launch-definition.md` and `PLAN_GET_TO_LAUNCH.md` say
  what Q14 and Q15 decided, including live checks before Soft launch.
- The review loop is complete, including the payments specialist review.
