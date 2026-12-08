# Plan — Facts page on a phone: hardening the hero cards

Workstream: #1673. Production phase since 2026-12-07 (Q20: 1; registry PR #1719).
Scope agreed at the gate 2026-12-08 (oracle: `.agents/reviews/facts-hero-hardening/oracle-facts-hero-hardening.md`).

## Summary for David

1. **Problem.** The phone Facts page works and feels right, but it still runs on prototype shortcuts. On top of that, a member's own landscape Overhype is squeezed into the tall slot on the right of the card.
2. **What you get.**
   - **Unchanged:** the cards look, swipe and glide exactly as in version 7.
   - **Landscape pictures:** a member's landscape Overhype sits under the fact, full width, with the action buttons below it. Portrait and square pictures stay on the right.
   - **Pull-to-refresh** works again: at the first card, a downward swipe goes to the browser.
   - **Reduced motion:** a phone set to "reduce motion" jumps to the next card instead of gliding.
   - **Lighter pictures:** loading them does less work on the server.
   - **No prototype leftovers:** the "prototype · build" line at the foot of the page is gone, along with the unused "More" card.
3. **What it leaves out.** Choosing which of your Overhypes appears, choosing between a fact's gags, desktop, the rank numbering (Issue #1646), and personalised Discover.
4. **Questions for David.**
   - **Q21: how tall is a card with a landscape picture?** A wide picture running full width takes about a third of a phone screen. At today's card height, that leaves the fact only a sliver.
     1. Grow that card to about three fifths of the screen. The fact keeps the same room as on other cards, and the next card still peeks below, a little less.
     2. Keep the height and crop the picture to a shorter strip.

     Recommendation: 1, because it keeps the fact readable and the picture whole.
   - **Q22: long facts that don't fit on their card.** Today (version 7), a fact longer than the card's text box is cut off. Swiping inside the card moves between cards, so the rest can't be scrolled into view; tapping the fact opens its page with the full text.
     1. Keep that for this pull request. I measure how many facts it affects and report back.
     2. Fix it now (for example, text that shrinks to fit), which changes how the card looks.

     Recommendation: 1, because it keeps the layout and swipe you approved, and a fix can follow once we know how many facts it touches.
5. **How you'll check it.** On your iPhone:
   - swipe through the Facts page and confirm it still feels the same
   - pull down at the top to refresh
   - look at a fact where you have a landscape Overhype
6. **Costs and risks that are yours.** Long facts stay cut off for now if you choose Q22: 1. No paid AI runs, nothing irreversible. Safari itself can only be judged on your phone.

## Problem

Version 7 of the phone Facts page (PR #1710, on `main`) answered every prototype question and was declared production phase. It still runs on the shortcuts its ledger records (`hero-prototype/LEDGER.md`):
- a hand-written call to an endpoint the API spec does not describe
- one gag read and one transaction per fact for the example picture
- a build label and "prototype" naming in the product
- a dead card component
- no reduced-motion handling
- no pull-to-refresh over the list

Separately, a member's own Overhype can be landscape (the AI-picture flow offers portrait, square and landscape). In the card's tall right-hand slot, a landscape picture is cropped to its middle third.

## Direction

The Facts page as the product's front door on a phone (Issue #1616's four-tab page, Issue #1673's hero card). This increment makes the hero card production code: described in the API, efficient, accessible, free of prototype scaffolding, and right for every picture shape.

## Product Intent

On a phone, the Facts page is a list of hero-size cards that snap one per swipe. Each card shows the fact in the visitor's name with a picture, ideally the member's own Overhype of themselves, so that a visitor stops on each fact and wants to make or share one. This increment keeps that experience exactly and makes it production-grade. It also places a landscape picture under the fact instead of beside it.

## Must Not Change

These are David's answers, 2026-12-06 to 2026-12-07.
- **Phone only** (below 768px). Desktop keeps its two-column full cards (Q15: 1).
- **Card shape.** Every fact is a hero-size card, about half the screen:
  - the picture down the right side, most of the card's height
  - the fact in the visitor's name, its rank and hashtags beside the picture
  - the action row full width under both
  - the next card peeking below
- **One card per swipe, with no momentum.** Release moves exactly one card up or down (40 px of travel or 0.3 px/ms); a shorter, slower drag goes back. The glide is a critically damped spring starting at the finger's speed: ω 13 rad/s, settling in about a third of a second with no overshoot ("looks and feels great. Sometimes simple is best.").
- **A wheel, a keyboard, or a swipe that starts off the list** scrolls natively and snaps to the nearest card after 140 ms still. Below the last card, scrolling is free.
- **The picture** is the member's own newest finished, live Overhype of themselves, never a friend or a pet (Q17: 1). Failing that, it is the fact's example, then a placeholder until every fact has its example (Q18). An older own picture with no recorded subject counts only if it was drawn as a person.
- **Ruled out:** the pinned hero with a blur ("too different from standard UX"), full-screen paging, native momentum, and a left/right picture switch.
- The order of facts is always the server's. Ranks are shown as today: Issue #1646 owns their numbering.

## Settled Decisions

- **Picture orientation (David, 2026-12-08, verbatim).** "If they have a landscape image it should go to the bottom. Square can stay on the right." Portrait also stays on the right.
- **What "bottom" means.** Read as: on a landscape card, the fact, rank and hashtags sit on top; the picture runs full width under them; the action row stays last. The action row is the card's foot on every card (version 1's answers), so the picture goes above it.
- **The picture's shape** comes from the attempt that drew it (`renderControls.aspectRatio`), by the rule Overhype pages already use: portrait unless it says landscape or square (`lib/overhypes.ts`, `shapeOf`). It applies to own pictures and examples alike, with no stored dimensions, image inspection or backfill (Astra, scope C3).
- **The example is the first offered gag that has an approved male example**, which is the one the fact page shows first. The fact page lists only offered gags with a male example (`routes/facts.ts`, `overhypeExamples`). This is the behaviour David saw and rated in version 7. A gag without an example does not hide a later gag's example. (C2; Astra recommended reading the oracle line literally, and the ledger keeps that argument.)
- **The example reader keeps the full offered-gag contract** (`availableGags`):
  - only a public fact
  - only published content
  - no removed gag and no stand-in
  - slot order
  - content and examples read in one snapshot

  It reads a batch of facts in a fixed number of statements, not one per fact (C2).
- **Above the first card, scrolling is free, as it already is below the last card** (C1). A downward touch that starts with the first card at or above its rest belongs to the browser for the whole gesture. Nothing cancels it, it gets no release glide, and no idle snap follows. That is what lets the browser's own pull-to-refresh and the content above the list (the returning-visitor strip) through. Every other gesture is unchanged.
- **Reduced motion.** With `prefers-reduced-motion: reduce`, a swipe's release and the idle snap place the card at rest in one step, with no spring. The one-card rule is unchanged.
- **The snap is not announced to assistive technology.** The cards are ordinary content in reading order, and VoiceOver's own swipe navigation is expected not to go through the touch handler (unable to verify here: no VoiceOver in this container; David's UAT does not need to cover it). An announcement on every card would be noise.
- **Removed:**
  - the build label and its Vite define, which nothing else reads (`git grep -n VITE_BUILD_SHA` finds only `HeroFactList.tsx` and `vite.config.ts`)
  - `CompactFactCard.tsx`, which nothing imports (`git grep -n CompactFactCard -- '*.ts' '*.tsx'` finds only the file itself; `public-site-and-sharing.md` still describes it and is corrected)
  - `LEDGER.md` and `questions.json`, after their content lands in `decisions.md`
- **The code moves** from `components/facts/hero-prototype/` to `components/facts/hero/`, and its PROTOTYPE headers are rewritten as production purpose lines. The Feature-phases registry row's path is updated to match.
- **Preflight.** The increment test, the affected-surface inventory, the claim oracles and the specification test results are all recorded below.
  - **Increment test.** This makes the prototype's ledger empty and landscape pictures right. It is bounded by the ledger plus David's one addition, and is complete when the ledger's lines are each gone or recorded as decisions and the tests below pass.
  - **Inventory.** The patterns touched are "the hero picture choice" (one module, `lib/heroPictures.ts`, plus its route) and "who takes the page's scroll from the browser" (one component, `HeroFactList`). `git grep -n "hero-prototype"` lists every importer to repoint: `pages/Home.tsx`, the e2e spec, and the registry row.
- **Boundaries.** Now: the eight items of the oracle. Next: choosing which own Overhype appears, and choosing between gags. Never in this PR: desktop, rank numbering (#1646), personalised Discover (#883).
- **Ceremony:** production phase, product tier. No schema change, no payment, auth or sensitive subsystem.

## Source-of-Truth Analysis

- **Which picture a card shows:** one function on the server (`heroPictures`), called only by `GET /api/facts/hero-pictures`. The client never chooses.
- **Which gags are offered and their examples:** `lib/gags/resolver.ts`. The new batch reader lives there beside `availableGags`, so the eligibility rule has one home, and a test holds the two to the same answer.
- **A picture's shape:** the attempt's `renderControls.aspectRatio`, read through the one `shapeOf` rule, exported from `lib/overhypes.ts` rather than copied.

## Proposed Design

### Server

- **The endpoint enters the OpenAPI spec** (`lib/api-spec/openapi.yaml`):
  - query `ids`: comma-separated, 1 to 50 positive integers
  - each picture: `{ factId, imageUrl | null, source: own | example | null, shape: portrait | square | landscape | null }`
  - `shape` is null exactly when `imageUrl` is null
  - the route validates with the generated schema, which is added to the `lib/api-zod` codegen allowlist
  - behaviour is otherwise as today: duplicate ids are collapsed, the response is `private, no-store` (it is member-specific), and a signed-out caller gets examples only
- **The member's own picture** is the existing query (`ownHeroPictures`), extended to return the attempt's shape. Its eligibility is unchanged:
  - the caller's own member request
  - subject "me", or an older subjectless human-identity render
  - live, and not report-restricted
  - newest first

  The URL stays `/api/memes/ai-user/image?storagePath=…`. That route enforces ownership and serves the marked copy.
- **The example** comes from a new `offeredExamplePictures(factIds)` in the gag resolver. In one read-only repeatable-read transaction, it reads every listed fact's offered gags (the same predicates as `availableGags`), then their approved examples and the example attempts' shapes, in a fixed number of statements. Per fact, it returns the first gag in slot order with an approved male example, or none.
  - **Called for:** only the facts without an own picture.
  - **Invariant:** for any fact, the gag it picks is the first gag in `availableGags(factId)` with `examples.male != null`.

### Client (`components/facts/hero/`)

- **Fetching.** Pictures are fetched through the generated client in batches of twelve, keeping the 60-second query cache. The plain `fetch` and the hand-made URL prefixing go.
- **Card layout.** The card reads the picture's shape:
  - **portrait or square (and the placeholder):** today's layout exactly
  - **landscape:** the fact, rank and hashtags first; the picture full width at 16:9, never cropped; then the action row

  The landscape card's height follows David's answer to Q21. On the recommended option, the text box is sized to hold what a portrait card's text box holds.
- **The gesture controller** keeps its constants and its spring. Two exemptions are added at the three places it takes the page from the browser (touchmove cancel, release glide, idle snap):
  - **above the first card's rest:** C1's rule
  - **under reduced motion:** the glide becomes one step
- **Removed:** `HeroFooter`, the `VITE_BUILD_SHA` define, `CompactFactCard.tsx`, `LEDGER.md` and `questions.json`.

## Admin/User UX Impact

- **Visible changes:** landscape own pictures move under the fact, and the build line goes. Everything else looks the same.
- **Loading:** while a batch of pictures loads, the card shows the placeholder in the right-hand slot, as today. A picture that turns out to be landscape then moves under the fact. That is one reflow per affected card, only for members with landscape Overhypes, and it never moves the swipe's landing (Risks, C5).
- **Errors:** a failed batch leaves its cards on the placeholder. A retry follows the query defaults, as today.
- No moderation implications: the eligibility rules are unchanged.

## Security, Permissions, and Validation

- **The route stays public.** A signed-out caller gets only public example paths.
- **Own pictures** are selected by `req.user.id` alone, and are served by a route that re-checks ownership.
- **Input** is validated against the spec's schema (at most 50 ids, positive integers). Nothing new is exposed: the `shape` of a member's own picture goes only to that member.

## Testing Plan

Commands:
- `pnpm --filter @workspace/api-server test`
- `pnpm --filter @workspace/overhype-me run test`
- `pnpm typecheck`
- `pnpm --filter @workspace/api-spec run codegen`, with no diff after the commit
- `pnpm --filter @workspace/overhype-me run e2e factsPhone` on a local stack (`e2e:smoke` excludes the phone spec; CI's E2E Smoke runs it in the screens suite)

Invariants proved:
- **Picture choice (API, extending `heroPictures.test.ts`).** Own beats example beats none, across:
  - subject "me"
  - an older subjectless human render
  - a friend, and a pet
  - a deleted picture
  - a report-restricted picture
  - another member's picture
  - signed out

  The shape is returned for each, and is null with no picture.
- **The example reader (API).** It picks the same gag `availableGags` would for each of these, as negative cases beside the positive:
  - a fact whose first gag has no example
  - a removed gag
  - an unpublished gag
  - a stand-in
  - a non-public fact
  - a fact with no gags

  Its database work is bounded: the reader issues the same number of statements for a batch of 1 fact as for 50.
- **The route.** Bad and oversized `ids` get a 400, duplicates are collapsed, and the response is `no-store`.
- **The swipe rule (unit, `swipeTarget`).** Kept, plus the new free-above-first-card decision as a pure function.
- **Phone browser (e2e, `factsPhone.spec.ts`).** The existing one-card, smooth, wheel and desktop tests keep passing unchanged, and these are added:
  - a member's landscape Overhype renders under the fact and a portrait one on the right
  - with reduced motion emulated, a swipe lands its card at rest with no intermediate frames
  - at the first card, a downward touch is not cancelled, and the page stays where the browser left it after the idle time
  - no build label
  - landscape and square layouts, the whole card and the next card's peek, at 375×667 and 390×844, with and without the returning-visitor strip
  - pictures delivered late by a controlled delayed response, with mixed shapes, arriving mid-glide and after settling: the selected card never changes and always ends at its rest

UAT (David's judgement only, on his iPhone):
- does the swipe feel the same as version 7?
- does pulling down at the top refresh?
- how does a fact with your own landscape Overhype look?

## Implementation Steps

1. Spec and codegen: add the endpoint and its schemas, and wire the route to the generated validator.
2. Server: export `shapeOf`; add the shape to `ownHeroPictures`; add `offeredExamplePictures`; rewrite `heroPictures` to use it. Tests first.
3. Client move: `hero-prototype/` to `hero/`, with headers rewritten and imports repointed; switch to the generated client.
4. Card: shape-aware layout.
5. Controller: the above-first-card exemption, reduced motion, and a target held as a fact that is re-read when card heights change (C5).
6. Removals: footer, define, `CompactFactCard`, ledger and questions; update the registry path, `public-site-and-sharing.md` and `decisions.md`.
7. e2e additions; run the full commands above.

## Risks and Mitigations

- **Safari behaves differently from Chromium for the gesture handoff or pull-to-refresh.** Chromium proves the page releases the gesture; Safari's refresh is checked in David's UAT. The rest of the controller is unchanged from version 7, which David tested on his iPhone.
- **The batch reader drifts from `availableGags` later.** The equivalence test fails if either changes alone.
- **A late landscape picture changes card heights under a swipe** (C5). The spring captures its destination once, so a card growing above it mid-glide would land the list off target, and the idle snap could then pick a neighbour.
  - **Acceptance condition:** a picture's arrival never changes which card a swipe selected, and that card settles at its current resting position, including when the pictures arrive mid-drag or mid-glide.
  - **How:** the controller holds its target as a fact, not a scroll position, and re-reads that fact's resting position when card heights change during a glide.
  - **Unchanged:** the swipe thresholds and the spring constants.
- **Long fact text is clipped in the fixed-height text box**: its inner scroll cannot be reached by touch, because the list takes vertical swipes. This is version 7 behaviour, put to David as Q22 (C4). If it is kept, the implementation measures representative long personalised facts (the catalogue's longest, with a long name) at both phone sizes and reports the count that overflow in the PR. A seed-only pass is not described as proving every fact fits.

## Questions for David

- **Q21: how tall is a card with a landscape picture?** On a 375×667 phone, a 16:9 picture at full width is about 211 px, a third of the screen. Today's card gives its picture-and-text row a fixed 44% of the screen (about 293 px), which would leave the fact about 80 px.
  1. That card grows to about three fifths of the screen. Its text keeps the room a portrait card's text has (about 24% of the screen at full width), and the next card's peek shrinks on that card only.
  2. Keep the height and crop the picture to a shorter strip, which loses part of the picture.

  A third option, keeping the height and letting the fact scroll in a small box, is not offered. Vertical swipes over the card move between cards, so that box could not be scrolled without changing the swipe (Astra, round 1).

  Recommendation: 1, because the fact is the product and the picture is the member's own. Astra's view (scope C3, round 1): keep the half-screen height and peek if possible, since a taller card or truncated text needs your decision; it supports option 1 once the height is measured not to fit.
- **Q22: long facts cut off on the card.** Version 7's card gives the fact a fixed-height box whose own scroll touch cannot reach: `HeroFactCard.tsx` has the 44svh row and its `overflow-y-auto` link, and `HeroFactList.tsx` cancels vertical touches over the list. A fact longer than the box is cut off, and tapping it opens the fact page in full. Being in version 7 is its origin, not David's acceptance of it (Astra, C4).
  1. Keep it for this PR; measure and report the affected count.
  2. Treat overflowing text now (for example, shrink to fit).

  Recommendation: 1, because it preserves the layout and swipe David rated, and a treatment can follow with the measurement in hand.

## Definition of Done

- [ ] Every ledger line is either gone from the code or recorded in `decisions.md`; `hero-prototype/` no longer exists.
- [ ] The endpoint is in the spec, and the page calls it through the generated client.
- [ ] Landscape, portrait and square pictures lay out as decided, including Q21.
- [ ] Pull-to-refresh is released at the first card, and reduced motion is honoured.
- [ ] Every Testing Plan invariant passes in CI (`Build`, `Test`, `Frontend Test`, `E2E Smoke`).
- [ ] The intended behaviour can be exercised in the product on a phone at the dev site's `/` (Facts page), and David's UAT passes.
