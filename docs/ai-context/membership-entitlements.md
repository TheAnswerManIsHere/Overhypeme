# Membership & Entitlements

> **Source of truth:** `artifacts/api-server/src/lib/membershipState.ts`
> (derivation), `membershipSources.ts` (writes), `membershipRefresh.ts`
> (Stripe-facing refresh), `entitlementVerification.ts` (trust boundary),
> `membershipLease.ts` (concurrency), `webhookHandlers.ts` (event entry),
> `membershipGraceSweep.ts` + `membershipSchedules.ts` (the background sweep),
> `stripeAccountGuard.ts` + `stripeInit.ts` + `stripeVerificationErrors.ts`
> (the account guard, PR #577), `stripeCheck/` (the daily check against
> Stripe and its repair, launch Phase 10).
> Schema: `lib/db/src/schema/membershipEntitlements.ts`. Shipped in PR #287
> (34 commits, 11 code-review rounds, 101 findings), replacing code that had
> never had an independent review since its original build.
>
> **Human-facing narrative:** [`docs/manual/10-payments-and-membership.md`](../manual/10-payments-and-membership.md).
> **Decision history:** [`decisions.md`](./decisions.md#2026-07-30--reconciliation-is-deferred-out-of-the-entitlement-model-pr-the-gap-is-accepted),
> overridden by its 2026-12-03 entry (*Launch Phase 10: the check against
> Stripe is automatic*).
> **Superseded:** [`stripe-payments-audit-findings.md`](./stripe-payments-audit-findings.md)
> is the audit that commissioned this rewrite — read it for history, not for
> current architecture.

## The one thing to understand before anything else

**`users.membership_tier` is derived, never assigned.** Before PR #287 it was a
column that fifteen call sites wrote by hand, each with its own idea of when to
write it and which other sources to check first — `handleChargeRefunded`
checked two other sources before downgrading, `handleSubscriptionCancelled`
checked one, the grant paths checked none. Any handler that forgot a source
corrupted the tier. Every one of those bugs was the same bug wearing different
clothes.

Now one module (`membershipSources.ts`'s `recomputeMembership`) owns the write
for every *post-creation* entitlement change, and one expression
(`effectiveTierExpr`) owns the read. This scopes to a user's tier changing
after they exist — account **creation** is a separate case: a signup takes
the column's DB default, a one-time auth-state initialization, not a write
competing with `recomputeMembership`. Admins create no accounts: the Add User
modal and `POST /admin/users` were removed (PLAN_ADMIN_USERS_SUPPORT.md,
increment 1; David: "Users must sign up").
Past that point, nothing else may set `membership_tier` directly: any
post-creation code writing the column outside `recomputeMembership` is a
regression. (Admin reinstatement of a deactivated account used to be the one
designed exception — it wrote a fail-closed tier itself when a source refresh
came back incomplete. It was retired with deactivation in launch Phase 5, PR
#837; [`accounts-and-auth.md`](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion).)

## The entitlement model

A user's tier is derived from their **entitlement sources** —
`membership_entitlements` rows, one per durable candidate the user has ever
held. A row is **not** necessarily currently granting anything: a cancelled
subscription, a refunded purchase, a source with an open or lost dispute, or
one on a non-membership price are all retained rows that no longer (or never
did) qualify — retained deliberately, as the audit trail, and never turned
into a bare existence check. A dispute resolving as anything but **lost** —
`won`, `warning_closed`, or `prevented` — is a partial exception: it
clears the access hold (step 2 of `qualifySource`), but the source still has
to pass its own lifecycle check afterward like any other row — a subscription
cancelled or a purchase refunded while its dispute was open stays
disqualified regardless of how the dispute itself resolved, since that's a separate, later fact (see
*Refunds and disputes* below). Whether a given row currently grants
access is answered separately, below. Three source types:

| Source type | Created by | Frozen identity | Verified against |
|---|---|---|---|
| `stripe_subscription` | a subscription webhook, a Stripe-mutating route, or a refresh | `provider_ref` = the subscription id | The retrieved live `Stripe.Subscription`, plus its enumerated subscription items to inspect the purchased products against the allowlist |
| `stripe_lifetime_payment` | `checkout.session.completed` (one-time), or synchronously by `POST /stripe/checkout/confirm` if the confirm route reaches it before the webhook does | `provider_ref` = the PaymentIntent id | The retrieved live `Stripe.PaymentIntent` / its charges, plus the Checkout Session's enumerated line items to inspect the purchased products against the allowlist |
| `admin_grant` | `POST /admin/users/:id/grant-lifetime` (the member sheet's Billing tab) | none (`provider_ref` is null) | Nothing — it *is* the authority |

`user_id`, `source_type`, `provider_ref` and `created_at` are **frozen** after
creation (a `BEFORE UPDATE` trigger enforces it) — nothing may repoint a source
at a different Stripe object or a different user, not a refresh, not a repair
script, not a migration backfill.

**Qualification is a conjunction, per source:** for the two Stripe-backed
source types, the allowlist (`overhype_membership=true` on the product), no
open dispute hold, no terminal dispute loss, and a lifecycle check specific to
the source type. `admin_grant` rows skip the allowlist term — they store no
product metadata (`is_membership_product` is null) and are authorized by W1b
provenance instead, not by a purchased product — but still carry the dispute-
hold and lifecycle terms like any other source. **The tier is a set union across
sources, not a priority order** — Legendary if *any* source qualifies. A user
holding both a lifetime purchase and a subscription stays Legendary if either
one alone would grant it; refunding the subscription alone does nothing.

`membership_valid_until` is the horizon over the **whole qualifying set**: null
if any qualifying source is indefinite — lifetime, admin grant, an active or
trialing subscription, or a `past_due` subscription whose grace anchor is
still unresolved (the fail-open case above) — otherwise the max of the
grace-bound sources' deadlines. This is
why a lifetime purchase alongside a `past_due` subscription keeps the user
Legendary past the subscription's own deadline — the union's horizon is
whichever source lasts longest, not whichever the code happened to check first.

## The trust boundary — W1a

> A durable *paid* entitlement may be created only from provider state
> retrieved **inside** the trust boundary. The boundary accepts identifiers
> only, never a caller-supplied object.

`entitlementVerification.ts`'s two verifiers (`verifyOneTimeMembershipPurchase`,
`verifyMembershipSubscription`) take a Stripe object id, retrieve the object
themselves, and return a verified result or a typed failure. **There is no
signature that accepts a Stripe-shaped object from a caller** — an earlier
revision tried a branded TypeScript type for this and the brand did nothing,
because a type assertion defeats any brand. The actual defect the boundary
fixes was never "missing validation"; it was a signature that *accepted* a
structurally-valid lie (a fabricated `{status: "succeeded"}` PaymentIntent
literal).

**A negative conclusion needs a complete collection.** "This purchase is not a
membership product" is a claim over a paginated line-item or subscription-item
list, so it's sound only if the whole list was seen. A pagination failure
returns `incomplete_enumeration` — never `false` — because concluding "not a
member" from a truncated list would silently deny a paying customer.
`RETRYABLE_NOOP_REASONS` (`source_busy`, `retrieval_failed`,
`incomplete_enumeration`, `source_unknown`, `grace_anchor_ambiguous`) are the
reasons that describe *our* inability to observe the object right now, not a
settled fact about it — a webhook prepare that lands on one of these throws
**before** the idempotency claim, so Stripe redelivers instead of the event
being permanently acked on a transient failure.

## The account guard — no operational Stripe client until its account verifies

Shipped in PR #577. Every deployment declares which Stripe account it expects
per mode — `STRIPE_ACCOUNT_ID_TEST` and `STRIPE_ACCOUNT_ID_LIVE`
(`stripeRawClient.ts`'s `stripeAccountVarFor`) — and **no Stripe client or
sync object is handed to any caller until the account behind that mode's
secret key has been verified against the declared id.** `stripeClient.ts` is
the only construction site, and both of its exported constructors go through
`verifyStripeAccount`, so boot, the mode toggle, checkout, webhooks and the
admin mutation routes are covered by one boundary, not by a list of callers
that has to stay complete. **The dev app and production use different test-mode
sandboxes** (Issue #1220, David's Q34, 2026-11-24). `.replit` declares
`STRIPE_ACCOUNT_ID_TEST` per environment (`[userenv.development]`: the
Development Sandbox; `[userenv.production]`: the Production Sandbox), and
`STRIPE_SECRET_KEY_TEST` and `STRIPE_PUBLISHABLE_KEY_TEST` are unsynced in
Production app secrets (since the publish of 2026-11-24), so each environment
keeps its own keys under the same names. **Webhook endpoints are the
operator's, and their secrets live only in the environment** (launch Phase 15,
increment 4, C2). Each environment and mode has one endpoint, provisioned in
Stripe's dashboard by the operator and named to the server by two settings:
`STRIPE_WEBHOOK_ENDPOINT_ID_{TEST,LIVE}` (the endpoint's `we_…` id) and
`STRIPE_WEBHOOK_SECRET_{TEST,LIVE}` (its signing secret), unsynced per
environment like the keys, since each environment's endpoint issues its own
secret. With no secret configured, verification **refuses every delivery**: the
library's fallback to the secret it stored in `stripe._managed_webhooks` is
closed on every sync build (`closeManagedWebhooks`, `stripeClient.ts`).
Start-up never creates, re-enables or replaces an endpoint — it no longer calls
`findOrCreateManagedWebhook`, which also deleted any managed endpoint its own
database did not know (the cause of #1220's cross-environment deletions) — and
only READS the named endpoint (`stripeWebhookEndpoint.ts`): enabled, delivering
to this server's URL, subscribed to every event type the library handles. Any
other answer reports the mode **not set up** on the Billing panel and is
re-checked on the retry interval, so a dashboard fix needs no restart (a changed
setting does). The library's tables stay; nothing writes or reads the managed
row for verification. A publish that
shows these two as synced again hands production the dev keys, and the guard
then refuses to boot it. Live mode is one account,
shared. The catalog read (`stripeStorage.listProductsWithPrices`) filters by
the declared account as well as by mode, because the synced `stripe` schema
keeps a previous account's rows until an admin sync purges them, and it lists
only prices the launch catalogue's one classification calls a match
(`stripeCatalogue/definition.ts`; the sale gate, Phase 17, Plan 2, B4, whose
purchase half refuses any other price at both checkouts and the annual
switch). Withholding the client is the safety mechanism.
Everything else here is operator signal. **One client exists before
verification, and it does one thing:** `verifyStripeAccount` builds a raw
client (`createRawStripeClient`) solely to call `stripe.accounts.retrieve()`
for the lookup itself, and never hands it out. That client must stay
restricted to the account read.

**Three outcomes, kept apart** (`stripeVerificationErrors.ts`, one class each;
`isDefiniteVerificationFailure` is the single answer to "is this definite?"
for the boot phase, the retry loop and the toggle route):

| Situation | At boot | After boot |
|---|---|---|
| Credentials absent or incomplete | Boots without payments, as before the guard — Stripe configuration is not made mandatory | — |
| Credentials present, expected account id not declared (`StripeExpectedAccountMissingError`) | **Fatal**, before the port binds | Payment path refuses; process stays up |
| Stripe answered and the account is not the declared one (`StripeAccountMismatchError`) | **Fatal**, before any mutation and before the port binds | Payment path refuses; process stays up |
| Indefinite: unreachable, timeout, 5xx, key rejected, mode unreadable (`StripeUnverifiedError`) | **Boots without payments**; payment paths refuse and verification retries until it succeeds, with no restart | Same |

Fatality is a decision the boot phase makes about an error, never a property
the error carries. The governing rule is David's: a Stripe outage never takes
the site down ([`decisions.md`](./decisions.md#2026-08-26--a-wrong-stripe-account-refuses-to-boot-a-stripe-outage-never-takes-the-site-down)).

**Where the boot check sits is the requirement.** The awaited verification runs
before `app.listen()`. Hoisting a refusal out of the old detached `initStripe()`
launch was not enough: that launch ran after the port was bound, so a
mismatched deployment would have opened for traffic, passed a health check and
only then exited. `stripeBootPlacement.test.ts` asserts the port is never
bound. An "it eventually exits" assertion would pass against exactly the wrong
placement.

**Four implementation choices that are easy to undo by accident** — the module
header of `stripeAccountGuard.ts` carries the evidence for each:

1. **The account is read with `stripe.accounts.retrieve()` on a raw client,
   never with the sync library's `getAccountId()`.** That helper resolves from
   an in-memory cache or the local database by API-key hash, and on a miss it
   *writes* the account it found against that key. A first mismatched boot
   would store the wrong account, and every later boot would trust it: a guard
   built on that helper goes quiet in exactly the case it exists to catch.
2. **The mode is read strictly** (`readStripeLiveModeStrict`), selecting the
   config row directly and throwing on failure. `isLiveMode()` answers `"test"`
   both for "stored as test" and for "the lookup threw", and `adminConfig`'s
   cache can republish pre-toggle rows. Either would let the guard verify one
   mode and hand back a client for the other, stamped as verified.
3. **Only successes are memoised.** A cached rejection would keep payments off
   until restart.
4. **Retrieval is single-flight and interval-throttled**, because
   `getStripeSync()` runs before webhook signature validation on the one route
   the rate limiter exempts. The throttle records when the last attempt ran,
   and an indefinite failure leaves no verdict behind: callers inside the
   window get a fresh, non-authoritative refusal. An attempt still running is
   not a failure (#1935): the boundary pre-check stands down, and the caller
   joins the attempt for its own stored mode inside `verifyStripeAccount`,
   taking that attempt's outcome however long it ran. The pre-check never
   waits, because it reads the cached mode, which can be stale. **One deliberate exception:**
   a *confirmed* mismatch keeps its reason (`definiteMismatchReason`) for the
   throttle window, so a caller in that window gets the mismatch error rather
   than an "unverified" one. A test protects this, and it is not a cached
   rejection under point 3: the record expires with the window, and the retry
   loop passes `force`, which bypasses the throttle. Payments still recover
   on their own.

**Required initialization finishes once per mode, and only after it actually
succeeds.** Stripe schema migrations and the read-only check of the
operator's webhook endpoint are retried until they succeed (so migrations can
run again after a failed check), and once marked done for a mode they are not repeated for it
(`stripeInit.ts`). Completion is tracked **per mode** because each mode is a
different Stripe account with its own webhook: until the bugfix that followed
#577, one process-wide flag meant a switch of the active mode — a toggle on
this instance, a toggle committed by another instance, or a toggle after an
unconfigured boot — left the new account with no webhook, so payments read
"verified" while its events never arrived until a restart. Now a verified
boot, a committed toggle (`startStripeInitializationForActiveMode` in the
`stripe_live_mode` PATCH) and a successful retry pass all run setup for the
mode then stored. Completion is credited to the mode the **sync** was
verified for (`liveModeOfPublishedStripeSync`), checked before the webhook is
registered: a toggle landing mid-setup hands back a sync for the other account,
so the attempt mutates nothing, leaves its mode unmarked, and the retry
finishes whichever mode is then stored. A row re-read cannot do this job —
test → live → test passes one after registering only the live webhook. The
remote-change detector (`ensureVerificationArmedFor`) treats a mode as done
only when its setup is complete, or its account was refused or never
configured. A mode that was merely *verified* still has setup owed. It kicks an
immediate pass only when it is the one arming the retry timer, so the Billing
poll never becomes the retry cadence. The one retry timer serves both modes, so it stops
only once the mode **then stored** has its setup complete, and only if no arm
request arrived while that was being read. Stopping on a pass's own success
let a switch landing mid-pass be absorbed by the armed timer and then dropped. A recovered retry used to restore clients while
leaving the webhook unregistered. **The backfill is not part of that guarantee.** It is launched
after initialization is marked done, fire-and-forget, and a failed backfill
is logged and not retried in that process.

**A mode toggle verifies the target account before it writes**
(`refuseUnverifiedStripeModeToggle` in `routes/admin.ts`). The config write
has no compare-and-swap, so write-then-roll-back would let one admin's
rollback undo another's successful toggle. A refusal returns 409 when definite
and 503 when indefinite, with the operator-facing diagnostic. This is a
usability gate: the construction boundary refuses regardless. A toggle that
lands while a client is being built is caught by a construction-generation
counter plus a re-read of the stored mode. The superseded build is discarded
and its pool closed rather than published.

**What crosses the wire.** Every refusal carries `code:
"stripe_account_unverified"` and a client-safe message from `@workspace/api-zod`
(`STRIPE_UNVERIFIED_CLIENT_MESSAGE` before a charge,
`STRIPE_UNVERIFIED_CONFIRM_MESSAGE` on the post-redirect confirm path, which
must not claim no charge was made, and `STRIPE_UNVERIFIED_RECEIPT_MESSAGE`).
The operator diagnostic names account ids and env vars, so it is logged and
never sent on an end-user payment response. **One designed exception:** the
admin mode toggle returns the diagnostic to the authenticated admin, and
Admin → Billing displays it, because naming the account and the variable to
fix is the whole value of that refusal. The Profile page treats a 503 with that code on
confirm as terminal, not as "still processing".

**Operator visibility.** Admin → Billing shows the guard's state **per mode and
per instance** (`StripeVerificationStatus.tsx`). A verified mode also carries
its **setup** state (`complete` / `in_progress` / `failing`, from
`getStripeSetupStatus` in `stripeInit.ts`), and the panel shows a verified
instance whose webhook registration has not finished as *setup not finished*
rather than *verified*: checkout opens on verification, but Stripe's events
arrive only after setup. The failure reason is a fixed sentence naming the
step; the raw error stays in the log. The value is process-local and
the deployment is autoscale, so a fleet-wide aggregate would need shared state
the guard does not have. That is a named gap, not an implied capability.

**What it does not cover.** The guard checks that the *credential's account* is
the declared one. Which mode created an entitlement source is recorded on the
source itself (`livemode`, #454; *Known, accepted gaps* item 2 below).

## A missed event is replayed, never marked

When Stripe sent an event that never reached processing — its endpoint was
gone, or every retry failed — the daily check against Stripe replays it
automatically once it is safe to (*The daily check against Stripe*, below), and
an admin can replay it at once from the **Missed Stripe events**
panel on the admin Billing page (Issue #1244,
`docs/plans/PLAN_REPLAY_MISSED_STRIPE_EVENT.md`). It lists exactly what the
payment alert counts (`compareStripeEvents`'s own `missing` set), and Replay
(`artifacts/api-server/src/lib/stripeEventReplay.ts`) reads the event from Stripe by id with the
verified client for the active mode — never from the request body — then runs
the library's mirror and `processAuthenticEvent`, the same function the
webhook calls after its signature check. So a replay has the delivery's
effect, claims the event in the same transaction, and is once-only for the same
reason. Its order matters: an `admin_actions` attempt row naming the admin
before any processing (no row, no replay); refusals for the other mode, a sync
built for another mode, and an unsubscribed type; an already-claimed event
reported before any mirror or prepare work; then an outcome row. The webhook
audit rows of a replayed event carry the detail `admin replay`. Stripe keeps
events 30 days, so a replay works by id after an event leaves the alert's
seven-day window. Nothing ever writes a claim row except that transaction:
there is no "mark processed".

## The app database is read before the Stripe mirror

**One shape the mirror does not take: a preview invoice** (Issue #1244, Q40: 1,
2026-11-24). Stripe's `invoice.upcoming` (the renewal reminder) carries an
invoice with **no id**. The library would upsert it into `stripe.invoices`,
whose primary key is generated from `_raw_data->>'id'`, and fail on the null
key (measured on the test database: Postgres 23502). Because the library
mirrors inside `processWebhook`, before the app sees the event, every renewal
reminder used to be rejected, retried by Stripe for three days, never sent, and
counted by the payment alert. `stripeSyncAdaptations.ts` skips the mirror for
exactly that shape, at the one place sync instances are built
(`stripeClient.ts` `buildStripeSync`); signature verification stays in the
library, and every other event, including id-less entitlement summaries whose
handler mirrors nested rows, keeps the library's processing. A library upgrade
that changes its handler map is caught by `stripeSyncAdaptations.test.ts`.

The sync library maintains `stripe.*` tables (e.g. `stripe.subscriptions`).
These are a **mirror the webhook writes**, not live Stripe data, and they lag:
on the case behind PR #600 a new subscription's mirror row appeared **eleven
minutes** after checkout. The app's own records (`membership_entitlements`
and the subscription fields the entitlement refresh writes) are written
synchronously, at checkout verification and in the same live retrieval that
handles a switch or cancel.

So **anything that displays membership state reads the app DB first and falls
back to the mirror**. `SubscriptionPanel.tsx` applies this to the
subscription-controls gate (#600), the billing interval and the renewal date
(#602), and to `cancelAtPeriodEnd`. **The status line does not follow it yet**:
`SubscriptionPanel.tsx` computes it as `sub?.status ?? appSub?.status`, mirror
first. That is either a further instance of the #600 class or a deliberate
choice nobody recorded; no fix was made in this harvest. The charged amount has
no app-DB source, so it is shown only while the mirror agrees on which plan is
active. A stale amount beside a corrected plan label would read as
authoritative, so the panel shows no amount until the mirror catches up.

The trap #602 fixed is worth knowing by shape. A comment justified preferring
the mirror's price as "live Stripe price data". It was the lagging copy, so
the guard produced the very symptom it was written to prevent: a new annual
subscriber shown as Monthly and still offered "Switch to Annual". **A value
read from `stripe.*` is never "live".** Live means retrieved from Stripe in
this request.

Showing controls from the app DB is safe because no mutation reads the mirror:
cancel, reactivate and switch-plan resolve their target through
`getMutationTarget`, which selects from the app DB, re-retrieves the
subscription live from Stripe, and refuses when it no longer qualifies.

**How the mirror behaves:**

- It is written by Stripe webhooks, by a manual or full admin sync, and by
  the full backfill (`syncBackfill({ object: "all" })`) that runs once after
  each verified boot (`stripeInit.ts`), and by a missed event's replay,
  which runs the library's mirror as a delivery would (*A missed event is
  replayed, never marked*; the daily check replays what it safely can, below).
  The daily check against Stripe corrects the **app's** records, not the
  mirror: a dropped webhook whose event is not replayed (held, or older than
  the seven-day lookback) leaves a mirror row stale until an admin sync or a
  later restart's backfill succeeds — and that backfill can fail silently
  (logged, not retried), so on a long-lived process the row can stay stale
  indefinitely. On the #600
  investigation, 2 of 4 users with a Stripe customer id had no row in the
  mirrored `customers` table at all.
- Out-of-order events cannot regress it. `stripe-replit-sync` upserts only
  `WHERE _last_synced_at < $2` and stamps `event.created` on webhooks
  (#602 harvest notes).
- **That only display fields read it is incidental, not designed.** A second
  mirror reader added elsewhere inherits all of the above. "Absent" and
  "stale" are different failure modes for the same mirror: a fallback that
  handles a missing row does nothing for a row that is present and wrong.
  Both #600 and #602 hit that reasoning error.

**Accepted gap — the reverse case** (David, 2026-09-28, PR #602). The app row
can be the stale one: a monthly → annual switch whose entitlement refresh did
not complete leaves the row on `monthly`, with the old renewal date, while
the mirror already says annual. The card then shows the old plan. Both
directions depend on reaching Stripe, so one Stripe outage can cause both.
The daily check against Stripe now bounds it: a stored plan or renewal date
that differs from Stripe's is a `record_differs` finding, repaired by the
next run (*The daily check against Stripe*, below).

## Concurrency — leases, fencing, and the prepare/apply split

This section scopes to **Stripe-backed writes** — refreshes and webhook-driven
updates to `stripe_subscription`/`stripe_lifetime_payment` sources. Admin
grants and revocations (`writeAdminGrant`/`writeAdminRevocation`) skip the
Stripe retrieval, the per-source lease, and the fencing check described below
— the admin *is* the authority for that source, so there's no provider state
to reconcile against. That doesn't mean nothing serializes them: both call
`recomputeMembership` immediately afterward in the same transaction, which
takes the user row `FOR UPDATE`, and a grant additionally waits on the partial
unique index over active grants — so a grant/revoke racing a Stripe-backed
recomputation for the same user still serializes cleanly, just via the user
row lock and that index rather than a source lease. Every Stripe-backed write
path splits into two phases:

- **prepare** — every Stripe retrieval and the per-source lease, with **no
  transaction open**. Network calls inside a transaction is the invariant this
  split exists to prevent. **One exception writes durably here, outside any
  transaction:** on a first purchase whose Stripe customer isn't linked yet,
  `bindUser` (called from both verifiers during prepare) calls
  `linkCustomerToUser`, which commits `users.stripe_customer_id`
  immediately — a write that can survive a later prepare/apply failure. It's
  narrow (fires once, only for an unlinked customer, and never re-points an
  already-linked one) but it means "prepare only retrieves" isn't literally
  true for this one field.
- **apply** — the entitlement-source domain writes, inside one transaction,
  with **no network call in it**.

A **lease** is a row-locked scope per `(source_type, provider_ref)`, released
after apply. For most prepare paths (`prepareSubscriptionRefresh`) it's
acquired **before** the Stripe retrieval, with a wait timeout, because the
provider reference that names its scope is already known going in. Two paths
invert that: `prepareOneTimeCheckout` and `prepareDisputeEvent` don't know
what to lease until they've retrieved and verified the object (a checkout
session, a dispute) — the PaymentIntent or source id the lease would be scoped
to is one of the things that retrieval discovers — so for those two, the lease
is claimed **after** identity is known and carries no retrieval deadline; a
slow read has nothing held to outlive. The lease alone doesn't make the write
atomic — a lease can expire mid-refresh under load. What actually makes it
safe is the **fencing token**: `apply` re-checks the lease is still held
(`assertFenceHeld`, a `SELECT … FOR UPDATE` inside the write transaction)
immediately before writing. A stale writer's fence check fails and its write
never lands, even if its lease technically expired moments earlier.

**Lock order matters.** Every apply path takes the **user row lock before**
touching a source row, never after — a refund and a recompute racing for
the same user either serialize cleanly or one waits behind the other's fully
committed result, never partially interleaved.

**The webhook's idempotency claim and its domain writes share one
transaction**, not two commits. A separate claim-then-process would survive a
handler throw, so Stripe's retry would see the event as already processed and
the work would never happen. In one transaction, a throw rolls the claim back
and the retry can succeed. **Audit writes stay OUTSIDE that transaction** —
deliberately: a `failed` audit row that rolled back with the claim would
destroy the only evidence the failure happened, which is exactly the record
needed when an event silently didn't apply. The webhook's duplicate-detection
after a rollback matches the constraint name (`stripe_processed_events_pkey`)
specifically, not a broad `code === "23505"` — a unique violation on a
*different* table during prepare (e.g. a customer-linking race) is a real
failure, not a duplicate, and must fall through to `failed` + rethrow so Stripe
redelivers it.

## Grace episodes — bounded dunning, not indefinite retry

Once its grace anchor is known, `past_due` qualifies **only** inside a 14-day
window from the first failed charge on the earliest still-unpaid invoice of
the contiguous unpaid run — a **grace episode**, not "however long Stripe
keeps retrying." (See the fail-open exception below for the case where the
anchor isn't known yet.) Precedence between
a freshly-resolved anchor and a previously-stored one: the resolved value wins
only if it is strictly newer, so a duplicate or out-of-order webhook can never
walk the deadline backward on top of a more-authoritative apply. The fail-open
exception is narrower than "any unresolvable anchor": when the first failed
attempt can't be resolved (an incomplete invoice page, an ambiguous episode
boundary) **and no grace deadline is already stored for this source**, the
source **keeps qualifying** and the case is reported rather than guessed — a
guessed start date can only ever be too early, and too early means cutting
off someone who is still paying. If a deadline **is** already stored, the
refresh instead retries as a no-op and leaves that stored deadline in force
unchanged — including if it has already passed, in which case the source
reads as expired (disqualified) rather than fail-open, since the ambiguity
here is whether a new episode has started, not whether the old one is real.

## Refunds and disputes

For a **lifetime purchase**: a partial refund does not revoke — only a full
refund does, and the distinction requires the charge amount, which earlier
code never threaded into the refund handler at all. This is specifically the
`stripe_lifetime_payment` path (`prepareLifetimeRefund` in
`membershipRefresh.ts`); a subscription refund is recorded to history but does
not itself revoke anything — a subscription's access follows its lifecycle
status (i.e. cancellation), not a refund issued against one of its invoices.
A **lost chargeback is permanent**:
`dispute_loss_revoked_at` is set-once (the same `BEFORE UPDATE` trigger that
freezes identity), so no later refresh reporting the subscription `active` can
clear it. Every other terminal outcome — `won`, `warning_closed`, `prevented`
— clears the access hold the same way: `qualifySource` no longer disqualifies
the source *for the dispute* — but access is only actually restored if the
source's own lifecycle status still qualifies on its own terms; a
cancellation or refund that happened while the dispute was open isn't undone
by any of these. Dispute terminality is absorbing — a fifth
Stripe dispute
status the SDK might someday add gets `isRecognisedDisputeStatus` guarding it
rather than silently matching nothing.

### An admin ending

A Stripe-backed source can name an object the active Stripe account does not
have (an earlier account or sandbox, or a deleted object). The daily check
reports it as an `unverifiable` item; **End this record** on the member's
Billing tab settles it (Issue #1820; `decisions.md`, 2026-12-11). The ending is
four columns on the source (`admin_ended_at`, `admin_ended_by_admin_id`,
`admin_ended_by_admin_label`, `admin_ended_reason`; migration 0227), all or
none, on Stripe-backed rows only, and **set-once** under the same trigger as
`dispute_loss_revoked_at`: no refresh can clear or change it, and Stripe later
having the object again does not revive it (Q4: 1). `qualifySource` checks it
first (reason `admin_ended`), so every reader of qualification agrees.

The server alone decides eligibility (`artifacts/api-server/src/lib/stripeCheck/endRecord.ts`): the item
must be open, `unverifiable`, of the active account and mode, and name exactly
one source of its member; that exact object is then retrieved again, and only
Stripe's "no such object" lets the ending proceed. One transaction takes the
member's user row, the source row, then the object's check lock, sets the
ending only while unset (a retry answers "already ended"), writes one
`member_membership_record_ended` History entry (no `membership_history` row),
recomputes the tier and resolves the open items the ending supersedes
(`unverifiable`, `unreadable`, `access_kept`, `access_missing`,
`record_differs` about that object). No email is sent (Q2: 1).

An ended source stays in the check's local records, so Stripe → ours still
recognises its subscription or checkout, but the check compares nothing about
its access and does not look up the invoices of an ended subscription Stripe
did not list, so the run still completes. Its disputes are still reconciled
when Stripe has its payment again (an open dispute holds the member's
deletion whatever the access); while Stripe does not, the ended lifetime
payment produces no finding. Recording findings takes the same per-object
lock (`artifacts/api-server/src/lib/stripeCheck/endedRecords.ts`), in the same order as the ending — the member
rows it will reference first (`FOR KEY SHARE`), then the object locks — and
drops a superseded-kind finding about an ended object, so a run that read the
source before the ending cannot reopen its item. Findings of other kinds (two billable subscriptions, disputes,
credits) are unaffected: the ending governs access only and cancels nothing at
Stripe.

A member pressing Cancel, Reactivate or Switch plan on a subscription Stripe
confirms it does not have gets 409 `missing_at_provider` with "We couldn't find
this subscription at our payment provider. Contact support and we'll sort it
out.", shown inside the open dialog; any other Stripe failure gets the route's
generic "try again" message rather than "No active subscription found".

## Reader inventory

Enumerated by searching the *column*, not the middleware — an earlier revision
secured `authMiddleware`/`tierMiddleware` and reasoned as though those were all
the readers. They weren't: `createOverhypeRecord.ts` (private-Overhype visibility, rate
limits; its PuLID gate went with PuLID in launch Phase 4, ledger
[`docs/retired/README.md`](../retired/README.md)) reads
`users.membership_tier` directly and is easy to miss because its name does not
suggest "membership."

| Site | Reads for |
|---|---|
| `artifacts/api-server/src/middlewares/authMiddleware.ts` | everything downstream (~20 sites) |
| `artifacts/api-server/src/lib/createOverhypeRecord.ts` | private visibility, rate limit |
| `artifacts/api-server/src/lib/stripeStorage.ts` | the fact-of-the-day mailing list, the revocation notice |
| `artifacts/api-server/src/routes/admin.ts` | dashboard counts, the admin user list |
| `artifacts/api-server/src/routes/users.ts`, `artifacts/api-server/src/routes/auth.ts`, `artifacts/api-server/src/routes/localAuth.ts` | login/profile payloads |

**Every product-feature permission resolves through one function.**
`artifacts/api-server/src/lib/featureAccess.ts` is the chokepoint: it is the
only module permitted to read `tier_feature_permissions`, and
`scripts/check-permission-chokepoint.mjs` (wired into `build.yml`) fails the
build if anything else references the tier-keyed lookup or reads those tables.
Route code asks `can(principal, key)` — never about a tier string.

*Why the tier-keyed lookup had to become unreachable.* `membership_tier` is
only ever `unregistered | registered | legendary` — admin is an orthogonal
boolean, so an admin's stored tier is `registered` unless they separately hold
a paid entitlement. The grid's `admin` rows (seeded by `0028`/`0029`) were
therefore unreachable by construction: no caller ever passed `'admin'`. Every
gate where an admin should qualify grew a hand-written exception, thirteen-plus
of them in three different shapes, and two of those silently denied admins by
accident. Getting it wrong is invisible: the admin simply doesn't get the
feature, and because most legendary gates *are* role-based, the one that isn't
looks like it works. It cost a private Overhype being published — see
[`known-failure-patterns.md`](known-failure-patterns.md).

*What replaced it.* Resolution is a **union**, never an override:
`features(tier) ∪ (isAdmin ? features('admin') : ∅)`. The Admin column is live,
so toggling it changes behaviour with no deploy, and an admin who also holds a
paid entitlement never *loses* a feature by being an admin. Every gate fails
closed on a missing row, an unknown key, or a database error.

*Principal construction normalizes explicitly.* `req.user.membershipTier` is
not toggle-aware — "view as user" flips `isAdmin` but leaves the tier at the
account's real paid tier — so a naive read would give a legendary-holding admin
in preview mode every Legendary feature. `principalFromRequest` drops the tier
to `registered` when previewing. Feature gates honour the toggle deliberately;
operational privilege never does.

*Two rails, kept apart.* Operational privileges (console access, user
management, moderation, config) stay on `requireRole` over `realUserRole` and
are **not** grid features. That separation is what makes admin lockout
impossible by configuration: nothing that grants console access lives in the
grid. `adminIdentity.ts` is the single definition of "really an admin": the
stored `is_admin` tick, the one grant since launch Phase 18 (Q38: 1).

*Queued work is authorized as of submission.* A queued generator persists the
resolved decision alongside the principal when the request arrives, and its
background path reads that rather than re-resolving — otherwise an admin previewing as a user
would bypass every gate through the background path, and a grid change
mid-flight would retroactively change what a running job was allowed to do. Its only
implementation, `video_jobs.authorization_snapshot`, went with video in launch
Phase 4 (ledger [`docs/retired/README.md`](../retired/README.md)); the rule
binds the next queued generator.

*The client is told, never derives.* `/auth/user` ships the resolved
entitlement map as a sibling of `user` (populated for anonymous callers too),
stamped with both `gridRevision` and `principalFingerprint`.
`GET /entitlements/version` is the revalidation probe and is never
shared-cached. `roleToTier` — the PR #402 function — is deleted.

All route through `effectiveTierExpr()` / `effectiveTierPredicate()` /
`effectiveTierForRow()` — an **expression**, not a stored predicate, because a
predicate is correct only when instantiated at `'legendary'`; at `'registered'`
a lapsed member matches neither branch and silently falls out of both counts.

**`unregistered` is an auth state, not an entitlement one**, and the derivation
must never promote out of it — a brand-new account has no entitlements to
derive from, and the no-source answer is `registered`, which would silently
grant registration capabilities to someone who never signed up. Every writer
that touches a user's tier (`recomputeMembership`) checks this explicitly
before writing.

**Suspending or deleting an account is not the same as it having no
entitlements** (launch Phase 5;
[`accounts-and-auth.md`](./accounts-and-auth.md#account-lifecycle-suspension-and-deletion)).
A **suspension** touches no billing at all. An **account deletion** cancels
every subscription that can still bill or resume billing (`active`,
`trialing`, `past_due`, `unpaid`, `paused`, `incomplete`) the moment the
request is accepted, and a cancel that did not apply is retried by the
deletion worker rather than swallowed. It does not touch
`stripe_lifetime_payment` or `admin_grant` sources: whatever entitlements
remain survive the cancel, and survive "Keep my account" too. A kept
account's billing is settled refresh-only, fenced by `billing_version`, and
the deletion panel lists any kept account whose settlement is unfinished. The
retired soft delete cancelled only `active`/`trialing` rows and swallowed a
Stripe failure; its reinstatement path re-verified the retained sources.

## Credits

**What a person reads is Hypium** (Q44; Phase 17 plan 2, increment 1): "Hypium"
as a mass noun, "Hy" after a number, "Hypium pack". This section, the code and
the data keep the internal name *credit* (`credit_ledger`, `credit_purchases`,
the ledger kinds, `/me/credits`, the Stripe metadata keys). The words live in
`lib/api-zod/src/creditLedger.ts` (`HYPIUM`, `HY`, `hy(n)`, `HYPIUM_PACK`),
re-exported for the site by `artifacts/overhype-me/src/lib/creditWord.ts`;
`scripts/check-currency-word.mjs` fails the build on "credit" in text a person
reads, save the named non-currency senses.

Launch Phase 7 (plan `docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md` §1, approved
by David 2026-11-25; increment 1, Issue #1295). **Credits are not an
entitlement and never touch `membership_tier`**: an account's credits pay for
AI pictures, and its tier decides its perks. Neither is read to decide the
other, save that a paid membership invoice will grant credits (increment 5).

- **One table, append-only.** `credit_ledger` (migration 0172) holds one row
  per change; the balance is the sum of an account's rows. A trigger refuses
  every UPDATE and DELETE, except the cascade from an account's deletion (its
  rows go, with the rest of its payment history). `actor_id` has no foreign
  key, so an admin's own deletion touches no row; `actor_label` is what is
  shown.
- **Lots.** A grant row is a lot (`lot_id` null, positive credits). A row
  that draws on a lot or restores one names it, so a lot's unspent count is
  its credits plus the rows naming it. A debit draws on the oldest lots first.
- **Exactly once.** `(kind, ref, lot)` is unique, so a retried webhook, job
  or admin click is a no-op, never a second row.
- **One writer in application code:** `artifacts/api-server/src/lib/credits/`.
  `scripts/check-credit-ledger-writer.mjs` (CI) refuses a write anywhere else.
- **The free credit is the database's write**, not the application's: an
  AFTER INSERT OR UPDATE trigger on `users` grants one credit the first time
  `email_verified_at` is set, so every way an account becomes verified (email
  link, email change, a provider that vouches for the address, an admin's
  "verify email") grants it, and a second verification finds it already
  there. Accounts verified before 0172 were granted by its backfill,
  suspended ones included (a suspended account cannot spend).
- **An admin adjustment** (`POST /admin/users/:id/credits`, the Users page's
  Credits panel) carries a whole number, a required note and the admin's own
  request id; the row records the admin's label. A debit never takes the
  balance below zero. A balance goes negative only when a refund or dispute
  reverses credits already spent (David, Q4: 1; increments 4 and 5).
- **The member's statement** (Issue #1461, `PLAN_MEMBER_CREDIT_HISTORY.md`):
  `GET /me/credits?limit=N` feeds the Profile page's Credits card from
  `artifacts/api-server/src/lib/credits/statement.ts`, derived from the ledger and never stored. A
  picture's spend and return are one line at the request; the four
  `deficit_*` kinds are not lines (each repayment is a zero-sum pair, so the
  running sum still ends at the balance); "balance after" is the running sum
  of the lines as shown (David, Q6: 1), so an earlier line's balance can shift
  when a failed picture's credit comes back. Balance and lines come from one
  SQL statement, and the card replaces rather than appends ("Show more" asks
  for N+10, with no ceiling), so what it shows always reconciles. Only
  member-safe fields leave the server: never a ref (a pack's is a payment
  id), note, actor or lot. The card re-reads every 30 seconds while on screen,
  because a membership's credits arrive with the `invoice.paid` webhook, after
  the checkout confirmation. Every line's words come from one function,
  `creditLineWords` in `@workspace/api-zod`, over the line's kind and the
  facts recorded when it happened (Issue #1921, migration 0235): a
  purchase's `membership_period` (month, year, or `mixed` when the lines
  deciding its grant bill different periods) and `pack_count`, written at
  grant, and a `credit_movement_causes` row beside each `reversal` and
  `reversal_release`, written by the reconciliation from what changed
  between the stored reading and the new one. `artifacts/api-server/src/lib/credits/lineFacts.ts`
  reads them in one batch for the statement (before its filter, so search
  matches the words shown), the Activity feed (when read) and the admin
  view. The words' maps are total over the ledger kinds, the purchase kinds,
  the plans and the causes, each asserted at compile time equal to the
  database's, so nothing sellable builds without its words; the price-list
  test in `creditHistoryWords.test.ts` checks every sellable offer reads
  specifically. Older rows are filled daily by `artifacts/api-server/src/lib/credits/historyFill.ts`
  (task `credit_history_fill`): packs as one, periods from the original
  invoice, causes only where the complete refund and dispute records allow
  one; the rest keep the plan-not-known and neutral words (Q9, Q7).
  An AI Image's line reads "You generated an AI Image" and links to
  its own page, `/i/:slug`, only when its owner could open that page — the
  member's own AI Image for that exact attempt, live and of a live fact
  (`overhypeOpenableByOwner` in
  `artifacts/api-server/src/lib/overhypeVisibility.ts`, the SQL form of what
  `itemAccess` answers an owner); otherwise it shows no link and never falls
  back to the fact (Issue #1491, Q8: 1).
- **Credits follow the Stripe mode** (launch Phase 10, increment 2; plan
  `PLAN_PHASE10_MEMBERSHIP_MONEY.md` section B). A lot paid for in one mode,
  and every row that names it, is invisible in the other; every other row is
  visible in both, so the free credit and admin adjustments count in both and
  a neutral credit used in one mode is used in both. A lot's mode is its
  purchase's `credit_purchases.livemode` through `lot_id` — no copy on the
  ledger, nothing written at a switch, so a switch back restores the earlier
  view exactly. One SQL rule, `visibleInMode` in
  `artifacts/api-server/src/lib/credits/mode.ts`, binds the balance, spend
  selection, admin debits, refund and dispute reversals, deficit settlement
  and its release, the member's statement, the admin Credits panel and what
  deletion loses. **Settlement runs only among the lots the active mode
  shows**: a hidden debt is neither collected nor paid while hidden, and a
  debt outstanding at a switch waits, frozen, in its own mode (its purchase's
  later events reach only that mode's endpoint). A picture's credit returned
  after a switch goes back to the lot it came from, and so to that lot's mode.
  When the mode hides one half of a repayment pair (a free credit that
  covered a test-mode debt, seen in live), the statement shows the visible
  half as its own line (`CREDIT_COVER_LINE_KINDS`: "Moved to cover a balance
  below zero", and its return), so the lines still end at the balance shown.
  The mode is read strictly (`readStripeLiveModeStrict`), never through
  `isLiveMode()`, which answers "test" for a failed read: an unreadable mode
  refuses a spend or an adjustment (`CreditModeUnreadableError`; the picture
  route answers 503 "temporarily unavailable") and is never guessed. The
  suggested refund on the admin
  Refunds page is per purchase, from that lot's own rows, so it reads the same
  in either mode.

- **The monthly redo** (Phase 17 plan 2, section C; increment 3, migration
  0236). A Legendary member, admin-granted and lifetime included (Q64: 2),
  returns one AI Image delivered in the current *membership month* for 1 Hy;
  the AI Image stays (Q69: 2). The month runs from `users.legendary_since`,
  the start of the uninterrupted Legendary membership (Q66: 2), which only
  `recomputeMembership` writes (`legendarySinceAfter`): kept while Legendary
  holds, grace included; cleared on any loss, a horizon already passed
  counting as one; set anew on the next gain. Month k begins on the start's
  day of the month, clamped to a shorter month's last day, at midnight UTC.
  The grant is a `redo_grant` lot whose ref is
  `redo:<user>:<start ISO>:<month index>`, so `(kind, ref, lot)` makes it
  once a month and a rejoin starts fresh; `UQ_credit_ledger_redo_request`
  makes a retry with the same request id answer the original success. The lot
  stores its funding (`lot_paid`, from the sources that qualify at the grant:
  a bought source is paid, an admin grant unpaid) and its Stripe mode
  (`lot_livemode`, null when neutral); `visibleInMode` reads that column for
  a lot with no purchase. `settleDeficits` runs after it, so a redo repays a
  deficit. Refusals, in order: not found, suspended, not Legendary, used,
  made before this month. A Legendary member with no recorded start (the
  deploy window before 0236's initialisation reached them) has it recorded at
  their first try, so an earlier picture is refused as *before this month*.
  Routes: `POST /ai-images/:slug/redo` (owner only; 409 `REDO_REFUSED` with
  the reason and the next date); the owner's `GET /ai-images/:slug` carries
  `redo`; `GET /users/me/ai-images?imageType=member_picture` carries
  `redoSince` for the Library tile; `GET /stripe/subscription` carries
  `redo` for the Profile. Rule: `artifacts/api-server/src/lib/credits/redo.ts`.
- **Members-only looks** (Phase 17 plan 3, increment 2, L1-L4; Q80: 3;
  migration 0237). `look_styles.members_only` (default true, so a new look is
  locked until opened) marks the five styled looks; photoreal is open. A
  member picks one with the grid feature `styled_looks` (Legendary, admin), or
  for the picture whose spend draws their `free_grant` lot, the one definition
  of "free picture" (a redo Hy, a bought Hy and an admin grant are not). The
  decision is made in `buildAndEnqueueImagePromptAttempt`'s account-locked
  transaction, on the kind of lot `spendPictureCredit` actually drew, so two
  requests cannot both ride one free Hy; a refusal rolls the admission back.
  The command refuses early, before the photo check, with the same predicate
  the picker reads (`artifacts/api-server/src/lib/memberPictures/membersOnly.ts`, `mayUseMembersOnly`), after both
  replay checks. The entitlement is read once at admission (the route's
  `mayUseStyledLooks`), so a picture in flight finishes if membership ends,
  and a picture already made in a look stays. Refusal: 403
  `look_members_only` with its member words. `GET
  /facts/:factId/picture-options` carries `looks: { locked,
  freePictureOpensLooks }`; the picker never derives a lock from the tier.
- **Virtual outfits** (Issue #2281; `docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md`;
  migration 0252) follow members-only looks exactly, under their own grid
  feature, `virtual_outfits` (Legendary, admin). The rule both share is one
  function, `mayUseMembersOnly`
  (`artifacts/api-server/src/lib/memberPictures/membersOnly.ts`): the
  entitlement, or the picture the member's free Hy pays for. It is asked by
  the picture options (`outfitAccess: { locked, freePictureOpensOutfits }`),
  by the command before the photo is sent anywhere, and by the spend on the
  lot actually drawn. Refusal: 403 `outfit_members_only`, which the page
  answers with the offer naming the outfit. The entitlement is read once at
  admission (`mayWearOutfits`) and is not part of the request's fingerprint,
  so a resend after membership ends returns the same picture. The outfits are
  a list in code (`memberPictures/outfits.ts`), shown to everyone.
- **The free Hy's taste, offered again** (Issue #2429;
  `docs/plans/PLAN_FREE_TASTE.md`). `GET /overhypes/:slug` carries
  `freeTaste: { looks, outfits }` for the maker alone, when they lack
  Legendary and their free Hy paid for its AI Image: the members-only looks
  and one outfit of each type they have not used in any AI Image they were
  given, deleted ones included. The Hy is read from the spend's own lot
  (`lotIsFree`), never `fundingOfPicture`, whose "unpaid" also holds admin and
  redo Hy. It grants nothing, and a missing link or an error is no offer
  (`artifacts/api-server/src/lib/memberPictures/freeTaste.ts`).
- **A broken picture** (section D) is not the redo: one that never arrived is
  returned automatically; one that arrived unusable reaches support through
  "Something wrong with this picture?", which opens the contact form with the
  bug category and the AI Image's link, and support adds 1 Hy by an admin
  adjustment after review.

## The admin surfaces are entitlements, not fake payments or a tier field

**Comping a membership writes an `admin_grant` entitlement** — actor, reason,
timestamp, revocation semantics — never a tier and never a synthesized payment.
Before PR #287, a comp was a *fake purchase*: `stripeCustomerId: "admin_grant"`,
a fabricated payment-intent id, `amount: 0`. Anyone reading payment records —
including an operator reconciling revenue — couldn't tell a comp from a real
sale. At most one **active** admin grant per user (a partial unique index), so
two concurrent grants can't leave a second qualifying row behind a later
revoke. **Revoking mutates the grant row in place** (`writeAdminRevocation`
sets `lifecycleStatus: "revoked"` plus who/when/why on the same row) — it is
never deleted, but it is not append-only either; the row transitions
active → revoked rather than being superseded by a new row.
`membership_history` is the append-only record of that transition — nothing
ever removes a history row except the account deletion purge, where the
user's whole trail goes with the user, in the same transaction that deletes
the user row.

**There is no membership-tier dropdown on editing an existing user in Admin →
Users.** Setting a tier by hand is exactly what this model removes for that
surface: the next recompute would silently overwrite it. `PATCH
/admin/users/:id` doesn't accept `membershipTier` for that reason. Comping
Legendary is the Billing tab's Grant, which writes an `admin_grant` (see the
source-type table above).

**Reinstating a deactivated user is retired** (launch Phase 5, PR #837),
and with it the only admin action that forced a re-verification of every
Stripe-backed source. A missed cancellation or refund is now repaired by the
daily check against Stripe, and by **Repair from Stripe** on admin Billing
(*The daily check against Stripe*, below).
`loadSourceStateVersions` in `membershipSources.ts` — the per-source
committed-version comparison it used, not a sequence watermark (see the
known-failure-patterns entry on why the watermark version was wrong) — is
still exported.

## The daily check against Stripe

**Why it exists.** Every event this system receives is authoritative, fenced
and idempotent, but an event Stripe never delivers across its whole retry
window used to be found by nobody, and in the direction that costs money
(access kept after a cancel, refund or lost dispute) nothing on the admin
surface could correct it. David made the remedy automatic, with no person in
the loop (`decisions.md`, 2026-12-03, overriding the 2026-07-30 deferral).

**What a run does** (`artifacts/api-server/src/lib/stripeCheck/run.ts`), as a leased job on the job
lanes, started daily by the `stripe_check` recurring task or by **Check now**:

1. **Check, writing nothing** (`compare.ts`). Both directions, in the active
   mode. *Ours → Stripe*: every Stripe-backed source and credit purchase is
   re-read through the webhook's own preparers and compared with what a
   repair would write. *Stripe → ours*: every subscription of ours, each of
   its paid invoices' credit grants, each dispute on a membership payment,
   and every completed checkout of ours since the discovery mark must have
   its local record. Enumerating from Stripe is what finds a payer with no
   local row, the case that made the 2026-07-30 design hard.
2. **Repair** each repairable finding from Stripe's current answer
   (`repair.ts`): the same preparers and appliers the webhook runs, under the
   same leases and fencing, in one transaction per repair, so a finding and
   its repair cannot disagree. The standard is the effect the missed events
   would have had, taken together, as Stripe stands now, including the
   notices they would send. One failure does not stop the others.
3. **Replay** each missed event that is now safe to replay, through the admin
   replay path, except one about an object whose repair was held, failed or
   refused.
4. **Record and escalate** what remains on the worklist
   (`stripe_check_items`, migration 0205).

**The rules a run keeps:**

- **Only a complete read changes anything.** A truncated list, an object that
  could not be read or Stripe being unavailable repairs nothing, resolves
  nothing and leaves the coverage mark (`stripe_check_coverage`) where it
  was; such a run is retried within the hour. So an interruption of any
  length is covered by the next complete run, never lost behind a fixed
  lookback.
- **A change still being delivered is not a finding.** An object with a
  Stripe event in the last 15 minutes is left out of that run.
- **The brake on removals** (Q5: 1). Restorations and grants apply without
  limit. A repair that ends access or takes credits back applies only while
  the members such repairs reach in one run stay at or under the Settings row
  `stripe_check_removal_brake` (5; migration 0210); above it none applies,
  each is listed as held, and the run alerts. Whether a repair removes is
  measured in a rolled-back pass, not predicted from the finding.
- **Stripe's "no such object"** for something our records name is an
  `unverifiable` item for a person, and the run still completes (PR #1568).
  For a membership subscription or lifetime payment, that person settles it
  with **End this record** (*An admin ending*, above; Issue #1820).
- **An item stays open until a complete run reads its object and finds
  nothing wrong.** One push per newly found item, none for re-observing.
- **It answers to the health check.** While any item is open, or the check
  stops completing, the payments part of the combined health check is
  unhealthy and pages; it pages again on recovery.

**Where an admin sees it.** Admin → Billing, *Check against Stripe — test mode* (or *live mode*):
the last run, what it repaired, each remaining item in words with what to do,
**Check now**, and **Repair from Stripe** per item (admin-only, 20 a minute per
admin). The admin dashboard's "Needs you" list carries the open items and the
week's automatic repairs. Every repair and finished run is in `admin_actions`,
under the automatic actor or the admin.

**Known gap.** A run stopped mid-repair can still finish its one in-flight
repair after the stop, and that repair is missing from the run's summary
(Issue #1590; it is still in `admin_actions`).

## A purchase ends where it began

`docs/plans/PLAN_UPGRADE_RETURN.md`; the rule is in [`decisions.md`](./decisions.md), 2026-12-22.
`src/lib/pricingRoute.ts` in the web app is the one place a Pricing or checkout address is written
(`scripts/check-pricing-route.mjs` fails one written elsewhere). Each carries `from`, the page the
member was on, which is checked as a same-site place when it is written and again when it is used.
Pricing, checkout and the sign-in pages are never places to return to, and a fragment is kept only
where it names a section, because some fragments carry one-use tokens. Pricing opened on its own has
no `from`, and ends as it always did: a membership on Profile, a pack on Pricing.

- **A bank's own page** is given the price and attempt only. The browser keeps `from` against the
  account and the attempt (`src/lib/purchaseMemory.ts`), so another tab finds it, and nobody else does.
- **After a verified purchase**, whatever the destination, `useAfterPurchase` counts the upgrade once
  and reads the account, the balance and the AI Image page's options again before returning.
- **A membership's Hypium** is granted by the paid-invoice webhook alone, before or after the
  confirmation. `GET /stripe/checkout/attempt` answers `hypium: "arrived" | "outstanding"` for a paid
  membership, read from the grant recorded under that purchase's invoice, never from the balance. It is
  absent when nothing is due or the grant could not be read, and the page never takes that as
  outstanding. While it is outstanding the AI Image page says so and offers nothing more to buy.

### What was bought is celebrated there

A purchase this browser started, and the server verified, is celebrated over the page it ends on
(`docs/plans/PLAN_PURCHASE_CELEBRATION.md`; `artifacts/overhype-me/src/components/checkout/celebration/`). It is
decoration on a finished purchase: it grants nothing, and nothing about the return waits for it.

- **The server says what may be celebrated.** `POST /stripe/checkout/confirm` adds a read-only `celebrate`
  (kind, session, exact Hy, and a membership's period). For a membership it is there only when this very session was
  paid and its own subscription is active, because an account can read as Legendary for another reason.
- **Once, and only here.** The fresh attempt id a Buy press makes is kept in the browser's IndexedDB (`earned.ts`).
  Spending it and taking the account's next turn among the five are one transaction, so reloads, other tabs and old
  checkout addresses never bring one back. A browser that did not start the purchase, or keeps nothing, shows the short
  message instead (David, Q10: 1).
- **The short message** ("You're Legendary.", "10 Hy added...") is also what a buyer sees after leaving a celebration
  early, or when its code does not arrive within a second.
- **A question for the buyer comes first.** A celebration covers the page and any window on it, so whatever has to ask
  something while one is up, or on its way, calls `giveWay()` (`present.ts`), as Profile's unsaved-changes guard does.

### What was being done comes back too

- **The two making pages' unfinished work:** [`overhype-studio.md`](./overhype-studio.md).
- **Words being written** are kept for a day under the account writing them (`src/lib/writing.ts`, `use-writing.ts`):
  facts and comments in the browser, everything private (support, reports, counter-notices, Profile's fields) in its own tab
  (Q1: 1). They are saved as they are typed and again on leaving. Written signed out, they follow the writer only through a
  sign-in that leads back to the same page, until they leave that page. There they open in place of an unfinished one the
  account already had, which comes back once the newer is sent, within its own day. A second tab that a purchase finishes in is told which tab holds the
  writing, never what it says, and "Check your email" asks for the first tab to be kept open. No password or
  challenge is kept. A counter-notice's one-use token is held on its own, in the
  tab only, while the member is on the way through Pricing, a checkout or a sign-in; on any other page it is gone
  (`use-held-link-token.ts`).
- **Each fact has one unsent comment,** whether it is opened from a card or on the fact's page, and the page draws one box
  for it. The fact page is built afresh for each fact, so going straight between two carries nothing across.
- **A comment opened from a card** opens again on that card; on the Facts page its fact comes first when the list no longer
  holds it (`src/contexts/leftCard.ts`).
- **A photo today's upload limit refused** is kept with its framing in the browser's on-device database
  (`src/lib/refusedPhotos.ts`), per account, form and tab (a tab with none of its own is offered the newest), until it uploads, another is chosen, a day passes or the member signs
  out. It is never tried by itself. Set-up's photo step comes back through `photo=waiting` in its address.
- **Leaving for Pricing** (`src/lib/leavingWork.ts`) saves everything open first and asks before anything the device
  refuses to keep is lost. Profile's own question then covers only a typed password.
- **An open page belongs to the last account known on it.** Another account found signed in, from another tab, is never
  published there: the auth provider loads the page afresh, and each form saves its last words as the first account's as it
  goes. A session that lapses changes nothing: the words stay, and are kept as that account's (`use-writer.ts`). Where
  nobody was signed in, words on an open page become whoever signs in's.
- **What is sent or thrown away takes only itself.** Two tabs on one comment or fact each get their own words back.
- **Signing out** removes all of it, for every account in the browser (`useForgetThisBrowser`). Keeping stops first, for
  good, so nothing waiting puts any of it back, and the browser's other tabs are told to do the same
  (`src/lib/keeping.ts`).

## A second membership is refused at checkout

Launch Phase 10, increment 3. `POST /stripe/checkout` asks Stripe, not our rows, whether the customer
holds a subscription that can still bill (`holdsBillableMembershipSubscription`,
`BILLABLE_SUBSCRIPTION_STATUSES`), and answers 409
`membership_already_active`; the client shows "You already have a membership."
with Manage billing. A lifetime or admin-granted member with no subscription
may still subscribe. Two checkouts opened at the same moment can both complete
at Stripe; that is not prevented, and the daily check reports the member as
`two_billable_subscriptions` for an admin to cancel one (approved plan,
section D). Recorded gap: the check reads only the first page of a
subscription's line items (Issue #1540).

## A lifetime member manages a subscription they also hold

Issue #1870 (David, 2026-12-13, Q2: 1; plan `PLAN_LIFETIME_SUB_CONTROLS.md`).
A qualifying lifetime source (`stripe_lifetime_payment` or `admin_grant`) no
longer refuses the member actions by itself. Cancel, reactivate,
switch-preview and switch-plan resolve their target through
`resolveRequestedTarget` (`routes/stripe.ts`): `getMutationTarget` stays the
authority, and only when it finds no qualifying subscription does a lifetime
member get the lifetime refusal text ("Legendary for Life members do not have a
recurring subscription to …"); anyone else gets "No active subscription found".

- **`GET /stripe/subscription` returns `subscriptionQualifies`**, the
  selector's own `qualifies` from the same snapshot as `isLifetime`. Beside a
  lifetime the tier cannot tell a live subscription from the retained,
  ended one the selector falls back to for display, so the card shows a
  lifetime member the subscription and its controls only when it is true.
- **Every action names the subscription the card showed** (`subscriptionId`,
  in the body, or the query for the preview), and a cancel names the lifetime
  assurance its dialog showed (`lifetimeAssured`, required). A mismatch with
  the live target or the live lifetime answer is `target_changed` (409), with
  nothing sent to Stripe. The card captures both when a dialog opens and
  discards the dialog (and a switch's preview) when a read changes either.
- **The eligibility is a plain subscriber's, including its gap.** A
  subscription a dispute has disqualified can still cycle at Stripe and gets no
  controls on anyone's card; recorded as next work for every member.
- **Hypium:** lifetime and admin grants bring none (Phase 7 Q6); a lifetime
  member's subscription invoices do, and cancelling stops future grants and
  removes nothing. The cancel wording says so.

## Known, accepted gaps

Both are now closed, and kept here struck through so a fresh reader finds what
replaced them without archaeology:

1. ~~**No repair for an event Stripe never successfully delivers — and not
   every delivered event type is modeled.**~~ Closed by launch Phase 10
   (Issue #1494). An event type `prepareDomainEvent` does not handle is
   recorded as **ignored**, never as processed (increment 3). A modeled event
   that never lands is found and repaired by the daily check against Stripe
   (*The daily check against Stripe*, above; increments 4a and 4b), which
   enumerates from Stripe, so a first purchase that left no local row is
   found too. What remains is narrower. Among what waits for an admin: a
   removal over the brake, an object with no establishable owner, a record
   naming an object the Stripe account does not have, a member holding two
   billable membership subscriptions (`two_billable_subscriptions`, cancelled
   in Stripe's dashboard), and a repair that failed or was refused. They are
   on the Billing panel and the health check until one acts.
2. ~~**Entitlement sources don't record which Stripe mode created them.**~~
   Closed 2026-11-23 (#454): each provider-backed source stores the
   `livemode` of the Stripe object it was verified from, and
   `loadSourceSnapshots` leaves out a source whose `livemode` doesn't match
   `stripe_live_mode`. Because the stored tier only moves when a user is
   recomputed, **saving the mode recomputes every user who holds a
   Stripe-backed source** (`recomputeMembershipsForModeChange`, awaited by the
   `stripe_live_mode` branch of `PATCH /admin/config/:key`; a failure answers
   500 and saving the mode again retries it), so a test-mode membership stops
   granting Legendary at the switch, in either direction, while an admin grant
   or a source of the new mode keeps it. Rows that predate the column were
   marked test mode (migration 0161, David's launch-plan call); on a database
   already in live mode, saving the mode once after the migration applies it.
   A null `livemode` (an admin grant, or a row written outside the verified
   paths) is not filtered. A purchase already mid-write when the mode is
   switched can finish under the old mode after its user was recomputed; saving
   the mode again repairs it.
   Credits bought in the other mode are left out the same way, by reading the
   purchase's mode, with nothing to recompute (*Credits*, above; launch Phase
   10, increment 2). **The dev app never uses live mode**: outside the
   published deployment (`isPublishedDeployment`, `REPLIT_DEPLOYMENT === "1"`;
   never `NODE_ENV`) `stripeClient.ts` hands out no live-mode credential on the
   real driver, so no live client or sync is ever built there, and the mode
   toggle answers `LIVE_STRIPE_REFUSED_OUTSIDE_PUBLISHED` (Issue #1234, Q3: 1).
   The fake driver is unaffected, and a test can have it answer as a
   live-mode account (`__setFakeLiveModeForTests`), which is how the switch is
   proven in CI in both directions (`phase10.modeSwitch.test.ts`).

The **grace sweep** (`membershipGraceSweep.ts`, hourly by default —
`grace_sweep_interval_seconds`, operator-configurable) was never a mitigation
for either gap — it converges the *stored* `membership_tier` toward what
`effectiveTierExpr` already enforces on every read. If the sweep died
entirely, nobody would keep access past their deadline; only the stored
column's accuracy would drift, which is why it's safe to let it fail loudly
rather than building a guarantee on top of a background job's health.

## Not an entitlement: "May make test purchases" (Issue #1604)

While Stripe is in test mode, the two purchase starts (`POST /stripe/checkout`,
`POST /stripe/credit-pack/checkout`) admit only an account whose "May make
test purchases" switch is on. That switch is a plain **account permission**,
`users.may_test_purchase`, which an admin sets in Admin → Users. It is never a
membership source and never an input to tier, role, entitlement or credits.
`null` means no admin has chosen, and the effective value is then whether the
account is really an admin (`isRealAdminRow`). The gate reads the mode
returned with the client (`getVerifiedStripeClient`). In live mode it does
nothing. Confirmation, webhooks, refunds and disputes are not gated.
`artifacts/api-server/src/lib/testPurchasePermission.ts`; the 2026-12-04 entry in
[`decisions.md`](./decisions.md).
