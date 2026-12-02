# Plan — the Overhype page guides a first-time member, and a look's sample reads as an example (Issue #1458)

Workstream: #1289 · Issue: #1458 · Tier: product · Oracle: `.agents/reviews/overhype-guidance/oracle-overhype-guidance.md` (the scope David approved, 2026-12-02)

## Summary for David

1. **Problem.** A member opening "Overhype Me" for the first time can't tell what they're making, how long it takes or what happens after "Make it". The style sample is small, unlabelled and looks like it could be their own picture.
2. **What you get.**
   - **Style sample:** the chosen style's sample fills the width of the page with a big red "EXAMPLE" running from lower left to upper right. It has a "Tap to enlarge" cue and a line saying it shows the style, not a preview of this fact. The enlarged view carries the same EXAMPLE mark.
   - **Opening card:** a short "How it works" card sits above the choices. It says what an Overhype is, what it costs, and how long it usually takes. The time appears only once there are 10 finished pictures to measure it from, as you decided for the drawing screen (Q7: 2).
   - **Numbered steps:** each section becomes a step: 1 Who, 2 Interpretation (only when there's a choice), then Style, Shape, Sharing and Make it. Each step has one friendly line on what it does.
   - **Drawing screen:** from the start it says what's happening and that the finished picture opens on its own page. It also says they can leave and find it in Library → My Overhypes.
   - **Finished page:** the owner sees a short "What now?" line covering sharing, the private setting, turning it into a meme, and where it's kept.
3. **What it leaves out.** Guidance elsewhere (guest sign-up, meme studio, Library), a first-time tour, and any change to how samples are made or chosen.
4. **Questions for David.** None.
5. **How you'll check it.** On the iPad and a phone, open "Overhype Me" on a fact. Judge whether a newcomer would understand the page, whether the sample now reads as an example, and whether the drawing and finished screens say what to expect. Tests and screenshots prove the rest without paid pictures.
6. **Costs and risks that are yours.** None. No paid runs, nothing irreversible.

## Problem

David's UAT of PR #1446 (T3, 2026-12-02): on the Overhype page, "Stylize it" shows the chosen look's site-wide sample as a thumbnail about a sixth of the column wide. Nothing on screen marks it as an example or says it can be tapped; only the screen-reader label (`aria-label="… sample: view larger"`) does. More broadly, the page never says what an Overhype is, what happens after "Make it" or where the result goes. The drawing screen mentions leaving only after a measured long wait, and the finished Overhype's page offers owner actions without explaining them.

## Direction

Workstream #1289 (launch Phase 7: AI pictures of a real person, on credits). This increment makes the Overhype flow explain itself end to end, so that what a member spends a credit on is what they expected.

## Product Intent

As the oracle records, verbatim from David plus Q16: 3. This increment makes true:
1. The style sample reads unmistakably as an example: a big red "EXAMPLE" runs diagonally from lower left to upper right on both the inline sample and the enlarged view. The inline sample is larger, has a visible tap-to-enlarge cue, and a line says it shows the style, not their picture of this fact.
2. The Overhype page says what will happen: a short plain statement before the choices (what they are making, what it costs, roughly how long it takes), and each form section reads as a numbered step with one friendly line.
3. After "Make it", the member knows what is happening and what comes next: on the drawing screen, and on the finished Overhype's page for its owner.

## Must Not Change

- One universal, site-wide sample per look (Q14: 1, Issue #1289). Sample choice and storage (`lookSamples.ts`, the admin path) are untouched.
- The EXAMPLE mark is presentation over the sample on the Overhype page only. The sample file is not altered, and no member's Overhype ever carries it.
- Flow behaviour is unchanged: who, gag choice, style, shape, visibility, watermark, cost and credit accounting, consent, the photo check, the read-only pause, and the reveal and Continue countdown (PR #1395).
- Existing test hooks (`data-testid`s the unit and browser suites use) keep their meaning.

## Settled Decisions

- **Q14: 1** (Issue #1289): one universal sample per look.
- **Q16: 3** (David, 2026-12-02): the guidance covers the whole page plus the drawing screen and the owner's finished page.
- **The EXAMPLE mark's look and placement come from David's words:** red, diagonal from lower left to upper right, on both the inline and enlarged views. Showing it on both views was Claude's reading, stated in chat, and David approved the scope with it.
- **Q7: 2** (PLAN_DRAWING_SHOW.md, David 2026-11-30) governs any time claim: nothing about "usually" until the engine is measured, and no typical time below 10 deliveries. The opening card's time line obeys it. When the time is unmeasured the card says nothing about duration (concern C1, scope exchange).
- **Affected-surface inventory.** The class is "explanatory copy and cues in the member Overhype flow". The oracle that finds every surface is the flow's component tree: `git grep -ln "ai-picture" artifacts/overhype-me/src --` → `AiPictureFlow.tsx`, `StylePicker.tsx`, `GagOptions.tsx`, `DrawingProgress.tsx`, `FriendPhotoUpload.tsx`, `MadeWithAiLabel.tsx`, `pictureApi.ts`, `show/*`, plus `pages/OverhypePage.tsx` (the `/o/:slug` landing, reached via `onFinished` in `pages/FactDetail.tsx:231`). That is all the oracle's three items touch. The Library's in-progress tiles are *next*.
- **Now:** the three items. **Next:** guidance elsewhere, and any first-run state remembered per member. **Never:** per-fact samples. **Ceremony tier:** product.

## Proposed Design

**The opening card ("How it works").** It sits under the fact text and above step 1, before any choice. It is shown only on the form, never while a picture is in flight or finished. Three short lines, in the voice of the site's other member copy:
- **What it is:** AI draws the person (or pet) they pick, from the photo they choose, acting out this fact.
- **Cost and time:** what it costs, from the same `nextIsFree` answer the confirm line uses ("your free Overhype" / "1 credit"), and "usually takes about N" only when a measured typical time exists for the engine their current choices route to.
- **What happens next:** they watch it being drawn, then it opens on its own page and is kept in Library → My Overhypes.

**Where the time comes from.** Every Overhype draws from a photo (decisions.md, 2026-11-14: "No part of the product draws a picture without a reference photo"; attempt creation refuses `t2i_fallback`, `lib/imagePromptAttempts.ts:208`), so the generation mode is always `i2i`, and the routed engine varies only with the chosen look's class (`resolveImageEngine(mode, override, lookClass)`, `lib/imageEngineRouting.ts:155`). A read-only route takes the selected look, resolves it for `i2i` with the existing look resolver and engine resolver, and returns `currentEnginePacing` for that engine: the same three functions that freeze a picture's pacing at creation, so the card and the drawing screen quote the same engine's numbers. Both resolvers are reads only (verified: `resolveRenderStyle` does one `db.select` from `lookStylesTable`, `styleResolution.ts:119`; `currentImageEngineIds` returns code constants, `imageEngineRouting.ts:103-105`), so no replacement resolver is needed. It returns null for an unavailable look, an unavailable engine or too few measurements. The form reads timing for its current look, including before a photo is chosen. After a look change it shows a number only when the answer for that look has arrived, and never carries another look's estimate forward. A failed timing request leaves the duration out and blocks nothing. Once drawing starts, the picture's stored pacing stays authoritative.

**Numbered steps.** Each section gets its step number in its heading and one line under it:
- Who: "Who are we Overhyping?", plus who and the photo.
- Interpretation: "Fact Visual Interpretations", only when `choice` is true.
- Style: "Stylize it".
- Shape.
- Sharing: visibility and the watermark.
- Make it: cost, consent and the button.

Numbers are contiguous whichever sections render: when the interpretation step is absent, the steps after it renumber. Copy for each line is drafted at build in the site's plain, friendly voice, one sentence each.

**The style sample (StylePicker).**
- **Inline sample:** it spans the column width (bounded on wide screens so a portrait sample doesn't dominate), keeping its own proportions. The image is wrapped in the existing button, so tapping it still enlarges.
- **The EXAMPLE mark:** large red bold display type (Bebas, the brand's display face) on a diagonal rising from lower left to upper right. It is sized from the image's own width so it spans most of the diagonal at any size, has a translucent fill with a dark outline so it reads on light and dark samples, and is `aria-hidden` and click-through. The red is the theme's destructive/red token, not the fire-orange accent, as David asked.
- **Tap cue:** a visible "Tap to enlarge" cue with an expand icon, inside the tap target.
- **Caption:** "This shows the {style} style, not a preview of this fact. Your Overhype will show {who} acting out this fact." It also serves as the button's accessible description.
- **Enlarged view:** the same mark, scaled to the larger image, plus the same caption under the title.
- **No sample:** a look without a sample, and "No style (photoreal)", show no sample and no mark, exactly as today.

**Drawing screen.** A lead line is shown from the first frame, not only on a long wait: what is happening ("Drawing {name} into this fact…" or similar, using the subject the screen already knows). It also says the finished picture opens on its own page and that they can leave, because it keeps going and will be in Library → My Overhypes (a link to `/library`, which opens on that tab). The existing long-wait line stays, now only adding the "taking longer than usual" news, without repeating the leave-and-return sentence. The reveal, Continue countdown, stages and phrases are untouched.

**Finished page, owner view.** Inside the existing `isOwner` block, a short "What now?" list:
- Share it: public links open for anyone; a private one opens only for them, worded from the current `isPublic`.
- Turn it into a meme.
- Change who can see it.
- It is kept in Library → My Overhypes.

There is no first-run state: an owner sees it on every visit, as one quiet paragraph above the owner controls. Visitors and the private-and-not-yours view are unchanged.

## Admin/User UX Impact

These are all member-facing. States covered: options loading (the card shows what-it-is and next-steps lines, with cost and time once loaded); time unmeasured (no time clause); options load failure (the card's first and third lines only, beside the existing error and retry); a look with no sample (no sample block); interpretation step absent (renumbered); drawing → done → Continue (unchanged mechanics, new lead line); failed (the existing status card, unchanged); owner vs visitor on `/o/:slug`. No admin or moderation surface changes.

## Security, Permissions, and Validation

The new timing route is read-only, requires an authenticated member like `picture-options`, validates its inputs (an unknown style resolves as the server already does, and a refused look answers null), and returns only an engine's aggregate typical time. That figure is the one already shown on the drawing screen, so nothing per-member is exposed. `setNoStore` matches its neighbours.

## Testing Plan

- **Unit (`StylePicker.test.tsx`):** for every look with a sample, the inline and enlarged views each carry the EXAMPLE mark and the caption, the cue is visible, and tapping opens the enlarged view. For a look without a sample and for photoreal, no sample and no mark (negative case).
- **Unit (`AiPictureFlow.test.tsx`):** the opening card renders before step 1. Its cost clause follows `nextIsFree` both ways. The time clause is present only when the timing answer for the current look is non-null: it is shown before a photo is chosen, and after a look change it is absent while that look's answer is delayed, null or failed, never showing the previous look's number. Step numbers are contiguous with and without the interpretation step. The card is absent once a picture is in flight.
- **Unit (`DrawingProgress`):** the lead line and Library link are present from the first frame with or without pacing. The long-wait line still appears only past the measured threshold.
- **Unit (`OverhypePage`):** the "What now?" block shows for the owner (public and private wording) and never for a visitor.
- **API test:** the timing route returns the value `currentEnginePacing` gives for the engine that look routes to under `i2i`, and photoreal and styled looks read their own engines' measurements. It returns null below 10 deliveries and for an unknown or inactive look, and 401 when signed out.
- **Browser suite (`e2e/aiPictureFlow.spec.ts`):** the existing journey and countdown checks pass unchanged. Captures of the Overhype page at phone and iPad widths with a sampled look, plus the enlarged view, hold the pixel facts (size, diagonal direction, legibility).
- **Commands:** `pnpm --filter @workspace/overhype-me test`, `pnpm --filter @workspace/api-server test`, and the E2E smoke per `docs/tests/TESTING.md`.
- **UAT, judgement only:** whether a newcomer understands the page, whether the sample reads as an example, and whether the drawing and finished screens say what to expect. Each is judged on the iPad and a phone, with no paid picture needed: an existing finished Overhype serves the finished-page step. The drawing screen's copy is asserted by the unit tests; for David's judgement of whether it reads friendly, the PR carries a capture of the drawing screen with a stubbed in-flight picture, so no paid render is needed.

## Implementation Steps

1. Add the read-only timing route (look → `i2i` engine → measured typical time) and its API test.
2. StylePicker: larger sample, EXAMPLE mark (both views), cue, caption; unit tests.
3. AiPictureFlow: opening card, step numbers and lines, time refetch on style or photo change; unit tests.
4. DrawingProgress: the lead line and Library link; trim the long-wait line; unit tests.
5. OverhypePage: owner "What now?" block; unit test.
6. Browser suite run and captures; PR with the UAT section.

## Risks and Mitigations

- **Mark legibility on bright or busy samples:** translucent fill plus dark outline, checked in the captures across all looks that have samples.
- **Copy creep making the page long on a phone:** one sentence per step, and the card limited to three short lines. The phone capture is the check.
- **Time claim drifting from the drawing screen, or quoting the wrong engine:** the same functions and `i2i` engine resolution, and no estimate carried across a look change.

## Questions for David

None. Every choice here is covered by David's words, Q14: 1, Q16: 3 or Q7: 2.

## Definition of Done

- All three oracle items can be exercised in the dev app: the sample reads as an example inline and enlarged, the page opens with "How it works" and numbered steps, and the drawing and owner finished screens say what's next.
- The Testing Plan's tests pass in CI (`Build`, `Test`, `Frontend Test`, `E2E Smoke`), with the captures attached to the PR.
- Must Not Change holds: the existing flow and countdown tests pass unchanged, and no sample file or member picture is altered.
- The PR body carries the oracle, the UAT section, and the decisions taken on my recommendation.
