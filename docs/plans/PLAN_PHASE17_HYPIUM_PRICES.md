# Launch Phase 17, Plan 2 — Hypium and the launch prices

Workstream: Issue #1566. Plan 2 of three (Q56: 1). Plan 1 is
`PLAN_PHASE17_UX_POLISH.md`; plan 3 is members-only looks and "Max it".

## Summary for David

1. **Problem.** The product still says "credits", sells at placeholder prices
   that differ between Stripe, the tests and the documents, and the redo you
   adopted with the prices does not exist.
2. **What you get.**
   - Every screen a person reads, admin included, says **Hypium** (Hy), with
     the three coins and the element's lore in help. A build check stops
     "credit" coming back.
   - The launch offers in all three Stripe accounts (two test, one live):
     pack 10 Hy for $2.99, several packs in one checkout; Legendary $4.99 a
     month with 20 Hy; annual $39.99 with 240 Hy up front. An admin screen
     compares each account with the approved list and, on a confirmed click,
     makes it match. An offer that does not match the list cannot be bought.
     The Seed stays on test cards; preparing the live offers does not turn
     real payments on.
   - Pricing shows monthly first, no cents per picture, "Save 17%" and "Save
     33%", and "Hy never expire" on every paid card.
   - **The redo.** Once each membership month, every Legendary member can
     return one Overhype delivered during that month for 1 Hy. The allowance
     renews on their own anniversary of joining. An unused return expires,
     but a Hy already claimed stays in their balance and can be spent on any
     picture. If their balance is below zero, it reduces what they owe.
     Pricing mentions the redo only once it works.
   - "Something wrong with this picture?" on your own Overhype opens the
     contact form. For a picture that arrived unusable, support adds 1 Hy
     after review, whether it was bought, free or a redo.
   - Existing balances and subscriptions are untouched; the free first
     picture stays.
3. **What it leaves out.** Members-only looks and "Max it" (plan 3), pack
   purchases in the funnel analytics, app-store billing, sales tax.
4. **Questions for David.** None open. **Q69: 2** (David, 2026-12-13): a
   returned Overhype stays, and so do its links; the redo is one extra Hy a
   month for a member who made a picture that month.
5. **How you'll check it.** Buy three packs in one checkout and see "30 Hy
   added"; buy more than ten packs at once; join monthly and see 20 Hy; read
   Pricing, Profile and help; return an Overhype and see 1 Hy come back, then
   see the redo unavailable until your next month; report a broken picture;
   press "check" and "apply" on the admin offers screen.
6. **Costs and risks that are yours.**
   - The app gains the power to change Stripe's offers (your Q62: 2).
     Applying to the live account is on the irreversible list: I ask each
     time.
   - Each redo costs about 8 cents (one more picture). For a complimentary
     member nothing was paid for it (your Q64: 2), and the picture it buys
     counts toward the automatic AI spending pause as unpaid work.
   - One checkout can now be as large as 99 packs, $296.01 (your Q68: 2); a
     disputed payment of that size takes back up to 990 Hy.
   - The live Stripe offers are prepared before the Seed, on your word; real
     payments still start at Soft launch.
   - Building starts after Plan 1's last increment.

## Problem

Members read "credit" on about 74 client strings, 8 server messages, one
email, six help pages and the Terms; admins on about 183 lines. David renamed
the currency Hypium (Q44, F55) and adopted launch prices (Q48: 1) that exist
nowhere: `product-strategy.md` says pack $4.99/30, monthly $4.99/40, annual
$34.99/400; the two Stripe fakes, the browser fixtures and the tests each
carry other values; no code or check knows what the catalogue should be. Pack
checkout sells exactly one pack. The Pricing page defaults to annual and
prints cents per Overhype. The redo is promised by both memberships and has no
implementation.

## Direction

`PLAN_GET_TO_LAUNCH.md` §3, Phase 17 (every journey feels finished before
launch) and `product-strategy.md`, *What is paid*. This plan makes true: the
paid layer a Seed member meets has its final name, its final prices and every
benefit the price cards promise.

## Product Intent

1. The currency is Hypium everywhere a person reads it; short form Hy; an
   element with symbol Hy, atomic number ∞, atomic mass Exaggerated, naturally
   occurring only in Legends. Its icon is the six-sided coin in three
   drawings: soft corners for the balance, thick on Pricing, a stack on packs.
2. The catalogue: pack $2.99 for 10 Hy, quantity selectable in one checkout;
   Legendary monthly $4.99 with 20 Hy each paid month; Legendary annual $39.99
   with 240 Hy up front; one redo each membership month for every Legendary
   member; one free picture per verified account.
3. The redo (David, 2026-12-13: "we should just let them have an extra free
   Hy that they can invoke to essentially 'return' an image that they weren't
   happy with for a credit"): once each membership month a Legendary member
   returns one Overhype and gets 1 Hy back, spent on anything. No
   carry-forward. A failed picture is fixed for everyone and is not the perk.
4. Pricing: no cents per picture; savings as a percentage; monthly first and
   recommended; Legendary's card leads with the perks, then "20 Hy every month
   — twice a pack. One redo each membership month. Save 17% on included Hy versus
   packs."; annual "Save 33% versus 12 monthly payments"; every paid card says
   Hy never expire; billing and cancellation terms plain on the card.
5. Before the Seed: test-card buyers pay these prices; complimentary Hy is
   told apart from bought Hy; no conflicting placeholder price survives; a
   failed picture is defined for members, with a way to report one.
6. The record is written: `decisions.md`, `product-strategy.md`, the glossary,
   `membership-entitlements.md`, `launch-definition.md`, member help, the
   Manual.

## Must Not Change

- One balance; Hy never expire; one Hy makes one picture; the free picture's
  rule; an undelivered picture's Hy comes back.
- The ledger: append-only, lots, exactly-once, one writer, mode-following;
  terms frozen at sale; refund and dispute handling; the daily check's
  existing findings and repairs.
- What Legendary unlocks today, and how the tier is derived.
- Internal names: tables, columns, ledger kinds, routes, Stripe metadata keys,
  code identifiers and URL parameters keep "credit".
- Plan 1's work: the Legendary mark and advertised perks (its increment 5),
  the history box (its increment 7), the failure-copy table, the voice.
- No existing balance, purchase or subscription is rewritten. A subscription
  already sold keeps the terms frozen at its sale.
- The Pricing page's first-screen comparison (`PLAN_PRICING_PAGE.md`): every
  offer's button on the first screen at phone, iPad and desktop width.

## Settled Decisions

- Q43: 1, Q44, Q48: 1, Q52 and the ruled-out list (weekly plan, second pack,
  founder or lifetime price, intro discount, ceiling on Hy, 25 Hy a month) —
  Issue #1566, comments of 2026-12-11 and 2026-12-12.
- Q61: 1 admin says Hypium. Q62: 2 the software sets the catalogue; Claude and
  Astra recommended hand setup with a read-only check. Q64: 2 every Legendary
  member gets the redo; Claude and Astra recommended paying members only.
  Q65: 1 a broken picture goes to support. Q66: 2 the redo returns on the
  member's own monthly anniversary; both recommended the calendar month.
  Q68: 2 up to 99 packs in one checkout; Claude recommended 10. Q63 and Q67
  are superseded by his redefinition of the redo as a return for 1 Hy: no
  photo, fact or joke rule remains. (David, 2026-12-13.)
- The Seed stays on test cards (`launch-definition.md`, "Stripe stays in test
  mode"): "seed buyers pay these prices" is test-card purchases at launch
  prices.
- Pre-seed, a Terms change is an editorial version nobody re-accepts
  (`decisions.md`, 2026-11-28). No rollout flags (`agent-working-rules.md`).
- **Inventory oracle for the rename** (run on `origin/main` 86476c3):
  `git grep -i 'credit' -- artifacts/overhype-me/src artifacts/api-server/src
  lib/api-zod/src docs/manual/help docs/legal ':!*.test.*' ':!*__tests__*'
  ':!artifacts/overhype-me/src/generated'` printed 1,195 lines in 143 files.
  Most are identifiers, which stay. The class "a string a person reads" has no
  complete textual signature, so the scope is not claimed from this search:
  the enforcement is the check in *Proposed Design*, A3, and the list is
  re-taken after Plan 1's increment 7 merges, because Plan 1 is still writing
  copy.
- Membership sources can overlap: an admin-granted or lifetime member may
  also subscribe, and two simultaneous checkouts can both complete (the
  daily check reports it; `membership-entitlements.md`, *A second membership
  is refused at checkout*). The redo's anniversary therefore follows the
  member's uninterrupted Legendary membership, not any one source (C2). A
  technical rule, not a question.
- The redo keeps the adopted limit that the Overhype was delivered during
  the current membership month (Q48's definition); David's redefinition
  removed the drawing restrictions, not that one.
- Pack quantity uses Stripe's hosted quantity picker, 1 to 99 (Q68: 2).
- Paid and unpaid are the only two funding answers the cost ledger and the
  AI pause know (Phase 11, 2026-12-02); this plan adds no third.
- The $0.30 per-Hy cost backstop is unchanged: it bounds exceptional engine
  spend, not margin.
- Now: everything in *Product Intent*. Next: pack purchases in funnel
  analytics; plan 3. Never here: app-store billing, sales tax, price
  experiments.
- Ceremony: sensitive (payments, entitlements; a schema change). Full feature
  ceremony, production phase; migration review on increment 3.

## Source-of-Truth Analysis

- **The catalogue.** Today Stripe alone holds it, per account, and nothing
  says what it should be. This plan adds one definition in the repository
  (the three offers: name, amount, currency, interval, tags, Hy). Stripe
  stays the source of the actual objects and of the terms frozen at a sale.
  The definition is the test of whether an offer **may be sold**: Pricing,
  both checkouts and the annual-switch preview and commitment classify the
  Stripe object they are about to use against it and refuse a mismatch (B4).
  Fulfilment of anything already sold never consults the definition.
- **The currency's name.** One client module and one shared module
  (`@workspace/api-zod`, beside `CREDIT_KIND_WORDS`) hold the words; server
  member messages and emails read the shared one. Plan 1's `creditWord.ts`
  becomes the client module rather than gaining a sibling.
- **The redo allowance.** The ledger is the only source: a redo is one grant
  row, and "used this month" is the existence of that row for the member's
  current month. No second table.
- **Whether a picture was paid for.** Still two answers, read from the lot a
  picture draws on (C4).

## Proposed Design

### A. The rename (increment 1)

A1. **The rule.** Text a person reads uses "Hypium" for the currency as a
mass noun and "Hy" after a number ("10 Hy", "1 Hy"); never "Hypiums", never
"a Hypium". The pack is a "Hypium pack". Two senses of "credit" are not the
currency and stay: a Stripe proration credit in the plan-switch preview, and
"credited to a former member".

A2. **Surfaces.** Member client, admin client, server member messages, the
statement words, the support-access email, the six help pages, the Terms
(`docs/legal/terms.md`, a new editorial version and lock entry; no
re-acceptance), Stripe product names (through B). The help page becomes
"Hypium and membership"; its slug and the passage slugs `HelpTip` names change
with it, and the old help address and old passage links answer with the new
page. Admin help's sources in `docs/manual/` and server-produced admin
findings are in scope (Q61: 1). The lore appears
once, in the help passage "What is Hypium?".

A3. **Enforcement.** A repository check on the pattern of
`scripts/check-member-error-text.mjs`: in the client source, the shared words
module, server strings bound for a person, help and legal sources, the word
"credit" inside a string literal, JSX text or prose fails the build unless
the line is on an allowlist that names it and says which non-currency sense it
is; singular and plural both. An allowlist entry excuses the named sense on
that line, never the whole line, so visible copy beside a technical
identifier is still read. It is a detector for the habitual shape, not a
proof; identifiers and comments are outside it by construction.

A4. **Icons.** Three components from the SVG sources in Issue #1566: balance
(header chip, Profile card), Pricing cards, packs and "Get more Hypium". Each
has a text alternative ("Hypium"); the coin never stands alone for a number's
unit without "Hy" in text reachable by a screen reader.

A5. **Docs in this increment.** `decisions.md` (prices; Hypium, lore, icon;
Q61 to Q65 with the two dissents; the walk's standing rules that are not yet
there), `product-strategy.md` (placeholders replaced), glossary (Hypium, Hy,
Hypium pack, redo), `membership-entitlements.md`, `launch-definition.md`'s
stale payment paragraph, the Manual chapter.

### B. The catalogue, checkout and Pricing (increment 2)

B1. **The definition** names exactly three sellable offers and their Stripe
shape, including product names ("Hypium pack", "Legendary"), and one
classification function over a Stripe price and its product: matches, differs
(which field), or not an offer. Everything below uses that one function.

B2. **Targets.** There are three: the development sandbox, the production
sandbox and live. Development administers its own sandbox. The published
application can compare and apply its sandbox **and** live through a narrowly
scoped catalogue client that verifies the configured account for the selected
target before any call. Preparing the live offers leaves the application's
payment mode, memberships and active catalogue mirror unchanged. A live apply
needs David's separate word each time (irreversible list).

B3. **Comparison** reads the target's Stripe catalogue directly and
completely and reports, per offer: matches; missing; differs; and any other
active sellable price carrying the membership or pack tag ("extra"), with
each product's default price, any shared product, any payment link that
uses an affected price, and customer-visible descriptions or unit labels
that state a conflicting amount or currency. For the active target it also reports whether the
mirror the app sells from agrees with Stripe. The daily check gains one
finding kind for the **active** catalogue and its mirror; it never repairs,
and a catalogue read failure is its own outcome: it neither suppresses the
daily check's existing repairs and replay nor clears an outstanding
catalogue finding. A successful direct comparison of each of the three
targets is recorded before the Seed; the live mirror is verified when the
application is switched to live, before a real purchase is accepted.

B4. **The sale gate.** Display and purchase are gated separately. Pricing
(`GET /stripe/plans`, which reads the account-scoped mirror) lists only
mirrored prices the classification calls a match. The pack checkout, the
membership checkout and the annual-switch preview and commitment re-check
the current Stripe object, which they already retrieve, before proceeding. A
mismatch is refused with "this offer is being updated, refresh" and is never
sold at terms the definition does not name; a stale display can briefly show
an offer checkout then refuses. The classification requires ordinary
per-unit billing (no `transform_quantity`, per-unit `billing_scheme`), so a
price with the right nominal amount and a transformed quantity is not a
match; the mirror projection (`stripeStorage.ts:200-248`) gains the fields
the classification reads. Both checkouts name the catalogue currency
explicitly, and the paid-line verification checks currency beside quantity
and amount, so an offer cannot pass the USD comparison and charge another
configured currency. The cost report's
own list of pack prices (`costLedger/report.ts:203-220`) reads the same
classification. Sales made before this ships, their renewals and their open
checkouts are fulfilled by today's historic rules, unchanged. *Settled by
the read-only inventory:* whether any target's customer portal allows plan
or quantity changes; if one does, that purchase path is brought under the
gate or switched off in the portal before "every new offer is covered" is
claimed.

B5. **Apply** is an admin action behind the existing Stripe administration
permission, with a typed confirmation naming target and mode, shown the
comparison's affected payment links first, and an audit record of who, when,
which target and what changed. Order and limits:

- replacement offers are created and verified **before** anything is retired;
- then every "extra" or "differs" sellable price is archived (prices are
  immutable; a changed amount is a new price);
- a wholly superseded Overhype product may be archived where Stripe requires
  it (a default price must be active), **keeping its metadata and identity**,
  because `credits/membership.ts:137-158` can take grant terms from historic
  product metadata; an offer that shares a product with an obsolete default
  price is handled by moving that product's default to the retained price,
  the one permitted product update, and nothing else on a historic product
  is edited;
- products without an Overhype tag are never touched; no subscription,
  customer or payment is touched;
- convergence does not rest on idempotency keys (Stripe caches failures and
  expires keys): each run re-reads the complete catalogue, recognises a
  product created before its price, reuses any object that already matches,
  and gives each distinct creation its own operation key;
- afterwards, **for the active target only**, the mirror is refreshed for
  every changed or stale id by targeted retrieval, including on a repeat
  apply where Stripe already matches (applying to live while the published
  app is in test mode leaves its test mirror alone), because the sync library lists active prices only and a missed
  archive event otherwise leaves an obsolete active row.

The archival rules above are finalised against real data: the comparison
ships first (B3 is read-only), its output for the three targets is read, and
any shape the rules do not cover is added before apply ships. *Unable to
verify now: the three external catalogues' default prices, shared products
and tags; the comparison's first run settles it.*

The Stripe access layer widens by exactly the calls this needs, and the
catalogue module is their only caller, held by the provider-seam check.
Admin Billing's product mapping and checklist read the same classification
(today a one-time pack is labelled Legendary for Life,
`billing.tsx:432-435`).

B6. **Quantity.** The pack line allows 1 to 99 (Q68: 2). Terms frozen
at checkout are per pack; the grant verifies the paid line is the frozen
price at a quantity in range and the amount is price times quantity, then
writes **one** purchase and **one** lot for the totals. Three packs: one
$8.97 payment, 30 Hy, exactly once across confirmation, webhook-first
delivery, the daily check's repair and a replay. The confirmation answers
with the verified amount of this purchase, separately from the balance, so
"30 Hy added" is true with an existing balance or on a replay. Sessions
created before this ships still grant. Refund and dispute reversal stay
proportional to the purchase.

B7. **Pricing.** As *Product Intent* 4, less the redo sentence, which
increment 3 adds with the redo. Savings are computed from the catalogue on
sale, never typed: monthly against two packs' Hy (17% at launch values),
annual against twelve monthly payments (33%), whole percent; zero or negative
shows no badge. Profile's switch-to-annual saving is computed against what
that member actually pays, and omitted when unknown. Every paid card and the
pack list state that Hy never expire and are not refunded on account
deletion.

B8. **Placeholders.** The two Stripe fakes, browser fixtures, tests and docs
carry the launch catalogue, except fixtures that deliberately hold older
terms to prove a sold subscription keeps them, each saying so. The fakes gain
a default price on a product, which the real dashboard creates and today's
fake omits.

B9. **Complimentary Hy.** The ledger already separates admin grants from
purchases; this increment confirms the member's statement and the admin panel
word them apart, and changes nothing else.

### C. The redo (increment 3)

C1. **What it is.** A Legendary member picks one of their own Overhypes and
returns it; 1 Hy is added to their balance. That Hy is ordinary: it never
expires and makes any picture. Nothing about the next picture is constrained,
so no part of the picture pipeline, the photo lifecycle or settlement
changes.

C2. **Who and when.** All of: Legendary now, by the existing membership
rules, grace and Stripe mode included; the Overhype is theirs, was delivered,
and was delivered within their current membership month; they have not used
a redo in that month. **The anniversary follows the start of the member's
uninterrupted Legendary membership.** Adding, changing or losing one source
while another keeps the member Legendary (an admin grant withdrawn while a
subscription continues, a monthly-to-annual switch, two overlapping
subscriptions) neither moves the anniversary nor restores a used redo. A
genuine lapse followed by rejoining starts a new one. The start is the
moment the member became Legendary, not the moment a row was created
(`membershipEntitlements.ts:209` records creation; `membershipRefresh.ts:
810-841` distinguishes activation). It is established through the existing
membership derivation; if history cannot supply it reliably, it is stored
alongside that derivation and existing members are initialised from verified
activation or grant records. Months turn on that day of each month in UTC (a
start on the 29th to 31st falls on the last day of a shorter month). An
unused month's redo is gone when the month turns. A return is allowed at any
balance, a negative one included. A suspended account cannot return.

C3. **Exactly once, from the ledger's own key.** A redo is one grant row of a
new kind, a lot of its own, whose reference names the member's membership
month. The ledger's existing uniqueness on kind, reference and lot is the
construct that makes a second redo in the same month or a double click a
no-op. The row also carries the returned Overhype's identity and the request
id, so a retry after a lost response is recognised and answered with the
original success (even after the month turns or the picture is gone), while
a request to return a different picture in the same month is refused and
leaves that picture untouched; a lost response is never answered with a
definite "nothing happened". It is written only by the ledger's one writer,
which, under the existing account lock, settles any deficit after granting,
as the other grant writers do.

C4. **Funding and mode.** The redo lot's funding (paid when a bought
membership source qualifies the member at the grant, unpaid when only a
complimentary or unverifiable one does) and its Stripe mode are stored on
the lot at grant time and survive later cancellation, revocation and mode
changes. `pictureFunding` keeps its two answers and reads the stored one.
`visibleInMode` (`credits/mode.ts:58-61`), which today knows a lot's mode
only through `credit_purchases`, is extended so a redo lot and every row
naming it follow the stored mode: a redo earned on a test-card membership is
invisible in live; one earned on an admin-granted membership is neutral
across modes. Purchase records and purchase reversals stay separate from it.

C5. **The returned Overhype stays** (Q69: 2). Nothing happens to it or its
links; the return is only the grant. The picture's own ledger spend is never
touched (migration 0173): the redo is a new grant, not a reversal.

C6. **Refunds and disputes.** A redo lot belongs to no purchase and gets no
reversal of its own. It can still repay a deficit (Phase 7 Q4): a member who
spent all 20 monthly Hy, got 1 Hy by redo and then had the membership
refunded ends at -19, the redo's Hy having covered one of the 20 owed.

C7. **Surfaces.** On the member's own Overhype page and its Library tile
menu: "Return for 1 Hy" when eligible, with a confirmation that the picture
stays; when not eligible, one line why (used
this month, with the date it returns; made before this membership month; not
Legendary, with the matching upsell per Plan 1's rule). Profile's membership
section shows whether this month's redo is available and the date the next
one arrives. The statement shows "Redo — 1 Hy back for a returned Overhype".
Pricing and help gain the redo sentence: "One redo each membership month:
return an Overhype you're not happy with and get its Hy back."

### D. A broken picture (increment 3)

The member's own Overhype page offers "Something wrong with this picture?",
which opens the existing contact form with the bug category and the Overhype's
link filled in. Help defines the line: a picture that did not arrive gets its
Hy back automatically; a picture that arrived unusable (subject missing, badly
corrupted) is made good by support, who add 1 Hy after review, with a note,
through the existing admin adjustment, for a bought picture, a free one or a
redo alike;
a picture you simply do not like is what the redo is for. No new queue, no
automatic judgement, no automatic return.

## Data Model and Migration Impact

Two migrations, each under migration review.

**Increment 2:** the daily check's finding kind is constrained in the
database (`stripe_check_items_kind_chk`, migration 0205) and in
`lib/db/src/schema/stripeCheck.ts`; the new catalogue kind extends both. No
row changes; old code never writes the new value; rollback restores the old
constraint while no row carries it.

**Increment 3:** the ledger's set of kinds gains the redo grant: in
`CREDIT_LEDGER_KINDS`, among the lot kinds, in `CREDIT_KIND_WORDS`, and in
the database, where migration `0186_membership_credits.sql:30-43` holds the
lot-shape and admin-provenance checks that must both admit a new system
grant. The lot's funding and mode (C4) are stored columns written only for
this kind. No redo row exists to backfill. **The anniversary may need one:**
if the membership start cannot be derived reliably (C2), a stored start is
added and existing Legendary members are initialised from verified
activation or grant records, with counts of initialised, skipped (no
verifiable record, treated as starting at initialisation) and failed rows
reported; re-running it changes nothing. Old code never writes the new kind;
rollback restores the old constraints while no row carries it; once rows
exist, a forward fix. The append-only trigger, the one-writer check and the
unique key are unchanged.

## Admin/User UX Impact

- Rename: every state of the balance chip, Profile card, statement, Pricing,
  the picture flow, the no-Hy and paused messages, admin panels.
- Admin offers screen: per account, per offer: matches, missing, differs,
  extra; mirror in step or behind; apply in progress, applied (what changed),
  failed part-way (what was done, safe to press again), nothing to do;
  Stripe could not be read (said as such, not as a difference); payment
  links that would be affected. The target and mode are named in words on
  the screen and in the confirmation.
- Checkout return: "30 Hy added" for the quantity bought; the existing
  "arriving shortly" state when the grant has not landed.
- Redo: eligible; confirming (what will happen to the picture and links);
  returned ("1 Hy back"); not eligible with the reason and the date the next
  redo arrives; failed (nothing removed, nothing granted, try again).

## Security, Permissions, and Validation

- Apply and compare: admin-only on the server, the existing Stripe
  administration permission, typed confirmation checked server-side, audited.
  The definition is code: no request body can name a price, amount or
  product. Live credentials remain usable only in the published deployment
  (`stripeClient.ts`), unchanged.
- Quantity: the server sets the allowed range; the grant trusts only the paid
  line Stripe returns, never the client.
- Redo: every eligibility term is decided on the server from stored records;
  the client sends only the Overhype's id and a request id. The Overhype must
  belong to the caller.
- The wording check and the redo's eligibility rule are choke points, each
  with one home.

## Testing Plan

Runners per `docs/tests/TESTING.md` (API integration suite, frontend unit
suite, browser smoke shards). Invariants proved, each with its negative case:

- Wording: the check fails on a planted currency "credit" in each surface
  kind and passes the two allowed senses.
- Catalogue: comparison classifies matches, missing, differs, extra against
  the fake accounts, and reports a read failure as its own outcome without
  suppressing the daily check's repairs; apply converges from empty, from the
  old placeholder catalogue (default prices and a shared product included),
  from a product created without its price and from a half-applied state; a
  second apply changes nothing in Stripe and still refreshes a stale mirror
  row; historic product metadata is unchanged after apply; an old sale
  renews and grants its terms with a snapshot, **without a usable snapshot**,
  and from a still-open old checkout; a live comparison leaves mode,
  memberships and mirror untouched.
- Sale gate: a price whose product metadata no longer matches is not listed
  and cannot be checked out or switched to, at each of the four entry
  points.
- Quantity: n packs grant n times the frozen Hy once across confirm, webhook,
  repair and replay; a line outside the range, at another price, or with a
  mismatched amount grants nothing; a pre-change session grants; a partial
  refund and a dispute reverse proportionally; the confirmation reports this
  purchase's amount with a prior balance and on replay; the hosted request
  carries the range.
- Pricing: savings equal the catalogue's arithmetic for the launch values and
  for a catalogue where the saving is zero; first-screen comparison holds at
  the three widths (existing browser checks, updated).
- Redo: one per membership month under concurrent requests; a retry after a
  committed return reports the original success, also after the month turns;
  a competing request for another picture is refused and leaves it
  untouched; not Legendary, someone else's Overhype, an undelivered one, one
  delivered before the current membership month, a second in the month, a
  suspended account are each refused with their reason. Continuity: an admin
  grant withdrawn while a subscription continues, a monthly-to-annual
  switch, overlapping subscriptions and recovery within grace keep the
  anniversary and do not restore a used redo; a real lapse and rejoin starts
  a new one; starts on the 29th to 31st. An admin-granted and a lifetime
  member are eligible. The returned Overhype's own spend row is unchanged.
  The existing mode-switch cases extended to a redo grant, its spend, a
  failed picture's return, deficit repayment and release, the statement
  reconciling in both modes; a membership refund after a redo ends at the
  balance C6 states; a picture drawn on a redo lot is paid or unpaid by its
  stored funding in the cost report and the pause.
- Catalogue inputs: a price with a transformed quantity or another currency
  is refused through the actual mirrored read and at checkout.
- Through the interface: the contact form opens with the bug category and
  the Overhype's link, and no Hy is granted by reporting; the redo's
  confirmation, result and unavailable states.
- UAT (David, judgement only): how the words and coins read on Pricing,
  Profile and help; whether the redo reads clearly before buying and at the
  confirmation;
  whether the admin offers screen tells him what will happen before he
  presses apply.

## Implementation Steps

Built after Plan 1's increment 7 merges; one pull request each unless noted.

1. **The rename**: words modules, surfaces, icons, help and slugs, Terms
   version, the check, the docs (A).
2. **The catalogue**, in three pull requests: (a) definition, comparison,
   daily finding and the admin screen, read-only; its output for the targets
   is read and B5's rules finalised; (b) apply, the mirror refresh, the sale
   gate, and the launch values in the payment fakes and their dependent
   tests (the gate would otherwise refuse those tests' purchases); (c)
   quantity checkout and grant, Pricing, remaining placeholders. Apply to
   the development sandbox at (b)'s close-out; the production sandbox after
   David's next publish; **the live catalogue before the Seed**, on his
   word. Turning real payments on, and verifying the live mirror, stay
   before the first real purchase at Soft launch.
3. **The redo and the broken-picture path**: the ledger kind and its
   migration, eligibility, the return action, surfaces, the Pricing and help
   sentence (C, D).

## Risks and Mitigations

- **A write path to Stripe's catalogue** (David's Q62: 2, over both
  recommendations). Bounded by B5: definition in code, admin-only, confirmed,
  audited, one permitted edit to a historic product; the sale gate (B4) means
  a wrong catalogue stops a sale rather than mis-selling.
- **The sale gate can stop sales** if a catalogue drifts. That is the
  intended failure; the admin screen and the daily finding say why.
- **Rename collides with Plan 1's build.** Sequenced after it; the inventory
  is re-taken then.
- **The redo as extra Hy.** Each one is a never-expiring Hy and one more
  picture's cost, about $0.075, bounded at one a member-month and counted by
  the backstop; for complimentary members it is unpaid work (Q64: 2).
- **A large checkout** (Q68: 2): one payment up to $296.01; a dispute
  reverses up to 990 Hy through the existing proportional reversal, and a
  balance can go negative as it can today.
- **Pricing copy may not fit the first screen.** If the agreed wording cannot
  fit at phone width, that trade-off goes to David before the requirement is
  relaxed.

## Questions for David

None open. Answered at approval: **Q69: 2** (David, 2026-12-13) — the
returned Overhype stays; Claude first recommended removal and changed to
keeping it on Astra's argument.

## Definition of Done

- No screen, email, help page or Terms line a person reads calls the currency
  anything but Hypium or Hy, and the build refuses a regression.
- A direct comparison of each of the three targets is recorded as matching
  before the Seed; the daily check watches the active one; an offer that
  does not match cannot be bought.
- Three packs in one checkout grant 30 Hy once; monthly grants 20; annual 240.
- Pricing shows what *Product Intent* 4 says, on the first screen.
- A Legendary member can return one Overhype each membership month for 1 Hy
  and cannot outside the rules above; it can be exercised in the product.
- A broken picture can be reported from the Overhype; help defines the three
  cases.
- The durable documents carry the decisions. Proof is the Testing Plan.
