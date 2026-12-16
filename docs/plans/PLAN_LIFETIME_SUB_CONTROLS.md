# Plan — a lifetime member who also subscribes manages that subscription from their card (Issue #1870)

## Summary for David

1. **Problem.** A member with Legendary for Life (bought, or granted by an
   admin) who also subscribes sees only "Legendary for Life" on their
   Membership card. They get no Cancel, Reactivate or Switch to Annual, and
   the server refuses those actions anyway. The subscription keeps charging
   them for access they already have.
2. **What you get.**
   - The card still says Legendary for Life, "access never expires".
   - While the subscription still counts toward membership, a "Your
     subscription" section sits below that. It shows the plan, the price and when it renews or ends,
     then the line "Your lifetime membership already covers you. Cancelling
     this subscription won't change your access.", then the same buttons a
     plain subscriber has.
   - When such a member cancels, the messages say the subscription ends
     unless they reactivate, their lifetime access continues, and they keep
     the Hypium they have but get no more from that subscription's renewals
     (lifetime itself brings no Hypium, your Phase 7 Q6). None of them says
     they will lose Legendary or go back to Free.
   - If the card can't reload after a change, it keeps showing what it last
     knew and says its details couldn't be refreshed. It never shows "Free
     Plan" because a read failed. If the subscription changes while a
     confirmation is open, the member is shown the new details and asked to
     confirm again. Both hold for every member.
   - Once the subscription has fully ended, the section goes away and the
     card is the plain Legendary for Life card again.
   - The help page and the Manual describe the new behaviour.
3. **What it leaves out.** When an admin grants lifetime to someone already
   paying, the grant still doesn't offer to cancel their subscription. And a
   subscription that stopped counting after a payment dispute can, at
   Stripe, go on charging with no button on anyone's card, lifetime or not.
   That gap exists today for every member, and your approved scope gives
   lifetime members the same rules as everyone else. Both are recorded as
   next steps only. Checkout is unchanged.
4. **Questions for David.** None open. Q1 was answered 1 at the scope.
5. **How you'll check it.** On the dev site, use a test account that
   subscribed monthly with a test card and was then given an admin lifetime
   grant. Check the
   card's wording, Switch to Annual, Cancel and Reactivate. Then check that
   an account with lifetime only still looks exactly as it does today.
6. **Costs and risks that are yours.** None. Everything runs in Stripe's
   test mode. After a change the price can be missing until our copy of
   Stripe agrees with the plan, with no guaranteed time, the same as for
   plain subscribers today (your 2026-09-28 display decision).

## Problem

A member holding a qualifying lifetime source (`stripe_lifetime_payment` or
`admin_grant`) and a qualifying `stripe_subscription` source sees the card
as Legendary for Life. Cancel, Reactivate and Switch to Annual are hidden by
`SubscriptionPanel.tsx`'s `showSubscriptionControls = isLegendary &&
!isLifetime && …`. The server refuses cancel, reactivate, switch-preview
and switch-plan whenever `hasQualifyingLifetimeSource` is true
(`routes/stripe.ts` cancel, reactivate, switch-preview, switch-plan). The
subscription goes on billing. Both ways of reaching this state are
sanctioned: checkout lets a lifetime member with no subscription subscribe,
and an admin grant does not cancel an existing subscription.

## Direction

David's decision on Issue #1870, Q2: 1 (2026-12-13): a member holding a
lifetime source and a subscription can cancel or switch the subscription
from their card. This increment makes that true end to end, on the card
and on the server.

## Product Intent

- The card still reads Legendary for Life, "Access never expires".
- When a subscription that still qualifies is also present, the card shows
  it as well: plan, price, renewal or end date. It offers Cancel, Reactivate
  and Switch to Annual, the same controls a plain subscriber has.
- Above those controls the card says: "Your lifetime membership already
  covers you. Cancelling this subscription won't change your access."
  (Q1: 1, 2026-12-16)
- The server accepts cancel, reactivate, switch preview and switch from such
  a member. It refuses only when there is no qualifying subscription to act
  on, as it does for everyone.

## Must Not Change

- A lifetime or admin-granted member with no qualifying subscription sees
  exactly today's card, and the server still refuses all four actions for
  them with today's lifetime message.
- Access never depends on the subscription: cancelling it, or its ending,
  never takes Legendary from a member whose lifetime source qualifies.
  (`membershipState.ts` derivation: Legendary while any source qualifies.
  This plan does not touch it.)
- A plain subscriber's card, wording and controls are unchanged.
- Checkout is unchanged: a lifetime member may still subscribe
  (`membership-entitlements.md`, *A second membership is refused at
  checkout*).
- The display precedence David settled on 2026-09-28 (#600/#602): the app
  record decides plan and date first, the mirror second, and the price shows
  only while the mirror agrees with the plan.

## Settled Decisions

- **"Has a manageable subscription" means the selector's existing
  `qualifies`.** `selectMembershipSubscription` already returns `qualifies`
  beside `hasLifetime`. When none qualifies it falls back to the newest
  historical row for display. `GET /stripe/subscription` now returns that
  boolean too. The card uses it to decide whether a lifetime member sees the
  subscription section. A retained, ended subscription therefore never shows
  controls or a renewal date beside a lifetime. No new query, stored field
  or client-side qualification rule. (Concern C1, scope-0.)
- **The server refusals are removed, not narrowed.** `getMutationTarget`
  already refuses unless a qualifying subscription exists and still
  qualifies live at Stripe. So the lifetime check moves to the
  "no target" branch: when the target is `none` and a lifetime source
  qualifies, the route answers with today's lifetime message instead of
  "No active subscription found". Eligibility is otherwise exactly a plain
  subscriber's. Extending management to `unpaid`, `paused` or `incomplete`
  subscriptions, which checkout counts as billable, is not this work.
- **The lifetime promise carries through cancellation** (C2, scope-0). The
  cancel dialog, the success message and the cancelling state say the
  subscription stops and lifetime access continues, never "lose access" or
  "revert to the free plan", for a member whose lifetime qualifies. A plain
  subscriber keeps today's wording.
- **Affected-surface inventory.** Class: "a qualifying lifetime suppresses
  the subscription's surface". Oracle `git grep -n
  hasQualifyingLifetimeSource -- artifacts ':!*test*'` on `0c0cd0b`+:
  the four refusals in `routes/stripe.ts` (cancel, reactivate, preview,
  switch), plus `adminMemberBilling.ts:132` and `routes/admin.ts:510`.
  Those two are the admin member sheet's lifetime row, which shows the
  subscription separately and is out of scope. Client side, `git grep -n
  isLifetime -- artifacts/overhype-me/src ':!*test*'` (34 hits):
  `SubscriptionPanel.tsx`, `SubscriptionInfo.tsx` (the card),
  `useAccountSummary.ts` (Pricing's account strip, which names a lifetime
  member "Legendary" and stays so), and the admin sheet (out of scope).
- **Help and Manual** (C3, scope-0): Manual chapter 10's paragraph "A
  lifetime source next to a subscription…" is rewritten to the new
  behaviour. `membership-entitlements.md` gains the rule. The member help
  answer *How do I cancel or change my membership?* gains one sentence for
  lifetime members: their access continues, and they keep their Hypium but
  get no more from the cancelled subscription (C6). The help artifact is regenerated and committed
  (`docs/manual/README.md`).
- Now: the card, the subscription read, the four routes, the docs and help.
  Next (recorded only): an admin lifetime grant offering to cancel the
  grantee's subscription. Never: refusing lifetime members at checkout.
- **The same eligibility as a plain subscriber, including its gap**
  (C4, assess-1). A subscription that a dispute has disqualified can still
  cycle at Stripe. It gets no controls, for a lifetime member or anyone
  else. The agreed scope settles this ("the same controls a plain
  subscriber has"; refused "only when there is no subscription to act on,
  as it does for everyone"). Managing a subscription that bills without
  qualifying is recorded as next work for all members.
- **An action names the subscription the member saw** (C5, assess-1). The
  card already holds `appSubscription.stripeSubscriptionId` and sends none
  of it today. All four actions now send it. The server refuses with the
  existing `target_changed` response when it differs from
  `getMutationTarget`'s live target, and makes no Stripe update. A cancel
  confirmed under the lifetime wording also says so, and is refused the
  same way if no lifetime source still qualifies. The server's selection
  stays authoritative; the identity only checks it. **The identity sent is
  the one the member reviewed, not the card's latest read** (assess-2):
  opening a cancel confirmation captures the subscription and lifetime
  assurance shown, and a switch preview and its confirmation use the same
  captured subscription and annual price. If a background read changes
  that subscription or assurance while a dialog is open, the old
  confirmation and preview are discarded and the member reviews the updated
  details first. A `target_changed` refusal, including one from the preview
  itself, does the same.
- **A failed read never renders as a downgrade** (C7, assess-1). Today
  `fetchSubData` stores an HTTP error body as data and `null` on a network
  failure, and both render the Free Plan branch. After this change a
  failed re-read keeps the last good state and shows an amber notice of its
  own, "We couldn't refresh your membership details. The information shown
  may be out of date. Try again." The existing notice that says the payment
  provider accepted a change stays for the stale-state case only. A failed first load shows an error line with a retry, not Free.
  This is the card's defect for every member, fixed here because this plan
  rewrites that card.
- Ceremony: full; tier `sensitive` (payments). One increment, one PR.

## Proposed Design

**Server.** `GET /stripe/subscription` adds `subscriptionQualifies:
boolean`, taken from the same `selectMembershipSubscription` call it
already makes. That is one snapshot, so it cannot disagree with
`isLifetime` or `appSubscription`. In each of the four mutation routes the
up-front lifetime refusal is deleted. Where `getMutationTarget` returns
`none`, the route answers today's lifetime refusal text if a lifetime
source qualifies, else today's "No active subscription found". Where it
returns a subscription other than the one the request names, or a
lifetime-worded cancel arrives with no lifetime qualifying, the route
answers `target_changed` and mutates nothing. A request naming no
subscription is refused as `target_changed` too, since the card always
sends one. The
switch-plan route keeps its price validation before the target lookup. The
post-mutation refresh and the entitlement derivation are untouched, so a
cancelled subscription ending later leaves a lifetime member Legendary.

**Card.** Three states for a Legendary member:

| Member | Card |
| --- | --- |
| Lifetime, no qualifying subscription | Today's Legendary for Life card, unchanged |
| Lifetime + qualifying subscription | Legendary for Life banner, then the *Your subscription* section |
| Subscription only | Today's subscriber card, unchanged |

The *Your subscription* section shows the plan label (Monthly/Annual, same
precedence as today), the price under today's mirror-agrees rule, and
"Renews on <date>" or "Ends on <date>". Then the Q1 line, verbatim. Then,
when not cancelling, Switch to Annual (monthly, annual price available) and
Cancel Subscription; when cancelling, Reactivate Subscription. The Q1 line
sits above whichever controls show. Payment history and Manage billing stay
where they are.

**Wording for a lifetime member** (plain subscribers keep theirs):
- Cancel dialog: "This subscription will end on <date> unless you
  reactivate it. Your Legendary for Life access continues. You keep your
  existing Hypium, but you won't receive more from future renewals of this
  subscription." With no known date, "at the end of the current billing
  period" stands in for "on <date>". Nothing promises that no further charge
  can occur: a past-due balance or a pending proration can still be
  collected (C6).
- Cancel success: "Renewal stopped. Your Legendary for Life access
  continues."
- Cancelling state, in the section: "This subscription ends on <date>. Your
  Legendary for Life access continues." with Reactivate.
- Reactivate success and the switch dialog: today's text (neither mentions
  losing access).

The section's state reads `cancelAtPeriodEnd`, `periodEnd` and
`planInterval` with today's app-first precedence, and its optimistic updates
and stale-state warnings are the ones the controls already use.

## Admin/User UX Impact

Covered by the table and wording above. Loading: the card's existing
skeleton. Errors: the existing error line and dialog errors, unchanged. A
lifetime member is in read-only mode exactly as a subscriber is
(`PausedWhenReadOnly` wraps the same controls).

## Security, Permissions, and Validation

No new route, no new permission. The four routes stay authenticated, keep
`getMutationTarget`'s ownership and live-qualification checks, and keep the
price validation (`priceGrantsMembership`) on preview and switch. Removing
the lifetime refusal widens who may act only to an owner of a qualifying
subscription, which is exactly who a plain subscriber's check already
admits. The new response field exposes nothing the member's own card did
not already imply.

## Testing Plan

Runner: `pnpm --filter @workspace/api-server test` (server),
`pnpm --filter @workspace/overhype-me test` (frontend); see
`docs/tests/TESTING.md`.

- **Server, against the Stripe double in `issue1807.paymentPaths.test.ts`
  (or a sibling):** for both lifetime source types with a qualifying
  subscription, cancel, reactivate, preview and switch succeed and act on
  that subscription. With lifetime and only an ended subscription, all four
  are refused with the lifetime message and Stripe is not called to mutate.
  A plain subscriber's results are unchanged. An action naming a
  subscription other than the live target, or a lifetime-worded cancel
  after the lifetime stopped qualifying, is refused and makes no Stripe
  update. Request fixtures gain the subscription id without losing what
  they test (the annual-offer validation in `checkoutPage.attempts.test.ts`,
  the missing-provider response in `stripeCheck.endRecord.test.ts`, the
  switch request body in the frontend payment-path test). After the
  subscription's end
  is processed, the lifetime member's tier stays Legendary.
  `GET /stripe/subscription` reports `subscriptionQualifies` true and false
  in those cases.
- **Card (`SubscriptionPanel.test.tsx`):** the three states in the table
  render as described. The Q1 line appears in the lifetime+subscription
  state, in both its not-cancelling and cancelling forms, and nowhere else.
  For a lifetime member no visible text says "lose access", "revert" or
  "free plan", including in the open cancel dialog. A lifetime member whose
  subscription does not qualify sees no subscription controls or renewal
  date. A plain subscriber's rendering is unchanged. Extend the stateful
  tests in `SubscriptionPanel.test.tsx` and
  `SubscriptionPanel.paymentPaths.test.tsx`: the combined card through
  cancel, reactivate and a completed annual switch, a missing or lagging
  mirror, and the section disappearing when the subscription stops
  qualifying. After a successful cancel, both an HTTP-error re-read and a
  rejected re-read leave the card on its last good state, never Free; a
  failed first load shows the error line. A background read that swaps
  the subscription between preview and confirm discards the preview, and
  nothing updates the new subscription from the old preview; lifetime
  revoked under an open cancel dialog does the same.
- **Help:** `check:help-content` passes on the regenerated artifact.
- **UAT** (judgement only): on the dev site, a test account that
  subscribes monthly with a test card in the Development Sandbox and is
  then granted lifetime by an admin. The order matters: Pricing offers an
  existing Legendary member Manage membership, not Join (`Pricing.tsx`).
  David reads the card and the cancel dialog's wording, then does Switch to
  Annual, Cancel and Reactivate. The button mechanics are already proven by
  the machine lanes. A lifetime-only account looks as
  it does today.

## Implementation Steps

1. Server: the response field and the four routes' refusal moved to the
   no-target branch, with their tests.
2. Card: the subscription section, the lifetime wording, with tests.
3. Docs: Manual chapter 10, `membership-entitlements.md`, the help answer
   and its regenerated artifact.
4. PR with the oracle, Post-merge verification and `## UAT`.

## Risks and Mitigations

- **Acting on a subscription the member isn't looking at.** Today's
  `target_changed` catches only a change inside one request. The named
  subscription id (Settled Decisions, C5) closes the gap between what the
  card showed and what the server selects. The server refuses, and the
  member confirms again.
- **Copy drift between the two card variants.** The lifetime wording lives
  beside the subscriber wording in one component, and the frontend test's
  negative check on "lose access / revert / free plan" catches it.

## Definition of Done

- The Testing Plan's tests pass, and CI is green.
- On the dev site a lifetime member with a live subscription can see the
  subscription, cancel it, reactivate it and switch it to annual from the
  card, and stays Legendary throughout.
- Manual chapter 10, `membership-entitlements.md` and the member help
  describe the new behaviour, and the help artifact is regenerated.
