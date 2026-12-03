# Launch Phase 10 — Membership and money

Workstream: Issue #1494. Parent: Issue #628. Tier: sensitive (payments).

## Summary for David

1. **Problem.** Payments work when Stripe's messages arrive. When one never
   arrives, nothing notices: a cancelled or refunded member can keep access,
   a payer can be left without it, and nothing finds or fixes either.
   Separately, credits bought with test cards would still be spendable after
   the site switches to real payments, and a member can buy a second
   subscription by accident.
2. **What you get.**
   - **An automatic daily check against Stripe, with nobody starting it.**
     It reads Stripe, compares it with our records, and **fixes what it
     finds by itself**: access that should have ended is ended, access that
     should exist is restored, a payment we never recorded is recorded,
     credits are granted or taken back to match what was paid or refunded.
   - **You hear from it only when it needs you.** Anything it cannot fix (a
     member with two subscriptions, a payment whose owner it cannot
     identify, a repair that failed, a check it could not complete) raises
     an alert to your phone when it is first found, and stays listed until
     a later check confirms it is resolved; it cannot drop off the list by
     getting old. While anything is waiting, or if the check itself stops
     running, payments show as unhealthy on the same health check that
     already pages you when the site is in trouble, and you are told when it
     recovers. That page's wording is the generic one you accepted for the
     health check; the detail is on admin Billing. Because that health
     check is one combined check, an item left waiting keeps it red, and a
     second, unrelated problem in that time would not page you again.
   - A **Check against Stripe** panel on the admin Billing page shows the
     last run, what it fixed, and anything waiting on you, each with what to
     do. It also has **Check now** and a per-row **Repair from Stripe**, for
     when you want them; neither is ever required.
   - **Payment issues on the admin dashboard** (David, 2026-12-03): what is
     waiting on you sits in the dashboard's "Needs you" list, and what the
     check found and fixed by itself in recent days is shown there too, so
     you see that it is working without opening Billing. The dashboard is
     being rebuilt by Phase 13; whichever of the two lands second wires
     them together.
   - The Missed Stripe events panel says which mode it is listing, and the
     admin History shows each replay's and each automatic repair's event
     and outcome.
   - Credits and memberships bought in test mode stop counting the moment the
     site is switched to live, and count again if it is switched back.
   - A member with a subscription who tries to subscribe again is sent to
     "Manage billing" instead of a second checkout.
   - The dev app refuses to switch to live payments.
   - Stripe messages we do not act on are recorded as "ignored", so the
     webhook log no longer reads as if they were handled.
   - "Manage billing" no longer gets blocked as a pop-up (its own small fix).
   - Proof, run automatically on every change, that failed payments, cancels,
     refunds, disputes, repeated and out-of-order messages, and a crash
     mid-processing all leave the right access and credits.
   - It is built in five steps, each released on its own: the automatic
     proof; test-versus-live for credits and the dev app; the second-checkout
     refusal and ignored messages; the automatic check with its panel; then
     the real-Stripe evidence and close-out.
3. **What it leaves out.** Upgrade-modal wording, and the live-payment
   checks of Phase 20.
4. **Questions for David.**
   - **Q5 — answered 1 (David, 2026-12-03).** If one run would remove
     access or credits from more than five members, all those removals are
     held and you are alerted to confirm them; repairs that only restore
     access or grant credits continue. Five is a setting.
5. **How you'll check it.** I run the real-Stripe evidence myself on the
   dev app (test cards: a failed renewal, a cancel, a refund, a dispute,
   and two changes made while Stripe's messages are cut off, then the
   automatic check finding and fixing both). Your part is judgement: I
   leave one thing it cannot fix waiting on the dev app; you tell me
   whether the alert that reached you and the row on the panel are clear
   enough to act on, and whether the "you already have a membership"
   message reads right.
6. **Costs and risks that are yours.** No paid AI runs.
   - **The check changes members' access and credits with no person
     approving each change.** It can only do what a delivered Stripe
     message would have done, from what Stripe itself says at that moment,
     and every change is in the admin History. Most mistaken changes would
     be put right by the next correct run; one would not: a membership
     ended as a lost dispute stays ended by design, and putting that right
     would take a grant from you.
   - At the switch to live, every credit and membership bought with test
     cards on the live site stops counting, yours and any tester's. Free
     credits and credits you granted as admin are unaffected, except that
     one already used up (on a picture, or to cover a test refund) stays
     used.
   - A repair has the effect the lost message would have had, including
     any email it would have sent.
   - This reverses the launch plan's "run by the operator, weekly" line and
     the 2026-07-30 deferral of the automatic job, on your instruction of
     2026-12-03.
   - One small database change (a new table for the check's own list of
     waiting items), reviewed as a migration.
   - Two settings are still yours and outside the build: turning off
     Replit's "Sync Stripe live account with Stripe sandbox" toggle, and
     confirming the repository's CI settings hold no Stripe secret.

## Problem

Every Stripe event the product receives is authoritative, fenced and
idempotent. Nothing discovers a discrepancy no event announced: a webhook
Stripe never delivers across its whole retry window leaves the entitlement
or the credit balance as it was. The admin surface can restore access (an
admin grant) but cannot end access Stripe says is over. The Missed Stripe
events panel (Issue #1244) replays an event Stripe still lists as
undelivered; it compares events, not state, sees seven days, and cannot help
once the event has aged out or when state differs with no event missing.

Three smaller defects sit in the same area: the credit balance sums every
ledger row whatever Stripe mode paid for it; `POST /stripe/checkout` checks
the price and never whether the buyer already holds a billable subscription;
and an event type with no handler is audited as `processed`.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md` §3, Phase 10, as amended by its
2026-11-25 pointer, and its hardening line for Phase 10. This phase makes
true: every way of getting paid access is correct in both Stripe modes, the
adverse-event behaviour is proven in test mode, and the operator has a
repair path, in both directions, that he runs from a screen.

## Product Intent

1. An **automated check against Stripe** (David, 2026-12-03: "Requiring a
   human in the loop for this is unacceptable. This must be an automated
   check with escalation if something can't be fixed automatically."). On a
   schedule, with nobody starting it, it reads Stripe over a time window,
   compares with our records, finds every mismatch (access kept that should
   have ended, access lost that should exist, a payer with no local record),
   repairs each one it can by re-reading the payment from Stripe, and
   escalates to the operator what it cannot. Admin Billing shows the result
   and the escalated items.
2. **Adverse events proven in test mode**: failed payment, cancel, refund,
   dispute, duplicate and out-of-order events, interrupted processing — in CI
   on the Stripe fake (its event channel, Issue #695), plus one real sandbox
   pass with the repair path demonstrated.
3. **Test purchases grant nothing after the switch to live**: memberships
   (built in #454; proof owed) and credits (to build).
4. **Checkout refuses a member who already has an active subscription** and
   sends them to the billing portal.
5. **Unhandled Stripe events are logged as ignored**, not as processed.
6. **Small checks**: tier list and Stripe tagging additive for a later
   Legendary Pro; no unused Stripe secret in CI settings.
7. **The dev app refuses live Stripe mode** (Q3: 1; Issue #1234).
8. **The three "- Test" live products archived, the Replit sandbox-to-live
   sync turned off** (Q4: 1; Issue #1235). Operator action.
10. **Payment issues visible on the admin dashboard** (David, 2026-12-03,
   on approving the plan: "I also want visibility into issues that occurred
   on the dashboard which is currently being built in another session").
   The dashboard is launch Phase 13's (Issue #1507).
9. **Backlog**: Issue #1275 with item 1; Issue #1189 as its own bugfix PR;
   Issue #1232 closed as overtaken.

## Must Not Change

- `users.membership_tier` is written only by `recomputeMembership`;
  membership is derived from verified Stripe state.
- A repair trusts only what it re-reads from Stripe inside the trust
  boundary: identifiers in, never a caller-supplied object.
- No Stripe credential in CI, in any form.
- A missed event is replayed, never marked: only the processing transaction
  writes a `stripe_processed_events` row.
- A Stripe outage never takes the site down.
- The credit ledger stays append-only with one writer
  (`artifacts/api-server/src/lib/credits/`).
- The prepare/apply split: no network call inside a write transaction; the
  user row is locked before a source row.

## Settled Decisions

- Phase 7 plan Q3: 1 (2026-11-25): Phase 10 keeps test-versus-live proof,
  the reconciliation runbook and upgrade messaging; packs and membership
  credits are Phase 7's.
- Product strategy (2026-11-11): monthly or annual; lifetime is not sold.
- Migration 0161 (#454): sources predating `livemode` are test mode.
- **Override, David, 2026-12-03:** the 2026-07-30 deferral of the automated
  reconciliation job, and the launch plan's "operator-run, weekly" line, no
  longer hold; the automated check is this phase's. Claude had recommended
  the operator-run screen the launch plan named. To be recorded in
  `decisions.md` with the plan's commit, and the launch plan's Phase 10 text
  given a pointer.
- Launch plan S7: live configuration and the genuine-payment watch are
  Phase 20's.
- Q3: 1 and Q4: 1 (David, 2026-12-03).
- **Q5: 1 (David, 2026-12-03):** the brake on removals, five members per
  run, an admin setting.
- **Done at scope agreement (2026-12-03):** the three live "- Test" products
  are archived (`active: false`, read back from Stripe); Issue #1232 closed.
  The Replit toggle remains David's click.
- **Read on `main` at `22edc61`:** `creditBalance` (`credits/ledger.ts:32`)
  sums `credit_ledger` by user with no mode term; `credit_purchases` carries
  `livemode NOT NULL` and a unique `lot_id`. `membershipCheckoutRefusal`
  takes only the price. `prepareDomainEvent` ends in `default: break` and the
  event is then audited `processed`. `webhook audit.state` is a plain
  `varchar` with no constraint, so a new state needs no migration.
  `compareStripeEvents` already lists Stripe's events for the active mode
  and filters to supported types. No workflow file under `.github/workflows/`
  names a Stripe secret; the repository's Actions secrets list is not
  readable from a session (unable to verify: whether an unused Stripe secret
  is still stored; the repository's Settings → Secrets page would settle it).
- **Affected-surface inventory, credits by mode.** Class: every reader of an
  account's credit total or of a lot's unspent count. Oracle, to be run and
  recorded at the start of increment 2: `git grep -n "creditLedgerTable"
  -- artifacts lib` (the CI writer guard already confines writers to
  `lib/credits/`). The readers the plan knows of: `creditBalance`, `lotsWithRemaining`
  (spend selection, reversals, settlement), the statement (`statement.ts`)
  and the admin Users Credits panel. `budgetGate.ts` reads grants too and is
  deliberately left as it is (Proposed Design, B).
- **Now:** everything in Product Intent, the automated job included.
  **Next:** nothing. **Never here:** upgrade-modal copy (Issue #1483);
  Phase 20's live checks.
- **Ceremony:** full feature ceremony, payments specialist review on every
  increment; increment 4 carries one new table and the migration review.

## Source-of-Truth Analysis

- **Access:** `membership_entitlements` rows, derived into the tier. The
  check adds no second record of access: its findings are computed, shown
  and discarded.
- **Credits:** `credit_ledger`. A lot's Stripe mode is `credit_purchases
  .livemode` through `lot_id`; the ledger gains no copy of it.
- **What Stripe says:** retrieved in the request. The `stripe.*` mirror is
  never the comparison's source (it lags and can be stale;
  `membership-entitlements.md`, *The app database is read before the Stripe
  mirror*).
- **What is waiting, and how far the check has got:** a small table of the
  check's own (Data Model, below). It is a worklist — identifiers awaiting
  fresh verification — and never an authority for access or credits: every
  repair still re-reads Stripe, and nothing derives a tier or a balance
  from it. A run's summary is on its job record; every change a run made is
  an `admin_actions` row, like a replay's.

## Proposed Design

### A. The Stripe fake's event channel (Issue #695)

The fake holds payment state that changes: a checkout completes, an invoice
is paid or fails, a subscription cancels, a charge is refunded or disputed.
Each change produces the events Stripe would, and they reach the product
through the **real webhook route**, signature check included, never by
calling a handler directly. The fake also answers the list reads the check
(section E) needs. Phase 7's tests drive `processAuthenticEvent` against a
typed in-memory Stripe; those stay, and this adds the route-level channel
they did not need. **Provider state and delivered events are separate
things in the fake**: a change always alters what a retrieve returns, and
whether, when and in what order its event is delivered is the test's to
control. That separation is what lets a missed event, a late one and an
out-of-order pair be staged, and what the check (section E) is tested
against. The fake grows only what these journeys and the check's reads
call; it is not a general Stripe emulator.

The adverse-event matrix is then stated once, as outcomes, and run in CI:
for each of failed payment (into and out of grace, and past it), cancel
(immediate and at period end), full and partial refund (membership, legacy
lifetime, pack), dispute opened, won and lost, a duplicate delivery, an
out-of-order pair, and a throw between claim and commit followed by
redelivery — the resulting tier, `membership_valid_until`, credit balance
and history are the ones `membership-entitlements.md` specifies. A parity
check against real test-mode Stripe is the sandbox pass (section G), not a
CI job: CI holds no credential.

### B. Credits follow the Stripe mode

**Invariant: a lot paid for in one Stripe mode, and every ledger row that
names that lot, is invisible in the other mode; every other row is visible
in both.** One rule, with no exception by kind. A lot with no purchase
behind it (the free credit, an admin adjustment) is mode-neutral: it and
every row naming it appear in both views, so a neutral credit that has been
used — spent on a picture, or used to repay a debt — is used everywhere.
This is Astra's recommendation over the rule first drafted here, which
assigned a neutral lot's repayment to the debtor's mode and could show a
negative balance after a switch back (round 1, C2).

The readers and writers the rule binds: the balance, spend selection,
picture returns, refund and dispute reversals, deficit settlement and its
release, the member's statement, the admin Credits panel and the
suggested-refund figure. **The per-account spending backstop is not one of
them and does not change**: it compares every credit ever granted against
every cost on record (`budgetGate.ts`; decision of 2026-11-25), and
splitting only its allowance by mode would refuse a tester's first live
picture. A test lot cannot pay for a live picture because spend selection
never sees it; the backstop needs no mode.

Why the rule is closed, from how the ledger moves (`lots.ts`,
`reversals.ts`):

- A lot's remaining count is its credits plus the rows naming it; those
  rows share its visibility, so a lot is never seen half. A test pack of 30
  with 10 spent shows as 0 in live, never −10.
- Only a purchased lot can be in deficit: a deficit comes from a refund or
  dispute reversal, which exists only for a purchase, and an admin debit
  never takes a balance below zero. So no transfer ever pays *into* a
  neutral lot except the return of its own earlier repayment.
- **Settlement runs only among the lots the active mode shows**: a hidden
  lot's debt is neither collected nor paid while hidden, so a test debt is
  never repaid by a live lot and a live debt never by a test lot. A debt
  outstanding at the switch waits, frozen, in its own mode.
- A neutral lot's repayment to a moded debt stays on the neutral lot in
  both views; if that dispute is later won, the return of the repayment is
  also on the neutral lot and also visible in both. Value moves between a
  neutral lot and a moded lot only as a neutral credit being consumed or
  given back, never as test-funded credit becoming live credit.
- In each view the rows shown sum to the balance shown.
- **The member's statement still reconciles.** It leaves out the four
  deficit kinds because each repayment pair nets to zero; under this rule
  one half of a pair can be hidden (a neutral credit that repaid a test
  debt, seen in live). The statement then explains the visible half in
  plain words rather than omitting it, so its lines and running balance
  still end at the balance shown, keeping the member-history decisions
  (`PLAN_MEMBER_CREDIT_HISTORY.md`, Q2, Q4, Q6): bookkeeping stays hidden,
  every real change to the balance is explained, no payment id is shown.

Acceptance cases, each in both directions: a partly spent test purchase; a
test refund debt followed by a live purchase; a neutral credit that repaid
a test debt, then the switch, then another grant, then the dispute won; a
picture's credit returned after the switch.

No schema change for credits: a lot's mode is read through `credit_purchases.lot_id`
(unique, with `livemode NOT NULL`). Nothing is written at the switch, so
nothing has to be undone on a switch back, and the ledger stays
append-only. The free credit and admin adjustments are granted as today.

**A mode that cannot be read refuses the spend; it is never guessed.**
`isLiveMode()` answers "test" both for "stored as test" and "the lookup
threw", which on the live site would hide every real credit and surface
test ones; the credit readers use the strict read the account guard uses.

### C. The dev app refuses live mode (Issue #1234)

Outside the published deployment (`REPLIT_DEPLOYMENT` is `"1"` there and
nowhere else; `NODE_ENV` cannot say, since a dev build can set it to
`production` — `env.ts`), no live-mode Stripe client is ever constructed
against real Stripe, and the mode toggle refuses with a
sentence saying why. Enforced at the one construction site
(`stripeClient.ts`), so checkout, webhooks, the admin routes and a dev
database that already stores live mode are all covered; the toggle's
refusal is the usability layer. The fake driver is unaffected, and
that is how the mode switch is proven without a credential: the fake, today
test-mode only, can also answer as a live-mode account, so CI runs a
purchase in one mode, the switch, and the other mode's view, in both
directions. Phase 20 still owns verifying the real live account.

### D. Checkout refusal and ignored events

- `POST /stripe/checkout` (membership only; the credit pack checkout is
  untouched) refuses a buyer who holds one of this product's subscriptions
  that can still bill or resume billing (the same status set account
  deletion cancels: `active`, `trialing`, `past_due`, `unpaid`, `paused`,
  `incomplete`). **Stripe is asked, in the request**, for the buyer's
  customer: our own rows can lag a purchase by minutes, which is exactly
  when a second checkout happens, and the tier cannot answer it at all. A
  buyer with no Stripe customer yet has no subscription. If Stripe cannot
  be read the checkout fails as it does today; it never proceeds unchecked.
  The refusal answers with a code the client turns into "You already have a membership" and the
  Manage billing action. A lifetime or admin-granted member with no
  subscription may still subscribe (it is how they get monthly credits;
  Phase 7 Q6: 1). Two checkouts opened at once can still both complete at
  Stripe; that is not prevented, and section E reports a member with two
  billable subscriptions as a mismatch.
- An event whose type has no domain handler is **ignored, and says so
  everywhere it is reported**: the webhook audit row (`ignored_unhandled`,
  with the type), a replay's outcome and its admin History line, and the
  Missed Stripe events panel. "Handled" is one definition — the set of types
  `prepareDomainEvent` has a case for — read by processing, replay and the
  audit alike, never a second list. It stays distinct from a handled event
  whose verified outcome changes nothing, which is still `processed`. The
  event is still claimed once and still mirrored: the claim means "seen,
  once", the payment monitor expects it for every type the endpoint is
  subscribed to, and without it every ignored event would read as missed
  for ever. The replay tests that expect an unhandled type to be reported
  as processed change with this.
- Issue #1189 is a separate Tier B bugfix PR: the portal opens within the
  tap's activation.

### E. Check against Stripe

**What it compares**, for the active mode and the declared account, and
only for objects that are this product's (the account carries another
business's events; `isAppSubscription` and the pack metadata are the
existing tests):

1. *Ours → Stripe.* **Every** Stripe-backed entitlement source and
   **every** credit purchase of the active mode that we hold is re-read from
   Stripe through the existing verifiers, dispute and refund state included,
   and compared with what a repair would write — whatever its current state
   and whenever it was bought. Not only the ones that count today: a pack
   whose credits were all taken back by a dispute that Stripe has since
   decided in the member's favour, or a lifetime source held by an old
   dispute now won, is owed its benefit back, and no date filter on our
   side or Stripe's would find it (Stripe's dispute list filters on when a
   dispute was created, not when it closed). At Seed and Soft scale this is
   a bounded number of reads.
2. *Stripe → ours.* Every subscription of ours that Stripe holds and has
   not ended must have its local source. **Invoice credits are compared
   separately from access, across this product's subscriptions whatever
   their current status** (Stripe lists ended ones only when asked for
   every status): every qualifying paid invoice must have its credit
   grant, adjusted for its current refunds and disputes, whenever the
   invoice was created and whether or not the subscription has since
   ended. A renewal paid, its event lost, and the membership then
   cancelled still owes its credits; repairing that restores the credits
   and not the membership. And every
   completed checkout of ours created inside the window must have the
   source or purchase the webhook would have written. **The window measures
   one thing only: how far back to look for a completed checkout we have no
   record of.** Everything we do hold a record of, and every live
   subscription, is checked regardless of dates. This direction reads
   Stripe's objects, not its event history, which Stripe keeps for only 30
   days. Ownership has three cases, and they are kept apart:
   - *The owner is one of our accounts* and the record is missing: a
     finding, repairable.
   - *The owner was one of our accounts and has been deleted.* Account
     deletion purges the member's payment trail on purpose while Stripe
     keeps its financial records (the retention matrix), so every former
     subscriber's invoices would otherwise come back as missing for ever.
     Our own server writes the account's id onto each Stripe customer and
     checkout it creates (`routes/stripe.ts`); an object carrying such an
     id for which no account exists belongs to a deleted account. It is
     **not a finding**: nothing is recreated, nothing is repaired, nothing
     is listed, and the run's summary only counts how many it passed over.
     That id is used for this classification alone; it never grants
     anything, and binding a payment to a member stays the verifiers' job.
   - *No owner can be established*: the object is ours by its tag but
     carries no account id and its customer binds to nobody. A finding
     that needs another action.
   No retention of deleted members' payment records is introduced.

"Paid access" here is every paid benefit: monthly and annual membership,
the retained lifetime sources, credit packs, and the credits a membership
invoice grants. A repaired tier with its invoice credits still missing is
not a clean account.

**Findings**, each one object and one plain sentence, and each either
*repairable here* or *needs another action*, said on the row: access kept that
Stripe says ended; access missing that Stripe says is paid; a payment with
no local record; credits not granted for a paid invoice or pack; credits
not taken back for a refund or dispute; a member with two billable
subscriptions (reported, repaired in Stripe's dashboard, not here); an
object the check could not read. Each finding says whether a missed event
for that object is in Stripe's list ("explained") or not ("unexplained");
an unexplained one is repaired like any other, and is shown as such in
the run's result, since it means a state changed with no event we could
have replayed.

**"Clean" needs a complete read.** A truncated list, an unreadable object
or Stripe being unavailable makes the run *incomplete*, shown as such,
never as "no mismatches" — the rule the verifiers already keep
(`incomplete_enumeration`).

**The check writes nothing** to entitlements, credits or processed-event
claims. It computes what a repair would change with the same verification
the webhook uses, and releases what it held.

**Repair** takes an object id and its kind. The server re-reads the object
from Stripe with the verified client and runs the existing path for it
(`refreshSubscriptionSource`, `refreshLifetimePaymentSource`, the pack and
membership-credit prepare/apply pair, and the dispute path —
`refreshAllSourcesForUser` starts from local rows and does not re-read
disputes, so it is a component here, not the mechanism), under the same
leases and fencing. **The standard a repair is held to is the effect the
missed events would have had, taken together and as Stripe stands now**:
the same records, the same history rows, and whatever notice those events
send today (a cancellation sends none; the access-revoked
notice and the admin dispute notices are the ones that exist). The existing helpers do not each deliver that alone
— `refreshLifetimePaymentSource` cannot create a missing source and skips
the refund handler's history and notice; `preparePackReconcile` cannot
rebuild an absent purchase — so how they are composed is the build's to
settle, inside two conditions that are not: **a purchase we never
recorded that is already refunded or disputed gains no access and no
credits at any point during its repair** (its current refund and dispute
state is applied in the same step as the grant, never after), and **a
repair retried, or raced by the late event itself, never duplicates a
grant, a history row or a notice**. If meeting those needs a change to
payment policy, or leaves a benefit only partly restored, that comes back
to the plan. Every repair writes an `admin_actions` attempt row before any
processing (no row, no repair) and an outcome row after, naming the actor:
the automatic check, or the admin who pressed the button. A repair is
idempotent: a second one changes nothing.

**The check runs itself.** It is a recurring task on the published
deployment (and on the dev app, against its own sandbox), daily, run as a
job on the existing job lanes so that it holds a lease, cannot run twice at
once across autoscaled servers, and resumes or fails visibly if its server
dies (the guarantees launch Phase 11 gives every background job). It is in
the recurring-task inventory, so a check that stops completing reads as
overdue on the health check and alerts, like every other scheduled task.
Each run does four things in order:

1. **Check**, as above, writing nothing.
2. **Repair** every finding marked *repairable here*, one at a time, each
   through the repair path above, as the automatic actor. One failed repair
   does not stop the rest.
3. **Replay what is now safe to replay.** The existing payments health
   component is unhealthy while any expected Stripe event has no
   processing claim (`compareStripeEvents`), whether or not the member's
   benefits have since been put right; a repaired state would otherwise
   leave it red until someone replayed the event by hand. So, after the
   repairs, the run replays each missed event through the existing replay
   path (`stripeEventReplay.ts`), as the automatic actor. The claim is
   written only by that processing transaction, never manufactured. **An
   event about an object whose repair was held by the brake, failed, or
   was refused is not replayed**, since replaying it would apply the very
   change that was held; it stays missed and the health check stays
   unhealthy, which is the truth. Replays come after repairs so that a
   replayed event finds the state already correct and changes nothing
   further (the repair conditions above already forbid a duplicate grant,
   history row or notice when a late event meets a finished repair). An
   event Stripe no longer lists cannot be replayed and needs none: it has
   left the monitor's window.
4. **Record and escalate.** Anything remaining — a finding that needs
   another action, a repair that failed or was refused, an object that
   could not be read — is written to the check's worklist (below). The
   run's summary (window covered, counts, repaired, remaining, complete or
   not) goes on its job record.

**Continuity across runs — nothing leaves the list by getting old.**

- **Coverage is explicit, per account and mode.** The check records how
  far its discovery of unrecorded checkouts has got. Each run discovers
  from that mark (less an overlap) to now, and **only a complete run moves
  the mark**; a failed or truncated run leaves it, so the next run covers
  the same ground. An interruption of any length is therefore covered by
  the next complete run, not lost behind a fixed lookback. The first run
  for an account and mode starts from a stated origin (when the product
  first took payments in that mode).
- **An item stays open until fresh verification shows it resolved.** Being
  absent from a partial read, or from a later run's window, is not
  resolution. Each run re-verifies every open item by its identifier,
  whatever its age; one it could not re-read stays open, shown as "not
  rechecked" with the date it last was.
- Job results are purged after 30 days (`asyncJobs.ts`); nothing the panel
  or the health check needs depends on one surviving.

**Escalation has two parts, and both already exist.**

- **A standing state with recovery: the health check.** Payment
  reconciliation is a component of the externally polled health check that
  already carries the missed-events comparison. It is unhealthy while any
  item is open, while removals are held by the brake, or while the last
  complete run is older than its grace; it is healthy again when a run
  leaves nothing open. The external poller pages on the change to
  unhealthy and on recovery, with the generic message David accepted for
  that route (Phase 16, Q13). It does not page daily for the same open
  state.
- **A push when something new is found.** The first time an item is
  recorded, one operational alert is raised (a new source beside
  `payment_webhook_failed`), saying how many new items wait and where they
  are listed. Re-observing an open item raises nothing; a new item found
  while others are already open does raise one, which is what the standing
  state alone would not tell him; an item that was resolved and recurs is
  new again. Once-only comes from the worklist's own record of what has
  been announced, not from the alert route's five-minute throttle.

That route's rule is filtered to production, so proof that a page actually
reaches David's phone is a production step in the sandbox-pass increment,
done with the route's own test alert and one staged item, not inferred
from a dev capture.

**The brake on removing access (Q5: 1, David, 2026-12-03).** A repair that
*restores* access or *grants* credits is applied without limit: a wrong one
costs a little money and is corrected by the next run. A repair that *ends*
access or *takes back* credits is applied only while the run's count of
members affected, by either kind, stays at or under a configured number
(5 proposed, an admin setting, a judgement and not a measured boundary: a
backlog after a webhook outage can legitimately exceed it, and then waits);
above it, the run applies none of that kind, reports them all as remaining
with the reason, and alerts. An admin can then apply them from the panel.
The case this exists for is the check being wrong at scale — a fault in the
comparison, Stripe answering for the wrong account, a mode confusion —
where every individual repair looks legitimate and the pattern is the only
signal. The account guard and the "incomplete is never clean" rule already
stop the known forms of that; the brake is for the unknown one.

**A run that cannot reach Stripe is incomplete, repairs nothing and
alerts**; it never treats "Stripe did not answer" as "Stripe says ended".
A Stripe outage therefore removes nobody's access and does not take the
site down.

**The panel** reads the newest run: when, complete or not, what was
repaired, what remains and what to do about each. **Check now** enqueues
the same job (deduplicated against one already running) and the panel
shows its progress per step and in aggregate; **Repair from Stripe** on a
remaining row runs the one repair, as the admin, with no brake. Neither is
needed in normal operation.

**On the admin dashboard (Product Intent 10).** The check publishes one
admin-only read for the dashboard: how many items are open and the oldest,
whether removals are held, the last run (when, complete or not), and the
repairs it made in the last seven days, counted by kind with the newest
few in words — taken from the worklist and the `admin_actions` rows, with
no copy kept for the dashboard. Open items belong in the dashboard's
"Needs you" list, linking to the Billing panel; recent repairs are a
line beside it ("Payments: 3 fixed automatically this week, nothing
waiting"), so David sees the check working without opening Billing. The
tile is Phase 13's surface (Issue #1507, in planning): if Phase 13's
dashboard is on `main` when increment 4 is built, increment 4 adds the
tile to it; otherwise increment 4 ships the read and Phase 13's dashboard
consumes it. Phase 13's session is told of this read when the plan is
approved, so its plan carries the tile.

**Issue #1275** rides here: the Missed Stripe events panel names its mode,
and admin History renders a replay's and a repair's event or object id and
outcome in words from the `detail` already stored.

### F. Small checks

- Legendary Pro additive: the tier values, the permission grid and the
  product tagging are read for anything that assumes exactly one paid tier;
  what is found is fixed if trivial and otherwise recorded for the tier's
  own plan. No third tier is built.
- CI secrets: David (or the settings page through him) confirms the
  repository holds no Stripe secret; any found is deleted.

### G. The sandbox pass

On the dev app against the Development Sandbox, once increments 1–4 are
live there: one real test-card subscription and one pack; a failed renewal,
a cancel, a refund and a dispute using Stripe's test cards and test clock;
then, with the dev webhook endpoint disabled in Stripe's dashboard, a
cancel and a new purchase, found by the check and repaired from the panel.
The outcomes are compared with what the fake produced for the same
scenario: a difference is a defect in the fake or the product, fixed
before the phase closes.

## Data Model and Migration Impact

One new table, for the check's worklist and coverage; no existing table or
row changes. `/overhype-migration-review` applies to its PR (increment 4),
and its migration number is taken at the time from fresh `main`, since
Phase 11 and Phase 15 are also adding migrations.

- **Open items:** one row per (account, mode, object id, kind): what the
  finding is, why it was not repaired, first seen, last verified, whether
  announced, and open or resolved with when. Unique on the identity, so a
  re-observed item updates its row and a recurrence after resolution is a
  new episode on it.
- **Coverage:** per (account, mode), the discovery mark and the last
  complete run.
- **No backfill and no row-state matrix to migrate:** the table starts
  empty and the first complete run fills it. Rollback is dropping it; the
  check then starts over from its origin with nothing lost, because the
  table holds no fact Stripe and the app database do not.
- **Deletion:** a member's rows go with the member (the account-deletion
  purge), like the rest of their payment trail. An item holds identifiers
  and a sentence, no payment details.
- **Retention:** resolved rows are kept for the admin History period and
  then purged with the existing data-lifecycle sweep; the retention matrix
  gains the line.

## Admin/User UX Impact

- **Billing → Check against Stripe:** the active mode named in the heading;
  the last run (when, automatic or by whom, complete or incomplete);
  states: never run, running (step and count), nothing wrong, repaired N
  with nothing remaining, items remaining, held by the brake, incomplete
  (what could not be read and what to do), Stripe unavailable, overdue.
  What it repaired is listed in words. Each remaining row: who, what, the
  sentence, why it was not fixed automatically, what to do, and **Repair
  from Stripe** where that applies, with its own running, repaired, nothing
  to change, refused and failed states. **Check now** is offered and never
  required.
- **The admin dashboard:** payment items waiting on David in "Needs
  you"; the last week's automatic fixes as one line beside it; both link to
  Billing.
- **The alert:** one sentence a person can act on from a phone: how many
  payment mismatches the automatic check could not fix, and that they are
  listed on admin Billing.
- **Pricing and Profile:** a subscriber who starts a second checkout sees
  the "already have a membership" message with Manage billing.
- **Billing mode toggle on the dev app:** refuses, with the reason.
- **Profile Credits card and admin Credits panel:** show only the active
  mode's lots and the mode-neutral ones.

## Security, Permissions, and Validation

- Check and repair are admin-only on the operational rail (`requireRole`
  over the real role), never grid features; view-as-user does not remove
  them and does not grant them.
- Repair accepts an id and a kind, validated by schema; the kind selects a
  path, and the object's own type as Stripe returns it must match or the
  repair refuses. Nothing from the browser's finding row is trusted.
- Both refuse for the other mode and for a client built for another mode,
  as replay does.
- Every repair and every finished check is in `admin_actions`.
- The check's steps are rate-bounded per admin so the panel cannot be made
  into a Stripe-API hammer.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`. Invariants, each with its
negative:

- **Adverse matrix (section A):** every scenario ends in the specified
  tier, horizon, balance and history, through the webhook route on the
  fake; a redelivery changes nothing; a throw before commit leaves no claim
  and the redelivery succeeds.
- **Mode (B, C):** section B's acceptance cases, in both directions; for
  any mix of lots the visible balance equals the sum of visible rows, no
  neutral lot is ever below zero in either view, and a spend or a
  settlement never touches an other-mode lot; a switch and switch back
  restores the original view with no row written; an unreadable mode
  refuses; the member statement's displayed amounts and running balance
  equal `creditBalance` after a neutral credit repays a test debt, after
  the switch, and after that repayment is released; a tester with heavy
  recorded test spending who buys a live pack
  can make a picture. A non-published process cannot obtain a live
  client by any route.
- **Checkout (D):** each billable status refuses; ended ones and
  non-subscription members do not; the other mode's subscription does not.
- **The automatic run (E):** a scheduled run with seeded divergences
  repairs every repairable one and leaves each in admin History under the
  automatic actor; one failing repair does not stop the others; anything
  remaining is on the worklist; across a first run with an unfixable item,
  a second run with the same item, a third that finds another, recovery,
  and a later recurrence, the pushes are exactly: one, none, one, none,
  one, and the health component is unhealthy from the first to recovery and
  again at the recurrence; an unrecorded purchase that cannot be repaired
  stays listed after its checkout is older than any window; an incomplete
  run after a run with findings resolves nothing and moves no coverage; a
  gap in running longer than the overlap is covered by the next complete
  run; **on the combined health address with every other source healthy**,
  a withheld cancellation that the run repairs and replays leaves the
  address healthy with nobody acting, while one whose repair was held or
  failed leaves it unhealthy and its event unreplayed; a paid subscriber
  later deleted produces no finding, no repair and no recreated record,
  while a present subscriber's missing renewal grant and an object with no
  establishable owner each do; a second
  run started while one holds the lease does nothing; a run killed midway
  is resumed or reported, never silently lost; an unreachable or truncated
  Stripe read repairs nothing and alerts; above the brake no access is
  removed and all such findings are reported, while restorations in the
  same run still apply; a check that stops completing reads overdue.
- **Check (E):** for each finding kind, a seeded divergence is found and a
  matching state is not, including, with the event withheld each time: an
  old pack fully reversed whose dispute is now won; an old lifetime source
  held by a dispute now won; an invoice created before the window and paid
  inside it; a never-recorded purchase that is already refunded (repair
  grants nothing); a subscription bought before the window whose renewal
  was paid with the event withheld and which was then cancelled with that
  event delivered (found; repair restores the credits and not the
  membership); an incomplete read is never reported clean; the
  check leaves entitlement, credit and claim tables byte-identical; repair
  converges and is idempotent; repair refuses a mismatched kind, the other
  mode, and a non-admin.
- **Browser (`scripted`, fake Stripe):** the panel's states, a find-and-
  repair journey, the second-checkout redirect.
- **`live` (dev app, Development Sandbox):** section G.
- **UAT, judgement only:** whether the findings read clearly enough to act
  on, and the wording of the "already have a membership" message.

## Implementation Steps

1. **The fake's event channel and the adverse matrix** (Issue #695).
2. **Mode correctness:** credits by mode; the dev app refuses live; the
   membership switch proof.
3. **Checkout refusal; ignored events.** Issue #1189 as a parallel bugfix PR.
4. **The automatic check against Stripe**, its alert, its panel and its
   dashboard read (and the dashboard tile, if Phase 13's dashboard is on
   `main` by then), with Issue #1275. If this proves too large for one reviewable PR it is split
   at the seam between check-and-report and automatic repair, in that
   order, and David is told.
5. **Sandbox pass, small checks, close-out:** section G, section F, the
   Manual chapter and `membership-entitlements.md` updated (gap 1 rewritten,
   the deferred-work entry closed; `decisions.md` records the 2026-12-03
   override and the launch plan's Phase 10 text gets its pointer).

Each increment is its own PR and is independently useful. The one
migration is in increment 4 and takes its number from fresh `main` when
that branch is cut; increments 2–4 touch `routes/stripe.ts`, `routes/admin.ts` and
`billing.tsx`, which Issue #1483 and Phase 11's increment 4 may also touch,
so each branch starts from fresh `main`.

## Risks and Mitigations

- **An automatic repair revokes wrongly, with nobody watching.** Each one
  runs only the webhook's own path on Stripe's own answer and cannot do
  what a delivered event could not; a run that cannot read Stripe
  completely repairs nothing; the brake (Q5) bounds a fault that makes
  many wrong removals look individually right; every change is in admin
  History. Most mistaken changes are corrected by the next correct run. A
  dispute loss is not: it is set-once by design (migration 0095's trigger;
  `membershipState.ts`), so a wrongly applied one is compensated by an
  admin grant, not reversed. No rollback machinery is added for it.
- **One combined health check.** That check is a single address for every
  polled source (Phase 16, Q13), so while a reconciliation item stays
  open it reads down, and a second, unrelated failure in that time would
  not page again; the missed-events source already behaves this way. The
  per-item push and the Operations page say which part is failing, and it
  is the reason an open item should not be left open. Splitting the check
  per source is Phase 16's recorded *next*.
- **Alert fatigue.** One page on becoming unhealthy and one on recovery; one
  push per newly found item; nothing for re-observing.
- **The check misses a class of mismatch.** The finding kinds are derived
  from the webhook's own write set (every record a handled event writes has
  a direction in section E); the sandbox pass exercises both directions.
- **Stripe volume.** A daily full read is fine at Seed and Soft scale. An
  account too large to walk in a run reports incomplete and alerts, which
  is the signal to make the read incremental; that is not built now.
- **Hiding test credits at the switch surprises a tester.** Intended;
  stated in the Summary.
- **Live account, for Phase 20, recorded on the workstream issue:** the
  live account has an active "Legendary Lifetime" product with a price
  (checkout already refuses a non-recurring price) and no credit pack
  product.

## Questions for David

None open. Q3: 1, Q4: 1 and Q5: 1 are recorded under Settled Decisions.

## Definition of Done

- [ ] The adverse matrix runs in CI through the webhook route on the fake.
- [ ] Credits and memberships of the other mode count for nothing, in both
      directions, with no data written at the switch.
- [ ] The dev app cannot run against live Stripe.
- [ ] A subscriber cannot open a second membership checkout.
- [ ] Unhandled events are audited as ignored.
- [ ] On the dev app, a withheld cancellation and a withheld purchase are
      each found and corrected by the scheduled check with nobody pressing
      anything, both appear in admin History, and a finding it cannot fix
      reaches David as an alert and is listed on the panel.
- [ ] The admin dashboard shows payment items waiting and the last week's
      automatic fixes (built here or by Phase 13, whichever lands second).
- [ ] The sandbox pass matches the fake's outcomes.
- [ ] Issues #695, #1189, #1234, #1235 and #1275 are closed by their work.
- [ ] `membership-entitlements.md`, the Manual chapter and the deferred-work
      entry say what is now true.
