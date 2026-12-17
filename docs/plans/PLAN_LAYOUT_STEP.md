# Plan — Layout step: examples, an explanation and an obvious choice (workstream #1893)

## Summary for David

**Problem.** Choosing a shape is three small outline icons with no names, on the Overhype page and in the meme builder. Nothing says what the choice does.

**What you get.**
- On both screens the choice is called **Layout**. It's a row of three example pictures, each at its real proportions and all the same size as each other, slightly blurred and marked EXAMPLE. Under each picture is a radio button and its name: **Horizontal 16:9**, **Square 1:1**, **Vertical 9:16**. Tapping the picture or its button chooses it, and the chosen one gets the orange ring.
- Under the heading, before the pictures, one line says what the choice does:
  - Overhype page: "The AI draws your Overhype in this shape. Choose Turn this into a meme afterwards and your meme starts in the same shape."
  - Meme builder: "Your picture fills this shape. If any edges are cropped, drag the picture in the preview to choose what shows."
- Under the pictures, a short line changes with your pick: "Good for wide screens", "Good for feed posts" or "Good for full-screen phone posts".
- Each screen keeps its default (Vertical for an Overhype, Horizontal for a meme). What gets drawn or made, and its cost, stay the same.
- The member Help pages use the new names.

**I compared four designs** (Proposed Design, *Pattern*). Your tile-and-radio design wins; Astra agrees.

**What it leaves out.** Previews of the member's own fact, tapping to enlarge, and any other part of either builder.

**Questions for David.** None.

**What you send me.** Six pictures, attached in this chat:
- one Overhype drawn at 16:9, 1:1 and 9:16, with the same fact, person and style in all three;
- one meme made at each shape, from the same picture and fact.

Each picture should be at least 600 px on its long side. They'll appear on every fact, so use someone happy to be shown site-wide. Only small, already-blurred copies are stored.

**How you'll check it.** Open an Overhype page and a meme builder on your phone and your computer. You're judging two things: whether a member would understand the three choices at a glance, and whether the examples read clearly as examples on both devices.

**Costs and risks that are yours.** None. No AI run is involved. One trade-off to know: on a short phone the examples take more room, so you may need to scroll farther to reach the meme builder's picture picker. The preview stays in view.

## Problem

`AspectRatioToggle.tsx` renders three 36 px buttons holding only an outline rectangle, beside the word "Ratio". Their names ("Landscape 16:9" and so on) exist only as `aria-label`s, so a sighted member cannot read them. The Overhype page's step line, "The shape your Overhype is drawn in.", says nothing about the consequence. The meme builder shows the control with no explanation at all. The same component serves both screens (`AiPictureFlow.tsx:622`, `Step2Image.tsx:341`).

## Direction

David, 2026-12-14: "We need to make the Shape selection in the Overhype builder much clearer about what it will do." Then (Q1: 2): "the critical element is having an example, a good explanation, and an obvious way to choose." This increment makes the shape choice explain itself on both screens that offer it.

## Product Intent

1. On the Overhype page, a member choosing a shape sees an example of each shape, reads a plain explanation of what the choice will do, and has an obvious way to choose.
2. The step is named "Layout". The options are Horizontal (16:9), Square (1:1) and Vertical (9:16).
3. The meme builder's shape control gets the same treatment, with wording and examples suited to a meme (Q2: 2). In the meme builder, the shape crops the chosen background to fit and the member can drag to reposition it. On the Overhype page, the shape is what the AI draws in.
4. The examples are six fixed pictures supplied by David (Q3: 1, Q4: 2): one per shape per screen. They are shown small, slightly blurred, and carrying the existing red EXAMPLE mark.
5. The plan evaluates the UX pattern and proposes the best one (*Proposed Design*, *Pattern*).

## Must Not Change

- Each screen's default: Vertical (`portrait`) on the Overhype page, Horizontal (`landscape`) in the meme builder. A restored meme draft or an Overhype hand-off keeps its own shape.
- What is drawn or made, and what it costs. The value sent to the server stays `landscape | square | portrait`.
- The shape carrying into "Turn this into a meme" (the picture hand-off).
- Drag-to-reposition (framing) in the meme builder. The meme builder's arrangement rule (#850: whichever arrangement shows the picture larger wins, recomputed on a shape change).
- Keyboard and screen-reader use:
  - one radio group and one Tab stop;
  - arrows and Home/End move the choice (`rovingFocus.ts`);
  - visible focus and announced selection.

## Settled Decisions

- **Pattern: three selectable example tiles**, each whole tile one radio (*Pattern* below). Astra concurred at the scope exchange and in round 1 (C1).
- **"Layout" names the choice on both screens.** It's David's word for the Overhype step, and using it in the meme builder too gives one concept one name (my call, reversible).
- **Examples are static files** in the web app's `public/images/layout-examples/`. There are six, resized to about 2× their largest displayed size, in WebP format. They are not stored in the database or served by the API: they are fixed, site-wide, and change only with a commit.
- **The blur is baked into those files** when they are processed, so no sharp copy of David's pictures is ever public (Astra, round 1). Retuning the blur means reprocessing six files, which is cheap. David's originals are not committed. The EXAMPLE mark is an overlay, as on the Style step, and the labels stay sharp.
- **No tap-to-enlarge.** A tap selects (C1).
- **Test hooks kept.** Each option keeps its `data-testid="aspect-<id>"`, so the e2e suites that drive the shape still find it.
- **Tracking:** this passes the Preflight increment test as one increment covering both screens. They share one component, and splitting them would ship two different patterns for one concept in between.
- **Now:** both screens as above. **Next:** none named. **Never:** a live preview of the member's own fact. **Ceremony:** full feature loop (production phase).

## Proposed Design

### Pattern

I judged four candidates against the three critical elements: an example, an explanation, and an obvious choice.

| Pattern | Example | Explanation | Obvious choice | Verdict |
|---|---|---|---|---|
| A. Dropdown, with one example beside it that swaps | One at a time, so comparing needs memory | Fits | The options are hidden behind a tap, so the current state can't be seen at a glance | Rejected |
| B. Segmented text buttons, with one swapping example | One at a time | Fits | Good | Weaker than D: the example and the choice are separate, so the eye goes back and forth |
| C. Bare outline frames with names (today's icons, enlarged) | A frame, no picture | Fits | Good | Fails the example requirement |
| **D. Three example tiles at true proportions, with a radio and name under each, whole tile selectable** | **All three at once: the difference in shape is the first thing seen** | **Fits above and below the row** | **Every option visible, one tap, chosen state visible at a glance** | **Chosen** |

D is a "visual radio card", the standard pattern for choosing among a few options whose difference is visual. It is David's preferred candidate.

### The control

The shared `AspectRatioToggle` becomes the tile row. Each screen supplies its examples and its fixed line through props. The option ids, `value`/`onChange` and the per-option test ids are unchanged.

- **Heading.** "Layout". On the Overhype page it stays the numbered `StepHeading`. In the meme builder it replaces the small "Ratio" label, in the same position.
- **The fixed line**, under the heading and above the tiles, so the consequence is read before the choice. On the Overhype page it is the `StepHeading`'s own line, as every step has.
- **Accessibility.**
  - A `radiogroup` named "Layout", with one `radio` per tile.
  - Each tile's accessible name is "Horizontal 16:9", "Square 1:1" or "Vertical 9:16".
  - The group is described (`aria-describedby`) by both lines.
  - There is no live region, since arrowing through the options would then announce on every step.
- **Each tile**, top to bottom:
  - the example picture inside a frame of the tile's ratio, with the ExampleMark over it and `alt=""`, since the radio's name carries the meaning;
  - a radio circle, the name, and the ratio in small text.

  The chosen tile gets the orange ring (`#ff6b35`, today's active colour) and a filled radio circle. An unchosen tile has a neutral border that brightens on hover.
- **A missing or failed picture.** The frame still shows at its ratio with no picture, and the choice still works. The layout does not shift.
- **Under the row,** the line for the chosen shape. The copy is as written in the Summary. It is member-facing copy, so it uses no em dashes, and David approves it with the Summary.

### Copy accuracy

- **The Overhype line** promises only that the AI is asked for this shape, not that every part of the scene appears.
- **The hand-off.** The shape carries into a meme through **Turn this into a meme** (the `OverhypePage.tsx` hand-off). Picking the same Overhype from the meme builder's background picker changes only the background, so the line names the button.
- **The meme line** says "if any edges are cropped" because the renderer crops only where the picture and the shape differ (`coverPlacement`, `lib/api-zod/src/memeCanvas.ts:143`). It clamps the pan to zero when they match, so there is no drag room then.
- **The "Good for…" lines** avoid promising how other services display a picture.
- The changing lines live in one table beside the component, keyed by shape, used by both screens. Only the fixed line differs per screen.

### Sizing

**The three pictures have equal area**, each at its true proportions: 96 × 54, 72 × 72 and 54 × 96 px. The first draft used equal heights, which gave Horizontal 3.16 times Vertical's area and left Vertical about 43 px wide on a small phone (Astra, round 1).

Each picture is centred in a common slot with a 96 px target height, so the radios and names line up below. Each column is at least 72 px wide for its label. 96 + 72 + 72, plus two 12 px gaps, is 264 px. That fits inside a 320 px phone's 288 px content width and the 420 px column. Below that width, the three scale down together and keep equal areas. On a short screen the slot height may come down to keep the control usable. Equal areas, readable labels and the #850 arrangement rule are kept. If they can't coexist on a 320 × 568 phone, the control's sizing is reconsidered before any loss of usability is accepted.

The meme builder's arrangement rule (`useWideBuilderLayout`) reads the preview's space, not the controls' height. So the taller control changes only how far the stacked controls scroll. T-8 checks that this stays usable.

## Admin/User UX Impact

- **Overhype page:** the "Shape" step becomes "Layout", with its new line, the tile row and the changing line. Its step number is unchanged.
- **Meme builder:** "Ratio" becomes the same arrangement with the meme line, in the same place among the controls, in both arrangements.
- **Member Help:**
  - `docs/manual/help/overhypes.md` names the step **Layout**.
  - `docs/manual/help/making-memes.md` replaces "Ratio sets the shape: landscape, square or portrait" with Layout, Horizontal, Square and Vertical, and the crop-and-drag behaviour.
  - Both are regenerated with `generate:help`.
- **States:** the only state beyond the normal one is a picture that fails to load (above). The pictures are static and small.

## Testing Plan

Invariants. The component tests are in `AspectRatioToggle.test.tsx`; the e2e tests go in the existing suites.

- **T-1 Choice:** tapping a tile anywhere (picture, circle or name) selects it, and exactly one tile is chosen at any time. Each tile's accessible name is its visible name and ratio.
- **T-2 Keyboard:** the group is one Tab stop. Arrows and Home/End move and select. Focus is visible.
- **T-3 Explanation:** the changing line matches the chosen shape after every change, for all three shapes, on both screens. Each screen shows its own fixed line and never the other screen's.
- **T-4 Defaults:** a fresh Overhype page starts on Vertical, and a fresh meme starts on Horizontal.
- **T-5 Hand-off, as one journey on Square** (Square differs from both defaults):
  - the Overhype page sends Square;
  - the finished-page mock in `aiPictureFlow.spec.ts` echoes the submitted shape instead of its hard-coded landscape;
  - Turn this into a meme opens the builder with the Square tile chosen;
  - after a reload, the restored draft keeps Square (the hand-off is used once, then the saved draft restores it).
- **T-6 Framing:** with a background that has crop room in the chosen shape, dragging changes both the preview and the saved framing, and the chosen shape is kept.
- **T-7 Examples:** each screen loads its own three pictures (the Overhype set on the Overhype page, the meme set in the builder), each with the EXAMPLE mark, whatever fact, look or background is chosen.
- **T-8 Geometry:** at 320 × 568, at 390 × 844, and in the wide arrangement's 420 px column:
  - the three pictures' areas are equal within 5%;
  - each picture's width ÷ height matches its ratio within 2%;
  - the radios share one baseline;
  - no label is clipped or wrapped mid-word;
  - the row never overflows horizontally.

  On the 320 × 568 stacked meme builder, signed in with a background chosen, in both the Public and the taller Private state:
  - all three tiles, the chosen state and both lines can be scrolled into the space between the locked preview and the action bar;
  - after an arrow key, the focused tile and its chosen state are visible in that space. The #850 arrangement tests in `builderWideLayout.spec.ts` pass unchanged.
- **Accessible name:** `a11yJourneys.spec.ts:226` finds the group by its name. That changes from "Aspect ratio" to "Layout" along with the control.
- **Help:** `check:help-content` passes after regeneration.

Runners: `pnpm --filter overhype-me test`, and the e2e suites in `TESTING.md`. Capture steps (pixels only): both screens at phone and desktop width, with each shape chosen, for the PR and the UAT.

**UAT (judgement only):** on a phone and a computer, would a member understand the three choices at a glance on each screen? Do the examples read clearly as examples?

## Implementation Steps

1. Process David's six pictures into `public/images/layout-examples/` (`overhype-{horizontal,square,vertical}.webp`, `meme-…`). Check each one's ratio is within 2% of its shape, resize it, and bake in the blur.
2. Rebuild `AspectRatioToggle` as the tile row, with the changing-line table and props for the examples and the fixed line.
3. Overhype page: change the step heading to "Layout", give it the new line, and pass the Overhype examples.
4. Meme builder: add the heading and the meme line, and pass the meme examples.
5. Write tests T-1 to T-8, and update the existing component test and the accessibility journey's group name.
6. Update the Help pages and regenerate them.
7. Take captures at phone and desktop width, run `/simplify`, and open the PR.

## Risks and Mitigations

- **A taller control pushes the meme builder's picture picker further down on a phone** (a Summary trade-off). At 320 × 568 the preview and action bar leave roughly 100 px of open space (Astra's estimate from current styles, to be measured). The 96 px slot and compact labels limit this. T-8's short-phone check and the phone captures show the real cost, and the slot height is tuned in one place.
- **Pictures not yet received.** The build doesn't need them, since the frames work empty. The PR does not open for review until all six files are in it.
- **A picture at the wrong ratio would misrepresent its shape.** Step 1's ratio check rejects it, and I ask David for a replacement.

## Questions for David

None. The copy and the pattern are approved with the Summary.

## Definition of Done

- Both screens show the Layout row, as specified, with David's six pictures.
- Every Testing Plan invariant passes in CI, and the Help check is green.
- The intended behaviour can be exercised on the dev site, on both screens.
