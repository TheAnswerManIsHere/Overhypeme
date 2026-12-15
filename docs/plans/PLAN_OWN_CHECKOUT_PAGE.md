# Plan: Overhype.me's own checkout page

Workstream: #1903 — Checkout on overhype.me: replace Stripe's hosted page with
our own checkout page.

## Summary for David

**Problem.** Paying for Legendary or a Hypium pack sends the buyer away to a
page on stripe.com that we can only tint. It does not look like Overhype.me,
and a phone app could not show it as its own screen.

**What you get.**

- A checkout page at overhype.me/checkout. Our header, dark background, our
  fonts, and an order summary we write: what you are buying, the price, how
  often it bills. Stripe's card form sits inside it, styled to match.
  Stripe still draws the card fields themselves, and a bank can still show
  its own verification prompt.
- If you reload while paying, you return to that purchase. If you have
  already paid, we confirm it without asking you to pay again. If we cannot
  tell whether payment went through, we say so and check again. Legendary
  becomes available on confirmation, even if Stripe's notification arrives
  later.
- Stripe's form also shows the amount; our summary sits beside it and
  always shows the same figure.
- It serves both purchases: Legendary (monthly or annual) and Hypium packs.
- After paying, the buyer lands where they land today: Profile for a
  membership, Pricing for a pack, with the same confirmation.
- A "Back to pricing" link replaces Stripe's back arrow.
- Stripe's hosted page is no longer used for buying. "Manage billing" still
  opens Stripe's own portal, unchanged.
- It ships in two phases. Phase 1 moves the site to a newer Stripe
  library, with no visible change. Phase 2 is the page.
- The Privacy page's Stripe paragraph is updated to cover both purchases
  and the fraud-prevention data Stripe's form collects.

**What it leaves out.**

- Apple Pay, Google Pay and Link buttons: card only, as agreed.
- The upgrade pop-up still sends people to Pricing first.
- The phone app's link-out, and a custom checkout domain: later.
- Prices, plans and what a purchase grants do not change.

**Questions for David.** None.

**How you'll check it.** On the dev site, with Stripe test cards: buy
Legendary and a pack, try a declined card and a bank-verification card,
reload mid-payment, and confirm you are charged once and never see
stripe.com. I walk you through it.

**Costs and risks that are yours.**

- No new fees or services.
- Between each merge and your test, buying on the dev site may be broken.
  The live site changes only when you publish.
- Phase 1 touches every payment path, so I re-prove renewals, refunds and
  the billing admin screens before Phase 2 starts.

## Problem

Both purchase starts (`POST /api/stripe/checkout`, `POST
/api/stripe/credit-pack/checkout`) create a hosted Checkout Session and the
browser is sent to `session.url` on checkout.stripe.com. Account-wide brand
settings (applied 2026-12-15) tint that page and nothing more. The 2026-12-10
decision that every member surface is built as if it were an installed app
named the outside payment page as its exception; this removes the exception
for buying.

## Direction

`product-strategy.md` (credits, packs and membership) and `decisions.md`
2026-12-10, *Every member surface is built as if it were already an installed
phone app*. Built before the seed, on David's word (2026-12-15): the risk of
breaking checkout is cheapest while nobody pays.

## Product Intent

- The buyer never leaves overhype.me to pay for Legendary or a Hypium pack.
- The page around the card form is ours: site header, dark background, Inter
  and Oswald, and an order summary in our words. The card form is Stripe's
  embedded form (`ui_mode: form`), styled through its appearance settings to
  the site's tokens.
- The checkout page has its own address, so a future app can open it
  directly for a given price.

## Must Not Change

- Prices, plans, and what each purchase grants.
- Card is the only payment method offered.
- Legendary is granted on the buyer's return without waiting for the
  webhook; the webhook remains the source of truth and grants once
  whichever arrives first.
- A double click, a reload or a second tab never creates a second charge:
  the same request resumes the same open session.
- The second-membership refusal, the tester gate, the read-only gate, the
  unverified-account refusal, each with its current message.
- The manage-billing portal.
- Everything the Stripe upgrade touches: webhook grants, renewals, refunds,
  disputes, the billing admin screens, the mirror sync.
- The analytics `upgrade` count: once per checkout session.

## Settled Decisions

- 2026-12-10 — member surfaces are built as an installed app (`decisions.md`).
- 2026-10-28 — one Stripe account, dedicated to Overhype.me (`decisions.md`).
- 2026-12-15 — David: build this before the seed; the Stripe library and API
  version upgrade is in scope.
- **Preflight, increment test.** Two increments, each shippable alone:
  Phase 1 (upgrade) leaves hosted checkout working on the new version;
  Phase 2 (page) depends on Phase 1. Proposed to David as a split in the
  Summary.
- **Preflight, affected-surface inventory.** Taken 2026-12-15 at `7ff2788`
  by a read-only sweep; the mechanical oracles for re-running it:
  - `git grep -n "window.location.href = data.url" artifacts/overhype-me/src`
    (3 sites: `CreditPacks.tsx`, `SubscriptionPanel.tsx`,
    `AlreadyMember.tsx`; only the first is a purchase start).
  - `git grep -n "session.url\|reusedSession.url" artifacts/api-server/src`
    (purchase reads in `routes/stripe.ts`; the portal's read stays).
  - `git grep -n "payment_method_types\|success_url\|cancel_url" artifacts/api-server/src`.
  - `git grep -n "checkout.stripe.com" artifacts` (e2e stubs to replace).
  - `git grep -n "apiVersion\|api_version" artifacts/api-server/src` and
    `git grep -n "current_period_end\|\.payment_intent\|invoice\.subscription" artifacts/api-server/src`
    for Phase 1's version-sensitive reads.
  - `node scripts/map.mjs dependents <file>#<name>` for each changed export.
- **Preflight, claim oracle.** Facts this plan rests on, with their origin:
  - Installed `stripe` is `20.0.0` pinned to `2025-08-27.basil`
    (`package.json`, `stripeRawClient.ts:40`); its types have no `form`
    mode. `stripe` 21.0.1 (`2026-03-25.dahlia`) is the first that does;
    23.3.0 is `2026-11-18.endive` (read from the downloaded packages).
  - In the sandbox, at the connector's API version, a `mode: subscription`,
    `ui_mode: form` session was created (probe, 2026-12-15): it returns
    `client_secret`, `url: null`, and `retrieve` returns the same
    `client_secret`. Without a restriction it offered card, Klarna, Link,
    Cash App and Amazon Pay; with `allowed_payment_method_types: ["card"]`
    it offered card only. A create carrying `payment_method_types` was
    refused at that version.
  - `stripe-replit-sync@1.0.0` builds its own client with no version given,
    so it runs on the SDK default (`2025-11-17.clover` today), not the
    app's pin (`stripeRealDriver.ts:87-91`; the library's `dist/index.js`).
  - The site's CSP is `artifacts/overhype-me/server/serve.mjs`
    (`THIRD_PARTY`); no Stripe host is allowed, and `frame-src` has no
    Stripe origin. `scripts/check-live-scripts.mjs` `DISCLOSED` has no
    Stripe entry.
  - The fake Stripe driver refuses `checkout.sessions.create`
    (`stripeFakeDriver.ts:312`); no test drives a real Stripe page.
  - unable to verify: how the form renders inside our page (whether it
    draws its own totals, how far the appearance settings reach, the
    self-hosted font path); a sandbox session rendered locally with the
    sandbox publishable key settles it, and that is Phase 2's first step.
  - The live account's one webhook endpoint is pinned to
    `2026-03-25.dahlia`; the sandbox's has no pinned version, so it sends
    at the sandbox account's default (`GetWebhookEndpoints` on both
    accounts, 2026-12-15). unable to verify: which version that default
    is; the `api_version` on one delivered sandbox event settles it, and
    reading it is Phase 1's first step.
  - Astra's round-1 facts, each re-read by me: the membership start checks
    for a billable subscription before it looks up the attempt
    (`routes/stripe.ts:335-359`); the sync library lists and mirrors
    Checkout Sessions whole, with a generated `client_secret` column
    (`stripe-replit-sync/dist/index.js:1604-1614`, migration `0042`); the
    no-store list names `/api/stripe/checkout` and not the credit-pack
    start (`app.ts:386-396`); the sync library accepts `stripeApiVersion`
    (`dist/index.d.ts:99`).
  - The Dahlia dispute contract lists only the statuses the schema knows
    (Stripe's versioned API reference, cited in Astra's round 2); the
    appeal statuses are Endive's. This is contract evidence, not a
    measurement: the migration conclusion is revisited only if a delivered
    or retrieved dispute shows one of them.
  - There are two test accounts, a development and a production sandbox,
    each with its own operator-managed endpoint (`.replit`,
    `membership-entitlements.md`). unable to verify: which of them my
    probe and endpoint read reached, and the other's delivery version;
    reading both endpoints and one delivered event each settles it, in
    Phase 1's first step.
- **Preflight, specification test.** The design below states invariants;
  where it names a parameter, the name is a measured fact above.
- **Technical fork settled (mine): upgrade globally, not per request.** A
  per-request API version on the two session creates would shrink the blast
  radius, but leaves three versions live (app pin, sync library default,
  checkout creates) and types that deny the mode in use. One version, named
  once, is the state worth paying for before the seed.
- **Technical fork settled (mine): the target is Dahlia, not Endive.** The
  live webhook endpoint already sends Dahlia, Dahlia has the form mode, and
  Endive adds two things this work does not need: the removal of
  `payment_method_types` and new dispute appeal statuses that the
  entitlement schema (`membershipEntitlements.ts`, migration `0095`), the
  pack reversal (`credits/pack.ts`) and the admin deadline checks do not
  know. Pinning the app and the sync library to the Dahlia release makes
  API reads, the mirror and live webhook events one shape, and needs no
  schema change. The SDK is the newest release whose own version is Dahlia.
  Moving to Endive, with the appeal statuses handled, is *next*.
- **If the sync library cannot run on the chosen SDK**, a per-request
  version does not fix that; the fork above is reopened and David is told.
- **Profile and Pricing stay the final destinations; the return itself goes
  through the checkout page.** Stripe's return and a reopened checkout
  address enter one purchase-resolution flow (Proposed Design). The existing
  server confirmation and grant logic is reused, not rewritten. Hosted
  sessions already in flight when Phase 2 ships keep their current return
  addresses and confirmation path.
- 2026-11-25 — David, Phase 7 Q8: purchase screens say that deleting an
  account forfeits unspent paid credits. The checkout page carries the same
  line Pricing shows (`Pricing.tsx:26-30`), for both purchases, including
  on direct entry.

## Proposed Design

### Phase 1 — the Stripe library and API version

- `stripe` moves to the newest SDK release on the Dahlia API (Settled
  Decisions), and the app's API version pin moves with it.
- **One API version, named in one place**, used by the app's client and
  handed to the sync library's client.
- **Event fixtures keep the shapes events really arrive in**: the versions
  the two webhook endpoints deliver, and the older shapes stored events
  replay in (`stripeEventReplay.ts` re-runs stored events, which keep their
  original shape). Moving every fake event to the app's pin would lose that
  coverage.
- Every version-sensitive read found by the inventory is correct at the new
  version: period dates (item level), an invoice's subscription and payment
  (parent and invoice payments, not the legacy fields — including
  `webhookHandlers.ts`'s `inv.payment_intent` read and `routes/admin.ts`'s
  mirror query with no item fallback), session fields.
- Card-only is expressed in the form the new version accepts on both
  session creates; hosted checkout keeps working until Phase 2.
- **A new Legendary subscription bills as it does today.** Newer API
  versions default Checkout-created subscriptions to Stripe's flexible
  billing mode; the create states the classic mode explicitly, and renewal
  and monthly-to-annual switching (amount previewed and amount charged) are
  verified unchanged.
- **Fields the newer versions made expandable** are read in both shapes
  where a reader assumed a string (the invoice line's price in
  `credits/membership.ts` is the known one; the sweep is the typecheck
  against the new SDK plus real sandbox event bodies).
- **Rollback** is a revert of the Phase 1 merge: nothing in it migrates
  data, and the webhook endpoints' own versions are not changed by it.
- The webhook endpoints' versions are not changed by this work.
- **The mirror never keeps a form session's client secret.** The sync
  library mirrors Checkout Sessions whole; where a listed, retrieved or
  delivered session carries `client_secret`, it is dropped at the one place
  sessions are written to the mirror, with signature verification and the
  rest of the mirrored session untouched. This lands in Phase 1, before any
  form session exists.

### Phase 2 — the checkout page

- **Route `/checkout?price=<price id>&attempt=<id>`**, signed-in only (a
  visitor is sent to sign in and returned). One page for both purchases;
  the server decides from the price whether it is a membership or a pack.
- **The address identifies the purchase attempt, never the client secret.**
  Pricing mints the attempt id when a buy button is pressed and writes it
  into the address before checkout starts, so a repeated press is one
  attempt; an address opened without one gets one written into it. The
  attempt id is the request id the ledger already keys on.
- **Resolving an existing attempt is separate from permission to start a
  purchase.** For its signed-in owner, an attempt's state can always be
  read; the read creates nothing and returns no payment secret.
  - *Completed*: goes through the existing verified confirmation, then to
    the existing Profile or Pricing destination. It is never refused as
    "already a member", never blocked by the read-only or tester gates
    (confirmation is allowed through both today), and never offered a
    second form.
  - *Outcome not yet known* (payment still processing, or Stripe could not
    be read): the page says so and checks again. It never says no charge
    was made, and offers no new purchase until the outcome is known.
  - *Expired*: an explicit new start, which is a new attempt id.
  - *Open*: the same form resumes.
- **Creating a session, or handing back an open form, still requires every
  purchase permission**, in today's order: verified Stripe connection,
  tester gate, read-only gate, price validation, and the
  billable-subscription check **whenever a payable membership form is
  handed out, on resume as much as on create**. Completed and processing
  attempts are resolved first, so a purchase's own subscription never
  blocks its recovery; an unpaid attempt reopened after the buyer subscribed
  elsewhere is refused with the existing Manage billing action.
- **Stripe's return uses the same attempt resolution**: the return address
  alone establishes nothing. The purchase reference survives reloads until
  the outcome is established; success is shown only for the verified
  purchase, never inferred from the account already being Legendary; an
  open return resumes its form under the purchase permissions; an
  unresolved return stays recoverable and offers no other payment
  meanwhile. Only after verification does the buyer move on to Profile or
  Pricing, which show today's confirmation.
- Pressing buy again on Pricing is a new attempt: reloading one purchase
  and deliberately buying another pack stay distinct. The accepted gap for
  two membership checkouts opened independently at once
  (`membership-entitlements.md`, Phase 10) is not reopened here.
- **Server.** The two purchase starts create the session in form mode and
  answer with the session's client secret instead of a URL. The client
  secret is never logged, never stored (the ledger keeps the session id and
  the secret is re-read from Stripe), and both responses that carry it are
  `no-store`.
- **The order summary has two sources.** What is being bought (name,
  interval, credits for a pack) comes from the terms the server validated
  and froze on the session, never from the query string. The amount and
  currency shown are read, as they change, from the live Checkout Session
  the form holds, so the summary can never disagree with what Stripe
  charges (Stripe may present a local currency; that behaviour is left as
  it is today). Stripe's form shows its own amount summary; ours is
  designed to sit with it, not to replace it.
- **Success is established by the server, not by the return address.** The
  confirm endpoint, its ownership check, the immediate Legendary grant,
  membership credits through the paid invoice and the once-only pack grant
  are unchanged; a buyer who never returns is completed by the webhook.
- **Page.** Site layout; order summary; Stripe's form, appearance set from
  the site's tokens (`#0e0e10` background, `#ff6600` primary, Inter, square
  corners), card only on the session and Apple Pay, Google Pay and Link
  switched off in the form's own options; a "Back to pricing" link; the
  already-a-member, tester, read-only and unverified refusals shown with
  their current wording. Loading, failed-to-load and expired-session states
  are shown (async status rule), each as the attempt states above define.
- **Stripe.js loads on `/checkout` only**, from js.stripe.com. The CSP gains
  exactly the Stripe origins the form needs (script, frame, connect), found
  by running the real form, bank verification included, on the built site
  under the enforced policy; `DISCLOSED` gains Stripe.
- **The credit-loss line** Pricing shows is shared with the page, both
  purchases (Settled Decisions).
- **The Privacy page** says Stripe handles both purchases and collects
  device and activity information for fraud prevention on the checkout
  page. It ships as an editorial version (David, 2026-11-28).
- **Pricing's buttons navigate to `/checkout`** instead of posting and
  redirecting. The hosted redirect code and its `url` reuse are removed.
- **New-route obligations** (each guarded by a test that reads `App.tsx`):
  a11y inventory entry and keyboard walk, help-map root, analytics route
  pattern, identity root, `launch-route-scope.md`; server no-store prefix
  and gate lists if a route is added.

## Admin/User UX Impact

Buyer: described above. Admin: none intended; billing admin screens must read
the same after Phase 1. The privacy page already names Stripe.

## Security/Permissions/Validation

- Payments code: Opus builds it, and it gets the differential security
  review before the PR opens.
- Card data never touches our server or our page's DOM; it stays in
  Stripe's iframe. The CSP widens by named Stripe origins only; no
  `unsafe-inline` or `unsafe-eval` is added to `script-src`.
- The price in the address is untrusted: the server re-validates it exactly
  as today. The client secret is scoped to one session, is returned only to
  the signed-in owner, and the confirm step keeps its user-mismatch check.

## Testing Plan

- **Phase 1.** The existing server suites on the fake at the new version;
  typecheck across the workspace; the fake's fixtures updated to the new
  shapes. Then on the dev site against the sandbox, after merge: one
  membership purchase through hosted checkout, one pack, a renewal advanced
  by a test clock, a monthly-to-annual switch (amount previewed against
  amount charged), a refund, Manage billing opened and returned from through the real portal, a mirror
  sync that includes an open form session (its secret absent from the
  mirror, its purchase data present), and the billing admin screens read.
- **Phase 2, server.** The fake Stripe driver creates sessions instead of
  refusing, so the suites run the real path: both starts answer a client
  secret; every gate still refuses with its message; the same attempt
  resumes the same session and a different attempt does not; completed,
  expired and unknown-outcome attempts answer as designed; concurrent
  requests for one attempt make one session; a paid attempt reopened with
  the webhook delayed grants Legendary at once with no second session or
  charge, and the same after delivery and while purchase starts are paused;
  a deliberate second pack purchase is a second session; webhook-only
  completion grants; confirm then a duplicate delivery grants once, with
  one charge, one membership source or pack grant and the expected invoice
  credits; card-only and classic billing are on the create.
- **Phase 2, page.** Unit tests for each state. E2E with Stripe.js stubbed:
  navigation from Pricing, summary content, refusals, back link, return
  flows; the checkout keyboard journey rewritten for the page; the page in
  the enforced-CSP lane with a real Stripe.js load allowed and no report.
- **Phase 2, real form.** Before the PR: a sandbox session rendered in the
  built site under the enforced policy with the sandbox publishable key,
  paid with a test card and a bank-verification card, a localised amount
  followed through to the actual pack grant, and screenshots at phone and
  desktop width. On the real return: a reload before confirmation
  finishes with the webhook delayed gives Legendary at once and one upgrade
  count; an open return and an unresolved pack return show no false success
  and offer no second payment; unpaid membership A reopened after buying B
  is refused with Manage billing, and paid B reopened still confirms. After merge: the UAT on the dev
  site, both products, with a declined card and a bank-verification card,
  and the page proven on the built site under the enforced policy.

## Implementation Steps

Phase 1: read the sandbox's delivered event version → upgrade and pin →
mirror drops the form secret → fix
version-sensitive reads and types → sync library on the shared version →
tests → PR → post-merge sandbox checks.

Phase 2: render spike on the built site → attempt resolution, server
starts and summary terms → page and
states → Pricing navigation, removal of the redirect → CSP and disclosure
lists → route obligations → tests → `/simplify`, security review → PR with
UAT.

## Risks and Mitigations

- **The sync library breaks on the new SDK.** Its tests on the fake plus a
  real sandbox sync; if it does, the version fork is reopened (Settled
  Decisions).
- **A webhook shape changes under the handlers.** The inventory's reads are
  each tested at the new shape; events keep arriving at the endpoint's
  version until that is changed deliberately.
- **The form cannot be styled as far as intended.** The spike runs first;
  what it cannot do is reported before the page is built around it.
- **CSP origins missed.** The enforced-CSP lane fails on any report.
- **Dev checkout broken between merge and UAT.** Accepted by David; the
  live site moves only on his publish.

## Questions for David

None.

## Definition of Done

Both phases merged; a Legendary and a pack purchase completed on the dev
site without leaving overhype.me; no purchase path reaches
checkout.stripe.com; David's UAT passed; `decisions.md` records that buying
no longer leaves the site.
