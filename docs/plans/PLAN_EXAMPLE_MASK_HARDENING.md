# PLAN: the face cut-out on example pictures, hardened for production (Issue #1733)

## Summary for David

**Problem.** The face cut-out passed three prototype versions, but the public
still sees prototype parts. A sideways phone skips it. Each picture is
redrawn in full on every page view. A moderator can publish a fact with no
cut-out placed.

**What you get.**
- Every example a visitor sees on the hero card (phone, phone held sideways,
  desktop) and on the fact page shows the cut-out you placed. The orange
  subject word and the arrow look exactly as they do now.
- The cut-out / untouched switch, the "no oval yet" tag and the build label
  are gone.
- The cut-out is drawn at screen size over the picture, and only when the
  picture is near the screen. A slow phone no longer rebuilds a full-size
  picture for each example, and scrolling through many facts does not keep
  piling up memory: pictures scrolled well away let go of their cut-out and
  redraw it on return.
- While a cut-out is being prepared, the picture's frame shows the same
  loading shimmer the feed already uses, never the bare face. If it cannot
  be drawn, we are told about it, and the visitor sees what you choose in
  Q11.
- Moderation enforces the rule you choose in Q12. When a gag's hero picture
  lacks a cut-out, the refusal says so. Batch approval and the Ready to
  Publish list follow the same rule.
- While you place a cut-out, a turned oval stays inside the picture and its
  handles stay on screen. Cut-outs already saved stay exactly where you put
  them.

**What it leaves out.** Cut-outs on the female and pet pictures. Previewing a
visitor's name or the phone crop in the editor. Undo. Two-line labels.

**Questions for David.**
- **Q11 — what does a visitor see if a cut-out cannot be drawn?**
  1. The plain picture, face showing.
  2. The plain picture with a small "your face goes here" note.
  3. No picture.

  What happens before that point: the picture waits behind the loading
  shimmer while the cut-out's lettering loads, for up to 1.5 seconds. Past
  that, or if the phone cannot draw at all, the visitor gets the answer to
  this question. If the lettering arrives later, the cut-out is drawn then
  and replaces it.

  Recommendation: 1. It keeps the example useful, every case is reported to
  us so we can see how often it happens, and you said the cut-out is not
  about privacy. Astra agrees option 1 is reasonable.
- **Q12 — must a gag's hero picture have a cut-out before the fact goes
  live?**
  1. Yes: at first approval, Publish changes and Reactivate. Clearing a cut-out
     on a fact that is already live is still allowed.
  2. No. Approved Renders just says it is missing.
  3. Yes, and a live fact's cut-out cannot be cleared.

  Recommendation: 1. Note that under 1, a fact that is live today with no
  cut-out stays live until it is next published or reactivated.

**How you'll check it.**
- Your judgement, in UAT: on a phone, upright and held sideways, the cut-out
  looks as it does today (lettering, orange word, arrow, where it sits), and
  a picture saved for this check is shown to you to compare.
- Checked for you by the automated tests, not by clicking: the switch is
  gone; every layout draws the cut-out; Approve for production is refused
  without a placement and allowed with one; a broken stored placement only
  loses its own cut-out.

**Costs and risks that are yours.** None. No paid AI runs. Nothing is
irreversible: there is no migration, and saved cut-outs are not changed.

---

## Problem

The cut-out is composited in the visitor's browser by decoding the stored
picture, painting a full-resolution canvas and re-encoding a JPEG on every
mount (`MaskedExample.tsx`, `useCutoutPicture`), with no bound on how many
run at once or whether the picture is on screen. The short-screen hero
branch (`HeroFactCard.tsx`, `short`) renders a plain `<img>` for an example,
so a phone held sideways never shows the cut-out. The public surface still
carries the prototype's switch, "no oval yet" tag and build label. Stored
placements are validated only on write. The admin route caps the attempt id at
a 32-bit integer. Nothing stops a fact going live with an unmasked hero
example.

## Direction

The product makes impossible facts about the visitor or a friend and turns
them into pictures starring them (`docs/ai-context/product-strategy.md`). The
example pictures make plain whose face goes where. This increment makes the
cut-out production-ready on every public surface, and part of the rule a fact
passes to go live.

## Product Intent

- The cut-out makes it clearer the picture is for your face (5 of 5) and
  fits the site's tone (David, version 1 answers, 2026-12-09).
- The label reads "{SUBJ}'S FACE HERE" / "YOUR FACE HERE". The subject word is
  brand orange and the rest white, with a thick cartoon curved arrow into the
  oval.
- A moderator places the oval (a free box that can be turned), the label (its
  own box) and the arrow (a bend handle, and a tip that swings round the rim)
  by hand on each example. Placing is quick enough, and belongs on
  moderation's Approved Renders step (versions 2 and 3 answers).
- The public sees it on the hero card in every layout (phone, phone held
  sideways, desktop column) and in the fact page's examples.

## Must Not Change

- The look of the cut-out:
  - the hole;
  - the label's words, colours and fit;
  - the arrow's shape;
  - the crop-keeping of the label and bend on a cropping frame
    (`maskForRegion`).
- The editor's controls and where it sits: the fact sheet, and moderation's
  Approved Renders step.
- The stored placement's shape, including the optional `rotation` and `tip`.
  Every saved placement draws where it was placed: nothing is moved, clamped
  or rewritten on load or on draw.
- Stored example pictures and the image pipeline. The cut-out is drawn over
  the stored picture, never baked into what moderation approves.
- Members' own pictures on the hero card are never given a cut-out.

## Settled Decisions

- Pixelated is dropped (David, 2026-12-08). Privacy is not the reason (David,
  Q1 2026-12-08).
- Placement is by the moderator, not face detection (David, 2026-12-08).
- The feature is production (David, Q10 2026-12-09, "q10 1"). The scope was
  agreed by David on 2026-12-09 ("agreed").
- **Affected-surface inventory.** Every public drawer of an example is found
  by `git grep -n "picture?.source === \"example\"\|MaskedExampleImage\|imageUrl" -- artifacts/overhype-me/src/components/facts`.
  On this revision it gives two hero branches using `MaskedExampleImage`, the
  short branch with a plain `<img>`, and `FactExamples`. Every server reader
  of placements is found by `git grep -n loadFaceMasks -- artifacts/api-server/src`:
  `heroPictures.ts`, `routes/facts.ts` and the admin route. Every go-live
  transition is found by `git grep -n "checkGoLive(" -- artifacts/api-server/src`:
  `factActivation.ts` (Reactivate), `factLifecycle.ts`,
  `gags/publish.ts` (first approval and Publish changes), `gagView.ts` (the
  readiness the moderation UI and `listReadyToPublish` read) and
  `routes/reviews.ts` (the refusal). These hit lists are the scope.
- **No migration.** Read validation, the id range and the go-live rule are all
  code. The table from migration 0226 is unchanged, and no backfill is needed.
  The migration review the scope calls for still runs, scoped to
  compatibility: it records that version 1 and version 2 placements are still
  accepted, that malformed rows are reported and left out without being
  rewritten, and that the table and the stored format are unchanged.
- **The id range** is the shared `bigId` bound (`Number.MAX_SAFE_INTEGER`),
  the range every attempt id the app carries already has. It is not all of
  bigserial.
- **The prototype's name leaves the code.** The module directory, file headers,
  the localStorage key and `LEDGER.md` / `questions.json` are retired. Their
  answers are recorded in `decisions.md`.
- Now: the scope's items 1–7. Next: placements on the female and pet
  examples; a name and crop preview in the editor; undo and keyboard
  placement; two-line labels; the Ready to Publish list showing whether a
  placement exists. Never: face detection, model-drawn masks, pixelation.
- Ceremony: production product code, full planning loop and code review.

## Proposed Design

**Public drawing: an overlay at screen size.** `MaskedExampleImage` keeps the
stored picture as an ordinary `<img>`. Over it sits a transparent `<canvas>`
the size of the picture's laid-out box, with a backing store of that box ×
`min(devicePixelRatio, 2)`. Onto it, `drawCutout` is applied under a single
transform mapping the picture's natural pixels to where `object-fit`
(`contain` or `cover`) placed them. Because the drawing runs in the picture's
own pixel space and is only scaled, every stroke minimum, maximum and
proportion is what the editor shows. Nothing is re-encoded, no second copy of
the picture is fetched, and the work per example is bounded by the screen,
not the picture. A cropping frame draws `maskForRegion(mask,
visibleRegion(…))` as today.

- **Clipping.** The overlay is clipped to the picture's own rectangle as
  placed by `object-fit`, intersected with the frame. So a saved oval that
  runs past the picture's edge is cut at that edge exactly as the full-size
  canvas cut it before, and nothing is drawn into a `contain` letterbox. The
  existing rounded clipping is kept for both picture and overlay: where the
  rounding belongs to the image itself (the fact page's `rounded-[10px]`),
  the overlay is given the same rounding. The capture step includes a cut-out
  reaching a rounded corner.
- **When it draws, and when it lets go.** It draws once the `<img>` has
  loaded and the label's font is ready, and only while the frame is within a
  viewport's distance of the screen (an IntersectionObserver with that root
  margin). It redraws on a resize of the frame. When the frame moves beyond
  that distance, the canvas's backing store is released (width and height
  set to 0) and it is redrawn on return. Retained overlay pixels are
  therefore bounded by the frames near the screen, however many pages of
  facts have been loaded.
- **While preparing.** For an example with a placement, the `<img>` and
  canvas are hidden together and the frame shows the feed's existing loading
  shimmer until the overlay is painted. They show in the same frame. With no
  placement, the picture shows as is: no tag.
- **Failure.** It is any throw while drawing, a canvas context that cannot be
  made, or the font not ready within 1.5 s. Then the visitor sees Q11's
  answer, and one Sentry event per page per kind of failure is sent, naming
  the attempt id and the reason. The deadline only ends the wait: if the font
  later becomes ready, the overlay draws then and replaces the fallback.
  Every path ends in a visible state; nothing stays hidden.
- **One drawer, three callers.** The hero's three branches (the short branch
  included) and `FactExamples` all use `MaskedExampleImage`. The editor
  preview keeps drawing at natural size, which is the identity transform of
  the same function.

**Server: validate where read.** `loadFaceMasks` parses each stored row with
the existing `exampleFaceMaskSchema`. A row that fails is logged as a warning
naming the attempt id and left out of the map, so that example draws with no
cut-out and the rest of the answer is unaffected. The admin GET shows such a
row as no placement, so a moderator re-places it. The admin route's
`:attemptId` uses a path id bounded by `bigId`'s range (`digitsBetween(1,
Number.MAX_SAFE_INTEGER)`, whose 15-character limit must be raised to 16).

**The go-live rule (per Q12; designed for answer 1).** `checkGoLive` adds a
gap, `needsFaceMask`, for each member gag whose required male example (the
one in the set being checked, so pending picks for a draft) has no valid
placement. In the go-live transaction, the placements are read `FOR SHARE`,
so a Clear racing a publish waits for the publish's commit and cannot slip
between check and commit. `describeGoLive` says "Gag N needs its face
cut-out placed on the male render." Every transition in the inventory then
follows, as do batch approval and `listReadyToPublish`, because they all go
through `checkGoLive` / `draftReady`. With answer 2, the gap is reported but
does not make `ok` false. With answer 3, Clear also refuses while the
example's fact is live.

**Readiness refreshes after a save.** The editor takes an `onSaved` callback,
called after a successful save or clear. Approved Renders and the fact
sheet's gag panel reload their gag view on it, so the moderation page's
Approve button and its refusal words reflect the new placement without a page
reload.

**Editing containment (new edits only).** Moving, resizing and turning keep
the turned oval's outline inside the picture, worked in the picture's pixels.
A move is clamped, a resize is clamped at the edge, and a turn that would
cross an edge stops there. A handle whose 44-pixel touch target would leave
the frame is drawn with its whole target inside it, and dragging it works
from where it is grabbed, by the pointer's movement, so a moved handle does
not jump on first drag. Nothing is applied on load, so a saved placement
outside these bounds shows as saved until the moderator next drags it.

## Admin/User UX Impact

- **Public, a placed example.** The frame shows the loading shimmer, then the
  picture appears with its cut-out. On failure or a font past 1.5 s, it shows
  Q11's choice, replaced by the cut-out if the font arrives later.
- **Public, no placement or a bad stored one.** The picture as it is.
- **Moderation.**
  - Approve for production, Publish changes and Reactivate are refused with
    the gap's words until each gag's hero picture has a cut-out.
  - The Approved Renders editor's Save refreshes that within the page.
  - The batch Ready to Publish list leaves out facts that fail the rule (a
    placement indicator is next).

## Security, Permissions, and Validation

The admin routes stay `requireAdmin`. The path id is bounded as above. The
body schema is unchanged. The read path now validates stored JSON before it
reaches a public response, so a malformed row can neither break a page nor
pass through to the client.

## Testing Plan

Runners: `pnpm --filter ./artifacts/overhype-me exec vitest run`,
`pnpm --filter @workspace/api-server test`, and the Playwright suites per
`docs/tests/TESTING.md`.

- **The drawing transform and clip.** For any picture size, frame size and
  fit (contain or cover), the overlay's transform maps the placement's oval,
  label and arrow onto the same screen points as the picture's own pixels,
  and the clip is the picture's placed rectangle. An edge-crossing saved
  placement (a turned oval past the edge) draws nothing outside it in a
  contained frame.
- **The drawers agree.** The editor preview, the hero (each branch) and
  `FactExamples`, given the same placement, name and framing, call
  `drawCutout` with the same geometry and label, through a recording canvas.
  Cases: a version 1 placement (defaults), a turned oval with a swung tip,
  and a cropping frame where the label and bend are kept in view
  (`maskForRegion`).
- **Loading and failure.** With the font delayed, the shimmer shows and the
  overlay appears once ready. With the font rejected or past 1.5 s, an
  unavailable canvas context, or `drawCutout` throwing: the Q11 state shows,
  one report is sent per kind, and nothing is left hidden. A font arriving
  after the deadline replaces the fallback with the cut-out.
- **Bounded retention.** Moving frames out of and back into the near-screen
  region releases and redraws their backing stores; after loading more pages,
  the count of non-released overlays is bounded by those near the screen.
- **The read boundary.** A malformed stored row is left out and logged. A
  version 1 row (no rotation or tip) and a version 2 row both pass unchanged.
  The public answers still list the other examples.
- **The go-live rule.** For each transition in the inventory, a male example
  without a valid placement refuses with `needsFaceMask` in the gap, and the
  same fact with one passes. A pending pick is checked, not the published one.
  A concurrent Clear waits for the publish's commit.
- **Id range.** GET, PUT and DELETE accept an id of exactly
  `Number.MAX_SAFE_INTEGER` and refuse one above it.
- **Containment.** No sequence of move, resize or turn leaves the turned
  outline outside the picture. Every handle's touch target stays in the
  frame, and dragging a repositioned handle does not jump. A loaded
  out-of-bounds placement is not changed.
- **Browser** (`e2e`). A placed example shows a painted overlay and no switch
  on the hero card in all three layouts (portrait, wide, short) and on the
  fact page. A member's own picture gets none. Approved Renders' Save turns a
  refused Approve for production into an allowed one.
- **UAT.** A `capture` step (`docs/tests/uat-doc-format.md`, canvas
  verification) records the drawn overlay on a placed example in each layout
  for David to compare: label, colours, arrow and alignment. His judgement
  steps: the cut-out looks right at a phone's size, upright and held
  sideways.

## Implementation Steps

1. Rename the module to `components/facts/example-mask/`. Retire the
   switch, tag, build label, localStorage key, `LEDGER.md` and
   `questions.json`, recording the answers in `decisions.md`.
2. Build the overlay drawer and its transform. Move every public caller onto
   it, including the short hero branch.
3. Add read-boundary validation in `loadFaceMasks`, and the admin route's
   id range. Record the scoped compatibility review.
4. Add the go-live gap, the `FOR SHARE` read, the refusal words and the
   editor's `onSaved` refresh (per Q12).
5. Add editing containment for new edits.
6. Write the tests above, then the PR with its UAT section.

## Risks and Mitigations

- **Overlay misaligned with an `object-fit` picture.** The transform is one
  pure function, tested against both fits and the crop, and the drawers'
  agreement is tested through a recording canvas.
- **Memory on a long scroll.** Backing stores are released outside the
  near-screen region, with a test bounding the retained count.
- **Facts live today without placements are refused at their next publish.**
  This is intended under Q12 answer 1. The refusal names the gag, and the fix
  is one placement.
- **A stored row the new read rejects hides a cut-out that showed before.**
  Only a row the write path itself would refuse can be rejected. The warning
  names it.

## Questions for David

- **Q11 — what does a visitor see if a cut-out cannot be drawn?**
  1. The plain picture.
  2. The plain picture with a small "your face goes here" note.
  3. No picture.

  Before this point the picture waits behind the loading shimmer for up to
  1.5 seconds; a font arriving later replaces the fallback with the cut-out.

  Recommendation: 1. It keeps the example useful, each case is reported, and
  the reason for the cut-out is not privacy. Astra, after first suggesting a
  note, now calls option 1 reasonable.
- **Q12 — the go-live rule.**
  1. Required at first approval, Publish changes and Reactivate; Clear allowed.
  2. Not required; shown as missing.
  3. Required, and Clear refused while live.

  Recommendation: 1, which Astra also recommends. It holds every new or
  republished fact to it without freezing moderators out of fixing a live
  placement.

## Definition of Done

- The tests in the Testing Plan pass in CI. The UAT section is in the PR body.
- On the dev site, the intended behaviour can be exercised: a placed example
  shows its cut-out on the hero card in all three layouts and on the fact
  page, with no switch. Moderation refuses go-live without a placement, per
  Q12, and allows it after one is placed.
