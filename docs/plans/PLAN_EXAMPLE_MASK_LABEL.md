# Plan: the face cut-out label reads "Your face here", in one colour a moderator picks (Issue #1780)

## Summary for David

1. **Problem.** The cut-out's label carries the visitor's name ("DAVID FRANKLIN'S FACE HERE"). A long name shrinks it until it's too small on a card in a list, and the fact text already has the name.
2. **What you get.**
   - Every cut-out label reads "YOUR FACE HERE", whatever name the visitor gave, on the hero card in all three layouts, on the fact page, and in the editor's preview.
   - The label is one colour: white with the heavy dark outline, by default. Placements already saved look as they do today, except that "YOUR" is no longer orange.
   - The cut-out editor gets a colour picker for the label: a few one-tap swatches (white, black, brand orange) and a full colour picker. It appears wherever the editor does: moderation's Approved Renders step and the fact admin's Gags panel. The colour is saved with that picture's placement, and every public view draws it.
   - The label's outline is whichever of the dark outline and a light cream one stands out more against the chosen colour, so any colour stays readable. White and orange keep the dark outline; black gets the cream one.
   - The picker changes only the label. The arrow keeps its orange fill, dark outline and drawing, as the agreed scope says.
3. **What it leaves out.** Colouring the arrow; any way to put the name back on the label.
4. **Questions for David.** None.
5. **How you'll check it.** I read screenshots of all four layouts with a long name entered (the label stays "YOUR FACE HERE"), and of a placement on a white picture with a black label. On your phone, you pick a colour for one placement on Approved Renders, then see it on the Facts page, judging whether the picker is comfortable to use and the label is readable at list-card size.
6. **Costs and risks that are yours.** None. No paid AI run and no database migration. If the code ever had to be rolled back, the colours moderators picked are copied aside first and put back afterwards, so none is lost.

## Problem

The label drawn over each gag example reads "{NAME}'S FACE HERE" from the name the visitor supplied, with the name in brand orange and the rest white. A long name forces the label's font down until it is unreadable on a list card, and the name adds nothing the fact text above it does not already say. Separately, a white label on a light picture can wash out, and a moderator has no way to change it.

## Direction

The cut-out tells a visitor the example picture is meant to carry their face (decisions.md, 2026-12-09, Issue #1733). The fact text carries the personalization; the label is a constant prompt that must stay legible at a list card's size on any picture.

## Product Intent

1. Every face cut-out label reads "YOUR FACE HERE", whatever name the visitor supplied or none: on the hero card in all three layouts, on the fact page's examples, and in the editor's preview.
2. The whole label is one colour. The default is white with the existing heavy dark outline, so placements already saved look the same as today, except that "YOUR" is no longer orange.
3. A moderator can pick the label's colour per placement, in the cut-out editor, wherever it appears: moderation's Approved Renders step and the fact admin's Gags panel. The chosen colour is saved with the placement, and every public view draws it.

## Must Not Change

- The oval, the arrow, their drawing and the editor's existing controls; the placements already saved (they load and draw unchanged apart from the label's words and single colour).
- The go-live rule (a fact cannot go live while an approved gag's hero render has no placement), the plain-picture fallback and its reporting, and the read validation that leaves a malformed stored placement out.
- No database migration; the placement stays in its existing JSON column.

## Settled Decisions

- Everything in decisions.md's 2026-12-09 entry for Issue #1733 stands, except the label's words and colours, which this supersedes. That entry is updated in this PR with David's words (T2 of PR #1769's UAT, and his Q14 answer).
- **Inventory (affected-surface oracle):** `git grep -n "labelText\|labelParts\|suppliedName\|useSuppliedName\|suppliedNameFor" -- artifacts lib`, run at `05861cf`. It hits `example-mask/{geometry,drawCutout,MaskedExample,FaceMaskEditor}.ts(x)`, `FactExamples.tsx`, `hero/HeroFactCard.tsx`, `pages/FactDetail.tsx` and `hooks/use-identity-gate.ts`, plus two test files. The supplied-name hook's only non-test consumers are the cut-out callers (`HeroFactCard.tsx:44`, `FactDetail.tsx:187`), so it goes with the label path. `useRenderIdentity`, which personalizes the fact text, is untouched.
- **The colour is a new optional field on the placement**, `labelColor`: a six-digit hex (`#rrggbb`). When it is absent the label is white. It is written into the one place each layer defines the placement: the handwritten validation schema in `lib/api-zod`, the OpenAPI `ExampleFaceMask` (from which the client types are generated), and the server's stored-placement shape. Validation is the construct: a supplied value that is not `#rrggbb` is refused on save (400). A stored row with a bad value is left out on read, the same as any other malformed placement today.
- **The picker:** three swatches (white, black, brand orange) and a native colour input, in the shared editor, so both panels get it with one change. A colour-only edit counts as a change: it enables Save, survives a reopen, and is part of the unsaved-changes check. Absent and explicit white are treated as the same value, so opening an old placement does not mark it changed.
- **The outline follows the fill by contrast:** of the existing dark ink and the light cream (the oval rim's colour), the label uses whichever has the greater WCAG contrast ratio against its fill, the dark ink on a tie. Default white and brand orange keep the dark outline (orange: dark 6.70:1 against cream 2.50:1, Astra round 1); black gets the cream one. Thickness and all other drawing geometry are unchanged. This is mine to decide: it keeps any chosen colour legible without a second control.
- **The picker changes only the label.** The arrow keeps its existing orange fill, dark outline and drawing (Must Not Change: "the oval, the arrow, their drawing").
- Now: the fixed label; one colour, default white; the picker, saved and drawn publicly; removing the supplied-name path to the picture; tests, captures and decisions.md updated. Next: nothing named. Never: the name back on the label.
- Ceremony: production-phase product feature. Plan reviewed by Astra, David's approval, Codex code-review loop with both assessments on any findings round, a UAT section with capture steps and a human step on David's phone.

## Proposed Design

- **Wording.** The label's text is a constant, "YOUR FACE HERE". The name-derived text and the two-colour split of the label go. The components that drew the label stop taking the visitor's name, and the hooks that existed only to feed it are removed. Fact text personalization (`useRenderIdentity`) is unchanged.
- **Colour.** The drawing function takes the placement's colour, or white when there is none, and fills the whole label with it, choosing the outline by contrast as above. The arrow keeps its orange fill and dark outline.
- **Editor.** The editor's working placement carries the colour. The helper that builds the placement for saving and for change detection includes it. The preview draws it.
- **Server.** Save, read and both public responses (hero pictures and the fact's examples) carry the field through untouched. They already pass the placement through the shared schema, so the work is a schema change and its generated types, not a new path.

## Data Model and Migration Impact

There is no migration. `example_face_masks.mask` is JSON. A new optional key, absent on every existing row, reads as white. Row states:
- An existing row without the key draws white.
- A new row with a valid colour draws it.
- A row with a malformed colour (only reachable by hand-editing the database, since save validates) is left out and logged, as today's malformed placements are.

Rolling back the code leaves rows carrying a key that the old schema rejects. The old read is a `strictObject`, so those rows would be left out after a rollback, which would hold their facts at the next publish. Rollback procedure, written into the PR's Post-merge verification section as notes:
1. Before the revert, copy every placement that carries the key, `(attempt_id, mask->>'labelColor')`, into a named backup table (created with `IF NOT EXISTS`, so a second run is harmless).
2. Strip the key from those rows, so the old code reads them.
3. When compatible code returns, write the colours back from the backup table by attempt id, then drop the table.

So a rollback loses no moderator's colour choice. This is named under Risks.

## Admin/User UX Impact

- Public: the label's wording and colour change on every cut-out.
- Admin: one new control row in the cut-out editor (swatches and a colour input), on both panels.

## Security, Permissions, and Validation

Saving stays behind the existing moderator permission on `/api/admin/example-face-masks/:attemptId`. The new field is validated by pattern on save and on read. It is drawn only as a canvas fill colour, never as markup.

## Testing Plan

- **Drawing:** the label is "YOUR FACE HERE" for a long name, a short name and no name, while the fact text still shows the name. It is drawn in the placement's colour, white when absent, with the outline chosen by contrast: white, black, brand orange, a mid grey (`#aaaaaa`) and a dark blue each get the outline that stands out more. The editor's preview and every public layout draw the same label.
- **Editor:** a colour-only change enables Save, is sent in the PUT, and is shown again on reopen. An old placement with no colour opens with nothing to save.
- **Server:** a valid colour round-trips through save, the admin read and both public responses. An invalid colour is refused with 400. A stored bad colour is left out on read, and the row is unchanged.
- **Captures:** the four existing shots, re-taken with a long supplied name. A new shot of a placement with a black label on a white picture.
- **UAT (human):** on his phone, David picks a colour for one placement on Approved Renders and sees it on the Facts page. He judges whether the picker is comfortable to use and whether the label is readable at list-card size.

## Implementation Steps

One PR:
1. Schema, OpenAPI and codegen.
2. Server pass-through and tests.
3. Drawing and wording.
4. Editor picker.
5. Removing the supplied-name path.
6. Tests, captures and the e2e fixture.
7. decisions.md.

## Risks and Mitigations

- **A code rollback hides placements that carry a colour.** The old strict schema rejects the unknown key. Mitigation: the three-step procedure above (copy the colours aside, strip, restore later), which goes in the PR's Post-merge verification notes.
- **The supplied-name hook might have a consumer the grep missed.** Mitigation: the inventory oracle above, and the typecheck, which fails on any remaining import.

## Questions for David

None. Q15 (whether the picker colours the arrow) is retired: the agreed Must Not Change keeps the arrow as it is (Astra round 1, C2).

## Definition of Done

- [ ] On the dev site, every cut-out reads "YOUR FACE HERE" in one colour, whatever name is entered.
- [ ] A colour picked in the editor on Approved Renders or the Gags panel is saved and shown on the Facts page and the fact page.
- [ ] Placements saved before this change load and draw unchanged apart from the label (white, "YOUR FACE HERE").
- [ ] The Testing Plan's checks pass in CI, and the UAT is accepted.
