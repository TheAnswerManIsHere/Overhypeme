# Chapter 10 · Payments & Membership

> Free vs. [Legendary](../ai-context/glossary.md#legendary): what membership unlocks, how someone gets it, and how
> the system decides — at any moment — whether they still have it.
>
> Deep spec: [`membership-entitlements.md`](../ai-context/membership-entitlements.md);
> the daily check against Stripe is its section [*The daily check against Stripe*](../ai-context/membership-entitlements.md#the-daily-check-against-stripe).
> Rationale history:
> [`decisions.md`](../ai-context/decisions.md#2026-07-30--reconciliation-is-deferred-out-of-the-entitlement-model-pr-the-gap-is-accepted),
> and its 2026-12-03 override, which made the check against Stripe automatic.
> The audit that started this work:
> [`stripe-payments-audit-findings.md`](../ai-context/stripe-payments-audit-findings.md).

## What it does

Overhype.me has two tiers: **[Registered](../ai-context/glossary.md#registered)** (free — the default for anyone who signs up) and
**Legendary** (paid).

<!-- derived: legendary-hypium -->
Legendary adds Hypium: 20 Hy every month on Monthly, or 240 Hy up front on Annual. <!-- tuning-ok -->
<!-- /derived -->

It also gives the perks the pricing page lists:

<!-- derived: legendary-perks -->
- No Overhype.me watermark on your Overhypes and AI Images (“Made with AI” always stays)
- Private Overhypes, only you can see them, and AI Images made private again after you publish them
- Every look for your AI Images: Anime, 3D Cartoon, Caricature, Retro Photo and Painting <!-- tuning-ok -->
- Virtual outfits: put the star of your Overhypes in any of our costumes, for people and pets
- One redo each membership month: return an AI Image you're not happy with and get its Hy back
- Max it: a sharper version of your Overhypes and AI Images, up to three times as wide and tall, for full screen and downloads (20 a month) <!-- tuning-ok -->
- Save up to 200 Overhypes a day <!-- tuning-ok -->
- No ads
<!-- /derived -->

Your own photo as your picture is free for everyone, [*A member's picture*](../ai-context/accounts-and-auth.md#a-members-picture); Legendary's earlier AI pictures of a member went with PuLID in launch
Phase 4, ledger [`docs/retired/README.md`](../retired/README.md).
Legendary is bought as a monthly or annual subscription, and an admin can comp
it to someone directly. Legendary for Life is no longer sold; a lifetime
purchase made before that still counts.

Pictures are paid for in **[Hypium](../ai-context/glossary.md#hypium)**, the
site's currency: "Hypium" on its own, "Hy" after a number, 1 Hy for one
AI Image. It comes free once, in Hypium packs, or with every Legendary payment,
and it never expires. Members and admins only ever read that name; the code and
the data keep an older internal name (`credit_ledger`, `/me/credits`), and a build
check stops the old word coming back into anything a person reads.

<!-- derived: hypium-pack -->
Each Hypium pack gives 10 Hy. <!-- tuning-ok -->
<!-- /derived -->

The one thing worth understanding before anything else: **once an account
exists, nobody sets its tier.** It's computed. At any moment, a user is
Legendary if — and only if — they currently hold something that entitles
them to it: a qualifying subscription (active, in trial, or in a bounded
[grace window](../ai-context/glossary.md#grace-episode) after a failed payment), a [lifetime purchase](../ai-context/glossary.md#legendary-for-life), or an admin
grant. [Cancel](../ai-context/glossary.md#cancel) the subscription, refund the purchase, or [revoke](../ai-context/glossary.md#revoke) the grant,
and the computed answer changes on its own. There is no button, script, or
admin field that sets "Legendary" directly. (The one designed exception,
[reinstating](../ai-context/glossary.md#reinstate) a [deactivated](../ai-context/glossary.md#deactivate) account, was retired in launch
Phase 5 with deactivation itself.) (Account creation itself is a separate,
one-time case — every new account starts Registered, never Legendary; see the
deep spec for the mechanics.)

## How it works

### For the visitor / user

Buying Legendary, or a Hypium pack, happens on Overhype.me's own checkout
page, with Stripe's card form embedded in it — pick a plan (monthly or
annual), pay without leaving the site, and end back on the page you came
from, told what you bought and with the locked feature ready to use. Looking
at Pricing and not buying leads back there too, by *Back to what you were
doing*. Opened on its own, Pricing ends a membership on the profile page and a
pack on Pricing. If a new membership's Hypium is still on its way, the
AI Image page says so and updates by itself when it arrives.

Every purchase is celebrated over the page it ends on: one of five full-screen
celebrations, taking turns so none repeats until all five have been seen, with
the buyer's name and exactly what they bought. Legendary's is the longer of the
two, and Close, Escape or Back ends either at once. It plays once, in the browser that started the purchase; anywhere else, or if it
cannot run, a short message says what was bought instead. It changes nothing
about the purchase, which is complete before it starts.

Legendary for Life is no longer sold; a lifetime purchase made before that,
and a lifetime grant from an admin, keep counting exactly as before. From
there:

- **Cancel Subscription** ends the subscription at the end of the current billing period —
  access continues until then, exactly as you'd expect.
- **[Reactivate Subscription](../ai-context/glossary.md#reactivate)** undoes a pending cancellation before it takes effect.
- **[Switch to Annual](../ai-context/glossary.md#switch-to-annual)** moves a monthly subscriber to the annual plan with a
  prorated charge shown before confirming — reliably so for the common case
  of a subscription with a single item. See *Boundaries & known limitations*
  below for the multi-item edge case.
- A member whose subscription can still bill who starts another membership
  checkout is stopped with "You already have a membership." and sent to
  **Manage billing**. Stripe is asked at that moment, not our records, so a
  purchase made minutes ago counts. Two checkouts opened at the same moment
  can still both go through; the daily check against Stripe then shows the
  member as having two memberships, for an admin to cancel one.
- If a payment fails, the subscription enters a **bounded grace window**
  before access is actually lost — one missed card doesn't cut anyone off
  immediately, but it isn't meant to be indefinite either. (In the rare case
  where the system can't pin down exactly when a *fresh* failure run started,
  it keeps access rather than guessing at a deadline; a run the system had
  already pinned down before hitting this same ambiguity keeps its original
  deadline instead — see *Boundaries & known limitations* below.)
- A full refund of a **lifetime purchase** removes access; a **partial**
  refund does not. (A subscription refund doesn't drive this directly — a
  subscription's access follows its own cancellation, separately from any
  refund issued against it.)
- Holding **two** sources of Legendary at once (say, a lifetime purchase and a
  subscription) means cancelling one doesn't touch the other. Access is lost
  only when the *last* qualifying source goes away.
- **A lifetime source next to a subscription: the member manages the
  subscription from their card** (Issue #1870). A member who has a lifetime
  purchase or an admin's lifetime grant, and no subscription, may still
  subscribe. Once they hold both, the Membership card still reads Legendary
  for Life, and below it a *Your subscription* section shows the subscription's
  plan, price and renewal or end date, the line "Your lifetime membership
  already covers you. Cancelling this subscription won't change your access.",
  and the same Cancel, Reactivate and Switch to Annual a plain subscriber has.
  Its cancel wording says the subscription ends and lifetime access continues;
  it also says the member keeps the Hypium they have but gets no more from
  that subscription's renewals, since lifetime itself brings none. The section
  shows only while the subscription still counts toward membership: once it
  has ended, or a dispute has disqualified it, the card is the plain Legendary
  for Life card again, and the server refuses the four actions with the
  lifetime wording. A subscription a dispute disqualified can still charge at
  Stripe with no control on anyone's card; that gap is every member's, not a
  lifetime one. An admin who grants lifetime to a paying subscriber still has
  not stopped that subscriber's billing; the member can now stop it themselves.
- **Every member action names the subscription the card showed.** Cancel,
  Reactivate, the switch preview and the switch each carry it, and a cancel
  also carries whether its dialog showed the lifetime wording. When either no
  longer matches what the server selects (a second subscription, a lifetime
  granted or revoked meanwhile), the server changes nothing and answers
  "changed", and the card closes the dialog, re-reads, and asks again. A read
  that changes either while a dialog is open closes it the same way.

If the panel cannot read the membership at all, it says so with a Try again
button and keeps showing what it last knew; a failed read is never drawn as
the Free plan.

Occasionally the subscription panel shows an amber notice saying its own
records "haven't caught up yet" after a change. That's not an error — the
change went through at Stripe — it's the panel being honest that its own copy
of the state hasn't refreshed yet. No action is needed — a scheduled recheck
clears it as soon as it observes the local record has caught up, whichever
of two things gets there first: the refresh that was already running when
the notice appeared (it isn't cancelled, just abandoned by the request that
was waiting on it) finishing on its own, or a fresh webhook for the same
change arriving. The rechecks run on a finite schedule and stop once
exhausted, so if the record catches up only after the last one, the notice
can outlive the actual fix until a remount or another mutation runs a fresh
round of rechecks. If the record never catches up on its own, the daily
check against Stripe corrects it, usually within a day — the plan-switch gap
described under *Boundaries & known limitations* below.

The panel's own information — whether you're on a monthly or annual plan, the
renewal date, and the Cancel / Switch to Annual buttons — comes from our own
records, which are updated the moment a purchase or switch goes through. Two
things come from a slower copy kept in sync with Stripe instead. The price
line can disappear for a few minutes right after a switch rather than show the
old price. That's deliberate: showing no price is better than showing a wrong
one. The status label (for example "active") prefers the slower copy too, so
it can briefly lag a change that has already gone through.

If the site can't confirm it is connected to the right payment account, every
payment action — buying, switching, cancelling, viewing a receipt — says that
payments are temporarily unavailable. The action is not retried for you: the
server keeps re-checking the connection on its own, but once it's back, the
member has to try the purchase, switch or cancellation again. The rest of the
site keeps working. Before a charge, the message says no charge was made.
After returning from checkout, it says not to pay again, because the payment
may already have gone through.

### For the admin

**Admin → Users → a user → Billing** is where membership is managed
by hand. There is deliberately **no tier dropdown** — an admin cannot type
"Legendary" into a field. Instead:

- **[Grant Legendary for Life](../ai-context/glossary.md#admin-grant)** creates a recorded grant: who granted it, when,
  and why. It shows up distinctly from a real purchase (no amount, no
  payment id) so nobody mistakes a comp for revenue. It changes nothing at Stripe:
  a subscription the user already has keeps billing, and they can still
  cancel it from their card (*For the visitor / user*, above).
- **Revoke** ends that grant. It stays visible in the history, marked
  revoked — a revoke only ends it, never deletes it. History is retained for
  the lifetime of the account. [Deleting the account](../ai-context/glossary.md#account-deletion) — by its owner, after
  a cooling-off, or at once by an admin — starts cancelling every subscription
  that could still bill the moment it is asked for (retried until Stripe
  confirms), and removes the history at the
  purge, in the same final step that removes the account itself; a purge
  that fails part-way is recorded and retried. A billing
  dispute holds the purge until it is settled. (See
  [chapter 9](./9-accounts-and-auth.md#when-an-account-is-deleted).)

**Admin → Billing** shows whether the server has confirmed which Stripe
account it is talking to, separately for test and live mode. Switching between
test and live is refused, with the reason, unless the target mode's account
checks out first, and the dev app refuses live mode outright. After a switch,
memberships and Hypium bought in the other mode stop counting, and count
again if it is switched back; nothing is deleted, and free or admin-granted
Hypium counts in both. Once an account is confirmed, the server still has to
register the webhook Stripe sends its events to (a subscription starting, a
refund); until that finishes, the status reads **Account verified — Stripe
setup not finished**, with the step that failed if one did, rather than an
unqualified "verified". The status covers only the server instances it has
sampled, so one instance looking healthy doesn't prove every instance is.

**Admin → Billing → Check against Stripe** is where the daily check reports.
Once a day, with nobody starting it, the server reads Stripe, compares it with
our own records in both directions, and puts right what it can, exactly as
the lost Stripe message would have: access that should have ended is ended,
access that should exist is restored, a payment never recorded is recorded,
and Hypium is granted or taken back to match what was paid or refunded.
It also replays the lost messages it safely can. Every change is in the admin
History. What it cannot fix waits on the panel, each item saying what is
wrong, why it was not fixed and what to do; each also raises a phone alert
once, and keeps the site's health check red until a later check confirms it
is resolved. One kind waits on purpose: if a single run would end access or
take Hypium from more than five members (a setting), none of those removals
is made and the admin is asked to confirm, since that many at once is more
likely a fault than a coincidence. **Check now** and a per-item **Repair from
Stripe** are there for an admin who wants them, never required. Beside it, the
**Missed Stripe events** list shows, for the mode it names, any message Stripe
holds that never reached us, with a Replay button. Every hour the server
also sends itself one harmless test event through Stripe, to prove Stripe's
messages still arrive (see [chapter 11](./11-admin-console.md#watching-the-machinery));
one of those that went missing is labelled in this list as the delivery
check's test event, not a member's payment, and so is its line in the
Payment history once an admin has re-sent it. That Payment history
lists every check against Stripe, re-sent missed event, repair and offers
apply, newest first: five at
first, Show more for the rest already loaded and then Show older.
Opening a record shows everything it holds in words, each Stripe id linking
to that object in Stripe's dashboard in the record's own mode; a record that
never recorded its mode shows the id without a link. The admin dashboard's
"Needs you" list shows payment items waiting and the past week's automatic
fixes.

**Admin → Refunds & Disputes** lists refund and chargeback activity, and
carries a small status strip for the background job (below). Admin → Users
shows every user's live, current tier on a fresh list load, regardless of
that job — the strip reports the *internal* projection catching up, not a
fresh load of that screen. (Saving an unrelated field on an already-loaded
row is a narrower exception — see *Boundaries & known limitations* below.)

### The machinery

Every source of membership — a subscription, a lifetime purchase, an admin
grant — is one row in a table of **[entitlement sources](../ai-context/glossary.md#entitlement-source)**. Whenever a source
changes, the system asks, right then, whether *any* of a user's sources
currently qualifies and stores the answer: no unresolved dispute, correct
lifecycle status, and — for the two Stripe-backed source types only — an
[allowlisted product](../ai-context/glossary.md#allowlisted-product); an admin grant is authorized by the admin's own action
instead, not by a purchased product. A `membership_tier` column still
exists on the user, but it's that computed answer, not a hand-set value — the
one exception is a stored expiry: a request checks the stored tier against a
stored deadline, so a grace window that has quietly passed still demotes the
user immediately even before the next event recomputes anything. Essentially
nothing writes the tier column directly — no request re-asks every source
from scratch just to check who's logged in. (Reinstating a deactivated user
used to be the one exception; it was retired in launch Phase 5.)

Every write to a Stripe-backed entitlement source — a webhook telling us a
subscription changed, a route handling a cancel/reactivate click — goes
through a lock that prevents two things from writing the same source at
once, and (for most of these paths) a retrieval of the current truth from
Stripe first, never trusting a value someone merely claims. The one
exception is a refund: Stripe signs the webhook payload itself, so the
refund amount is applied straight from that signed event rather than
re-fetched. An admin grant is different on purpose: the admin *is* the
authority for that source, so
granting or revoking one skips that lock — though it still briefly waits
behind the user's own row lock if something else is recomputing their tier at
the same moment, and behind the one-active-grant constraint if another grant
for the same user is mid-flight.

The full mechanics — the trust boundary, the locking, the grace-window
calculation, why a lost chargeback is permanent — are
[`membership-entitlements.md`](../ai-context/membership-entitlements.md); this
chapter stays at the product level.

## Why it works this way

Before this model, `membership_tier` was a plain column that roughly fifteen
different pieces of code wrote directly — a webhook handler here, a route
there — each with its own idea of what else needed checking first. A refund
handler that forgot to check for a second, still-valid subscription would
incorrectly strip access; a grant path that forgot to check for a dispute
hold would incorrectly restore it. Every bug that turned up was the same bug
in different clothes: **the tier was assigned, not derived, so it could be
assigned wrong.**

Moving to "compute it from what's actually true right now" removes the whole
category. There's nowhere left for a handler to forget a check, because no
handler decides the tier anymore — one shared calculation does, and every
handler's only job is to keep the underlying facts (the entitlement sources)
correct.

Comping via a recorded grant rather than a synthesized fake purchase exists
for the same reason David's earlier audit flagged: a comp used to be written
as a $0 payment with a made-up payment id, which meant anyone looking at
payment records — including reconciling actual revenue later — couldn't tell
a comp from a real sale.

**Every deployment names the Stripe account it expects, and the server checks
it before doing anything with payments.** This came from a real incident
shape (#571): a Stripe key put in the wrong setting still reached, and
changed, the wrong account. Now nothing that charges or changes anything at
Stripe can run until the account behind the key is confirmed. The two kinds of failure are treated
differently on purpose. If Stripe confirms the account is the *wrong* one,
the server refuses to start — that is a definite misconfiguration an operator
must fix. If Stripe simply can't be reached, the site starts without payments
and keeps checking — an outage at Stripe should never take the whole site
down.

## Boundaries & known limitations

- **What a member's AI work costs us never limits them.** Each picture, check
  and Max it is recorded, and no figure per Hypium refuses anyone. One backstop
  stops a runaway account for the rest of the day: past $10 of AI cost no
  purchase paid for, or the figure on its Billing tab (*Daily AI stop*), its
  new AI work waits until tomorrow and its Hypium is untouched. David's phone
  rings at $5, and again at the stop.
- **Spend recorded during a past pricing outage is permanently missing, and
  is not reconstructed.** This used to be a live gap: a generation priced from
  our own cost estimate rather than a real provider rate was
  not added to the member's spend record at all, so
  during an outage the recorded total stopped growing while generating
  continued. That is fixed — an estimated generation is now recorded at the
  estimate, so the running total keeps moving whether or not a real price was
  available. What cannot be fixed is the past: entries that were never written
  are simply absent, and we deliberately do not go back and invent them, since
  there is nothing to reconstruct them from. A member's historical total may
  therefore sit below what they actually used, by however much went unrecorded
  while the gap was open.
- **A spend history is a good estimate, not a bill.** Nothing recorded is an
  actual charge reconciled against the provider. Most entries are worked out
  from the provider's published rate for that job's settings, which is close.
  But when a job's rate couldn't be looked up, it falls back to our own
  configured cost figure instead, and older entries don't say which kind they
  are. Every entry written from now on carries that distinction —
  it records whether its figure came from the provider's own rate or from our
  configured estimate — but entries written before that change don't say, and
  a later step works out what it can for the ones already on file. So a
  member's spend total is approximately right, and for older entries the
  record still won't tell them how precise any individual one was.
- **The grace window's deadline can go unset, in one rare case — but only the
  first time.** If the system can't pin down exactly when a subscription's
  failed-payment run actually started — an incomplete Stripe invoice page, an
  ambiguous episode boundary — and this is a fresh episode with no deadline
  already on file, it keeps access rather than guess at a deadline and risk
  cutting off someone who's still paying, so the window is unbounded until an
  authoritative refresh resolves it. If a deadline was already set for this
  episode, an unresolvable refresh instead leaves that deadline exactly as it
  was — which demotes the user on schedule if it has already passed, same as
  any other stored deadline. Either way, the case is logged for follow-up
  rather than silently accepted.
- **Switch to Annual assumes the membership item is the subscription's first
  item.** For the ordinary case (one item) this is exact. If a subscription
  carries a non-membership add-on listed before the membership item — a shape
  the entitlement verifier explicitly supports and is tested against — the
  switch routes inspect and mutate the *first* item rather than finding the
  actual membership one, so the switch can be rejected based on the add-on's
  interval, or can replace the add-on while leaving the membership item on
  its original plan.
- **A lost Stripe message is put right by the next daily check, not at
  once.** If Stripe can never deliver a message (a cancellation, a refund, a
  purchase), the member's access and Hypium stay as they were until the
  daily check finds it, usually within a day; a check that cannot read all of
  Stripe changes nothing and tries again within the hour. What it leaves for
  a person includes removals over the five-member brake, a payment it cannot
  tie to any account, a record naming something this Stripe account does not
  have, a member with two memberships that can each bill (the panel says to
  cancel the extra one in Stripe), and a repair that failed or was refused. Stripe message types we do not act on are recorded
  as "ignored", so the log never reads as if they were handled.
- **The stored tier column itself can lag reality between [background sweeps](../ai-context/glossary.md#entitlement-sweep)
  — a failed or delayed sweep run stretches that lag further — and it can
  surface on the admin screen, though never in a way that affects access.**
  (See the deep spec for the sweep's cadence and failure handling.) Access is
  never affected: a lapsed grace window demotes a user's access immediately,
  on every request, because the deadline check happens live regardless of
  what the stored column says. Admin → Users' own list load computes the
  same live answer, so what an admin sees there is current at load time —
  but saving an unrelated field on that user (editing a display name, say)
  returns the raw stored row in its response, and the screen replaces the
  list entry with it verbatim; if the sweep hasn't yet caught up, that
  overwrites a correctly-demoted display with the stale stored tier until
  the next full refetch. The sweep's own status strip on Admin → Refunds &
  Disputes exists specifically to report the underlying internal drift, not
  this display-level side effect of it.
- **Right after a plan switch, the panel can show the old plan if our own
  update didn't complete.** The panel trusts our own records over the slower
  Stripe copy, which is right in the common case. If the switch went through at
  Stripe but our record of it failed to update (Stripe briefly unreachable at
  that moment), the panel keeps showing the old plan and renewal date until
  something refreshes it. Accepted by David (2026-09-28); the daily check now
  bounds it, since a stored plan or renewal date that differs from Stripe's
  is one of the things it corrects.
- **The customer portal (managed by Stripe) still uses Stripe's default
  configuration**, not a custom-branded one. Independent of everything above;
  deliberately left for separate work.

## Going deeper

- [`membership-entitlements.md`](../ai-context/membership-entitlements.md) —
  the full model: source types, the trust boundary, concurrency, grace-episode
  math, the reader inventory, the daily check against Stripe.
- [`decisions.md`](../ai-context/decisions.md) — why reconciliation was
  first deferred and then made automatic (2026-12-03), why dispute alerts can duplicate rather than risk going missing,
  why a config write locks the whole related set.
- [`stripe-payments-audit-findings.md`](../ai-context/stripe-payments-audit-findings.md) —
  the original audit; now history, but the record of what this model replaced.

**Next:** chapter 11 — [`11-admin-console.md`](./11-admin-console.md), the admin
surfaces and what each one is for.
