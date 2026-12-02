# Plan — the pricing page redesign (issue #1447)

## Summary for David

1. **Problem.** The pricing page sells Legendary as private memes and no
   CAPTCHAs, promises no ads and a "photo avatar" that is now free, never
   mentions the free Overhype, and puts the credits that are now the product
   below the fold.

2. **What you get.** On the first screen of a phone, an iPad and a desktop:
   - a headline that says what an Overhype is, that one credit makes one, and
     that the first one is free;
   - three offers in one comparison — **Free**, **Credit pack** and
     **Legendary** with a Monthly / Annual switch — each with what it gives,
     its price, its cost per Overhype, and its own button;
   - when you're signed in, your credit balance and your membership (Free or
     Legendary, with Monthly or Annual where it applies), with "Manage
     membership" in place of "Join" if you're already Legendary. Billing dates
     stay on the membership page.

   Below the first screen: each offer's full list and the fine print (one
   balance, credits never expire, not refunded if you delete your account,
   billed by Stripe, cancel any time). Every price and credit count comes from
   Stripe; nothing is typed into the page. The phone's sticky purchase bar
   goes, because it covered the bottom navigation and could only ever offer
   one of three choices; every offer's button is now on the first screen.

3. **What it leaves out.** Price and credit-count changes in Stripe, and
   anything about how a purchase is processed.

4. **Questions for David.** None.

5. **How you'll check it.** Automated checks prove that each offer's button
   starts the matching checkout, that the return from Stripe confirms a pack
   and updates the balance, and that everything fits the first screen. On your
   iPad and phone, signed out, on a free account and as Legendary, you judge
   whether the page reads clearly and makes the three offers clear and
   persuasive.

6. **Costs and risks that are yours.** None.

## Problem

David, UAT of PR #1413, step T1 (2026-12-02, iPad Safari, signed in): *"The
pricing page only lists the memberships. Also all of the copy is out-of-date."*
And, after scrolling: *"Yes it's there, but the design and layout is all wrong.
This must be corrected."* The desktop layout (which an iPad gets) gives its
whole first screen to a membership pitch — "Make every meme yours alone",
private memes, no CAPTCHAs, higher limits, no ads, "your photo as avatar" — and
the credit pack sits in a separate band above the footer. The phone layout
repeats the out-of-date claims, falls back to a typed-in "$3.99", and pins a
purchase bar over the bottom navigation bar.

## Direction

`docs/ai-context/product-strategy.md` (approved 2026-11-11), and Phase 7 plan
`docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md` §4–§5. This increment makes the
pricing page sell what the strategy says the product is: Overhypes, paid for
with credits, bought as a pack or received with Legendary, the first one free.

## Product Intent

Anyone opening the pricing page sees, on the first screen of both a phone and a
desktop:
- what an Overhype is, and that the first one is free;
- three offers, each with true, current copy and its cost per Overhype: Free,
  Credit pack, and Legendary with a Monthly/Annual switch;
- when signed in, their credit balance and their membership.

## Must Not Change

- How a purchase works: the membership and pack checkout routes, the server's
  membership/pack separation, the pack's confirm-on-return flow.
- A signed-out buyer is sent to sign in.
- Purchases pause while the site is read-only.
- The line "Credits are not refunded if you delete your account." on the
  purchase screen.
- Lifetime is not sold.
- Prices and credit counts come from Stripe's live plan list; the page
  hard-codes none.
- `/pricing#credits` lands on the credit pack offer (the out-of-credits link in
  the Overhype flow uses it).

## Settled Decisions

- **Q1: 1 (David, 2026-12-02).** Overhypes and credits lead the page;
  membership is presented as the best-value way to get them.
- **Q2: 1 (David, 2026-12-02).** Legendary names: credits every month (annual:
  the year's credits up front), no Overhype.me watermark, private memes, no
  CAPTCHAs, the Fact of the Day email. Dropped: "no ads", "higher limits",
  "your photo as your avatar".
- **"No CAPTCHAs" is scoped to commenting** (decision on my recommendation,
  reported on #1447): Turnstile is live in managed mode; Legendary skips it on
  comments (`comment_captcha_bypass`); fact submission is already skipped for
  every onboarded account (`ai.ts`), so the page does not claim it.
- **The watermark line names the Overhype.me watermark only.** "Made with AI"
  is never removable (decision 2026-11-30, Issue #1367).
- **Lifetime and admin-granted Legendary show no monthly credits** (Phase 7
  Q6: 1): the account summary never presents a catalogue offer as an allowance
  the member holds.
- **Data sources, no new server route.** Offers come from the existing
  `/api/stripe/plans` through `selectPlanPrices` and `creditPackOffers`; the
  balance from the existing signed-in `GET /api/member-pictures` (`credits`);
  the tier from the auth session; the plan interval and renewal date from the
  existing `GET /api/stripe/subscription`. Reusing `/member-pictures` reads the
  member's picture list it does not need; that cost is accepted over adding a
  route, and a dedicated balance read is *next* if it proves slow.
- **The phone's sticky purchase bar is removed** (decision on my
  recommendation): it overlaps the fixed bottom navigation (both
  `fixed bottom-0 z-40`, `PrimaryNav.tsx` and `Pricing.tsx`), and with three
  offers each carrying its own button on the first screen it has no single
  action left to stand for.
- **Affected-surface inventory.** The class is "copy or code that sells
  Legendary or credits to a visitor." Oracle:
  `git grep -n -i -E "go legendary|private memes|no captcha|no ads|higher limits|upgrade now" -- artifacts/overhype-me/src`,
  run against this revision before the build; its hits outside the pricing page
  are recorded on #1447 and taken as *next*, not widened into this plan.
- Now: the pricing page's copy and layout on phone and desktop, including the
  sticky bar. Next: Stripe price or credit changes; the inventory's hits
  elsewhere. Never: payment or entitlement logic on the server.
- Ceremony: production-phase product feature, full ceremony; tier `product`;
  no migration, no specialist review.

## Proposed Design

**One page, one responsive layout.** The separate desktop and phone trees, with
their two sets of copy, become one: a hero, an account strip when signed in, the
three-offer comparison, then details and fine print. One copy source means the
two widths cannot drift apart again.

**First screen.** At 390×844 (phone, with the site header and the bottom
navigation), 820×1180 (iPad portrait) and 1440×900 (desktop), the hero line,
the free-Overhype line, all three offers (name, one-line gist, price, cost per
Overhype, button), the Monthly/Annual switch and, when signed in, the account
strip are visible without scrolling and nothing covers them. On a phone the
offers are compact rows; from tablet width up they sit side by side. The full
perk lists sit below.

**The three offers.**
- *Free*, $0: browse and personalise every fact, memes with your own photo,
  one free Overhype per verified account. Signed out, its button is "Sign up";
  on a free account it reads "Your current plan" and has no button; for a
  Legendary member it has neither.
- *Credit pack*: the pack's credits and price from Stripe, "never expire",
  buy button. With more than one pack on sale, the cheapest per Overhype shows
  in the comparison and the rest in the details. When a loaded catalogue
  carries memberships but no pack, the column says packs are not on sale right
  now.
- *Legendary*: the switch chooses Monthly or Annual; the price, the credit
  line ("40 credits every month" / "400 credits up front, billed yearly"), the
  cost per Overhype and the button all follow the switch, and the button
  starts checkout for exactly the price shown. Annual shows its saving against
  twelve months of monthly. Default: Annual. A Legendary member sees "Manage
  membership" (to the profile's membership section) instead.

**Cost per Overhype** is the offer's charge divided by the credits that charge
buys (annual: the annual charge over the annual grant), shown in cents or
dollars-and-cents, and omitted when Stripe gives no credit count for it.

**The account strip (signed in):** "You have N credits" and the membership in
words — "Free", "Legendary · Monthly", "Legendary · Annual", or "Legendary" for
a lifetime or admin-granted membership. The tier is the authenticated session's;
the interval follows the profile panel's precedence, the application record
first and the Stripe mirror second (`SubscriptionPanel.tsx`: the mirror lags
after a purchase or a switch), and lifetime or admin memberships are never
described from a past subscription. No renewal or end date is shown, so a
cancelled subscription can never read as renewing; billing detail is one tap
away under Manage membership. While a value loads it shows a placeholder; a
failed read hides that value. A read that has not answered is never shown as
zero credits or as Free.

**Pack confirmation** (the return from Stripe) keeps its current behaviour and
runs whether or not the catalogue loads; on success the account strip shows the
balance the confirmation returned.

**Unchanged mechanics carried across:** the two checkout routes and their
request ids, the sign-in redirect, `PausedWhenReadOnly` on every purchase
control, the deletion-refund line beside every purchase control, and
`id="credits"` on the pack offer.

## Admin/User UX Impact

- Loading the catalogue: the three offers render with price placeholders, never
  a typed-in price. If the catalogue request fails or returns no offers at all,
  Free still shows and the paid offers say they are unavailable right now, with
  a retry. The page cannot tell these apart: the plans route answers a failure
  with `200 { plans: [] }` (`stripe.ts`), and the server is not changed. No
  purchase control is enabled without a returned price.
- Purchase errors show beside the button that caused them.
- Copy uses "Overhype", never "AI picture" (glossary).
- No moderation implications.

## Testing Plan

Runner commands per `docs/tests/TESTING.md` (frontend unit tests and the e2e
smoke suite).

- **Offers follow Stripe:** for any catalogue (monthly only, annual only, both,
  packs or none, credits present or absent), every price, credit count and
  cost per Overhype on the page is derived from it, and no dollar figure
  appears that the catalogue does not contain.
- **Switch-to-checkout consistency:** the Legendary button always submits the
  price the switch is showing, to the membership route; a pack button always
  submits to the pack route.
- **Account states:** signed out, free, monthly, annual, lifetime/admin, and a
  subscription cancelled at period end, each render the strip, the Free row and
  the Legendary column as designed; where the application record and the
  mirror disagree on the interval, the application record wins; loading and
  failed reads never render as zero or Free.
- **Catalogue states:** a request failure and a `200 { plans: [] }` both show
  the neutral unavailable state with retry; a catalogue with memberships and no
  pack shows the pack-specific state; no purchase control is enabled without a
  returned price.
- **Preserved mechanics:** sign-in redirect for a signed-out buyer, read-only
  pause, the deletion-refund line wherever a purchase control is, pack
  confirmation with the catalogue failing, `/pricing#credits` landing on the
  pack offer.
- **First screen:** an e2e check at the three named viewports, with a stubbed
  catalogue, run both signed out and with the longest signed-in account strip,
  asserts that each first-screen element is inside the viewport and not covered
  by the header or bottom navigation.
- **Purchase round trip:** the existing pack-confirmation coverage, extended so
  the balance the strip shows after a confirmed return equals the balance the
  confirmation returned.
- **Copy:** none of the dropped claims ("no ads", "higher limits", avatar)
  appears on the page.

UAT (judgement only): on David's iPad and phone, signed out, on a free account
and as Legendary, whether the page reads clearly and makes the three offers
clear and persuasive.

## Implementation Steps

1. Run the inventory oracle; record its hits on #1447.
2. Derivation: one function from the catalogue to the three offers (prices,
   credits, cost per Overhype, saving), tested.
3. Account strip from the existing reads.
4. Rebuild the page as one responsive layout; fold the pack cards into the
   comparison, keeping the confirm-on-return logic intact.
5. Remove the sticky bar; e2e first-screen check at three viewports.
6. `/simplify`, PR with the UAT section.

## Risks and Mitigations

- *Everything will not fit on a phone's first screen.* The compact-row design
  and the e2e check catch it before the PR; if it cannot fit, that is brought
  back to David as a question, never quietly relaxed to "within one scroll".
- *Reorganising the pack cards drops the return confirmation.* Tested with the
  catalogue failing.
- *Live prices differ from the strategy's placeholders* ($3.99 / $24.99 live).
  The page shows whatever Stripe says; changing prices is David's, *next*.

## Definition of Done

- The Testing Plan's checks pass in CI.
- At the three viewports, the first screen carries everything Product Intent
  lists.
- David can open the pricing page on his iPad and phone and read the three
  offers.
