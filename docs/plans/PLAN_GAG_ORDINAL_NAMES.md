# Plan — gag names are ordinals of the current list

Workstream: #1669

## Summary for David

**Problem.** Admin screens name a gag by a hidden storage number, so a fact's
only gag can be called "Visual gag 2", and a "1 of 3" count beside the heading
reads like page 1 of 3.

**What you get.**
- The "1 of 3" count is gone from the Gags and Renders tabs.
- A fact's gags are called Gag 1, Gag 2 and Gag 3 by their place in the list,
  everywhere an admin sees them: the Gags and Renders tabs, the approved
  renders view, the moderation batch screens, the gag fold queue, the fact sheet, the evaluation
  wizard, the Eval results page, the "Use as…", "Replace…" and "Remove…?"
  prompts, the unsaved-changes warning, batch and bulk-redraw results, error
  messages, and the reason Approve is locked ("Gag 1 needs its male render
  approved.").
- The same gag has the same number on every one of those screens at the same
  moment.
- A screen that shows only some of a fact's gags (for example just the
  published ones) keeps each gag's number, so it may show Gag 2 on its own.
- Numbers follow today's list: adding or removing a gag can renumber the
  others. The default gag and what members are offered never change because of
  a number.
- History entries name the gag by its number today, or "a removed gag" if it
  is gone. Removed gags in render history, and in messages, carry no number
  at all; no screen shows a gag's internal id number any more.

**What it leaves out.** Nothing members see changes; stored data is not
renumbered.

**Questions for David.** None open. Q2 (a gag marked for removal but not yet
published) answered by David 2026-12-07: option 1 — it keeps its number until
you publish; then the rest close the gap.

**How you'll check it.** Open fact #56 in Admin → Facts: the gag is "Gag 1" on
both Gags and Renders, with no "1 of 3"; its History tab names "Gag 1".

**Costs and risks that are yours.** None.

## Problem

Every admin surface labels a gag with its stored `slot` (1–3, assigned lowest
free at creation and never renumbered), and the Gags/Renders panel header shows
`{gags.length} of {maxGags}`. After a gag is removed, the survivors keep their
slots, so labels have gaps and read as identifiers. David: "Don't think of it as
an ID#, think of it as an ordinal number (first, second, third)."

## Direction

Admin clarity on the fact sheet (the visual pipeline's admin surface).

## Product Intent

- The "N of 3" count beside the Visual gags heading is removed.
- Everywhere an admin sees a gag named by number, the number is its ordinal in
  the fact's current list of gags; label word "Gag N".
- The same gag carries the same number on every admin screen at the same
  moment, including server-written messages shown to admins.
- Order is consistent across screens.
- History shows the current ordinal of a gag still in the list, otherwise no
  number.

## Must Not Change

- Default gag, what members are offered, gag order, storage. No slot
  renumbering, no migration.
- Member-facing screens.

## Settled Decisions

- **The list an ordinal counts is the fact's current gags — `loadGags`, not
  removed, ascending slot — draft-removed included (Q2: David chose option 1).**
  One mapping gag id → ordinal is derived from that whole list and preserved
  through every filtered view (Approved Renders, the Pictures summary, batch
  review, the evaluation picker, the fold queue), so a subset may show Gag 2
  without Gag 1; it is never renumbered per screen. (David's Q1 answer: "All
  that matters is what the current list of gags is and that they are in some
  order that is consistent.")
- **Default selection is independent of numbering**: the published default
  can be Gag 2 when a draft-only gag sits in a lower slot.
- **One derivation, server-side, carried on the wire.** The ordinal is computed
  in one exported server function from the fact's gag rows and returned beside
  `slot` on every API shape that today carries a gag's `slot` for display
  (`ordinal: number | null`, null only for a gag no longer in the list), and used by the
  server's own messages (`describeGoLive`). Client components render that
  field; none recomputes it. This is what makes "same number on every screen"
  hold by construction rather than by each screen sorting the same way.
- **History resolves the gag by id against the fact's complete current list at
  read time** — never the subset of gags the returned entries reference
  (`factSheet.ts` `historySubjects` fetches only that subset today). A removed
  gag yields no number even after another gag reuses its slot; the subject
  reads "a removed gag". No audit record is rewritten and no historical number
  is stored.
- **Removed gags in render history** (`RenderHistory.tsx`, "Removed gag #id")
  lose the id: "Removed gag: N renders, the last …".
- **Id-bearing labels are in scope** (the oracle: "everywhere an admin sees a
  gag named by number"): the Eval results' per-picture "gag {id}"
  (`comparisonResults.tsx`), gag action errors (`gagStore.ts`, reaching the
  editor and batch approval), and bulk-redraw failures (`factBulk.ts`, shown in
  the Facts list's run status). Their display names resolve through the shared
  mapping at read time; aggregation keys, frozen evaluation content and stored
  audit records are unchanged; a gag no longer in its fact's list is named
  without a number. `resolver.ts`'s error is out: its only caller maps it to an
  unnumbered member message (`memberPictures/command.ts:282`).
- **Literal and structured references count too**: "Visual gag 1" (the empty
  first gag on the Gags step) and "Use as visual gag 1" become "Gag 1" / "Use
  as Gag 1"; expanded History's "Gag id" detail row is no longer displayed (the
  id stays in the record).
- **Retained results resolve names when shown, never when composed.** Batch
  review outcomes and bulk-redraw failures keep fact and gag ids beside their
  reason; the gag's name is resolved against the current lists at the existing
  refresh / status-read boundary, including outcomes whose renders have left the
  selectable list. No ordinal is ever stored. Bulk failures already stored in
  the old "gag {id}: …" text (status shows the last seven days) are read
  compatibly: the id is resolved to the current name, the explanation kept.
- **`slot` stays** in the API and data model for storage, ordering and tests;
  it stops being shown.
- **Affected-surface oracle**, run at this revision (two searches: labels and
  template strings that interpolate a slot):
  `git grep -nE '[Gg]ag \$\{[^}]*slot|[Gg]ag \{[a-z.]*slot|gagSlot|of \{view.maxGags\}' -- artifacts lib ':!*.test.*' ':!*generated*'`
  and `git grep -nE '`[^`]*\$\{[^}]*slot[^}]*\}[^`]*`' -- artifacts lib ':!*.test.*' ':!*generated*'`.
  Hit list, which is the scope: GagsPanel ×6 (header count, unsaved names,
  remove confirm, card title, example alt, renders card title), ApprovedRenders,
  BatchViews ×4, useGagIdeaActions ×2, FactSheet, EvaluationWizard,
  GagFoldPanel (the cross-fact fold queue, "Fact #N · gag {slot}"),
  historyWords, factSheet.ts, goLive.ts. The second search's other hits
  (`recipe.ts` prompt-template slots, a DB check constraint, an e2e fixture,
  a React key) are not gag labels. The id-bearing labels, literal labels and
  History detail field named in the decisions above are added to this list.
- Now: the above. Never: renumbering stored slots. Tier: product.

## Proposed Design

1. `ordinalsOf(gags)` in `artifacts/api-server/src/lib/gags/` — maps gag id →
   1-based position in the `loadGags` list (slot order); a gag not in that list
   has no ordinal.
2. Gag view (`gagView.ts`), batch review rows and gallery (`batchReview.ts`),
   evaluation-wizard and fact-sheet gag lists, and the go-live gaps carry
   `ordinal`. The zod/OpenAPI shapes in `lib/api-zod` gain the field.
3. `describeGoLive` and its default line say "Gag N".
4. History: `gagSlot` becomes `gagOrdinal` from the same function over the
   fact's current gags; `historySubject` renders "Gag N" or "a removed gag".
5. Client: every hit renders `Gag {ordinal}`; the header count is deleted;
   the unsaved-names list orders by ordinal; render history's removed gags are
   unnumbered.

## Admin/User UX Impact

Admin-only wording. "Visual gags" section heading is unchanged; individual gags
read "Gag N". Members: none.

## Testing Plan

Fixtures distinguish ordinals from both slots and ids:
- Slots 2 and 3 display Gag 1 and Gag 2 in the gag view, go-live reason and
  history.
- A view filtered to only the second gag keeps Gag 2; several render kinds of
  one gag share its number.
- Removal then slot reuse: the new gag gets a current number; an old history
  entry about the removed gag reads "a removed gag", not the new gag's number.
- A draft gag added in a lower free slot renumbers display, while the
  published default and member offering are unchanged.
- Both fact-sheet tabs lose the heading count; the three-gag cap still holds.
- Batch: with two gags and the second's male and female renders waiting, the
  first gag is removed elsewhere, then the male render is approved; after the
  refresh the outcome and the remaining female row both say Gag 1.
- A stored old-format bulk failure ("gag {id}: …") reads with the gag's
  current name after deploy.
- The empty first gag reads "Gag 1"; Eval results and a bulk-redraw failure
  name gags by ordinal; expanded History shows no gag id.
- API assertions establish `ordinal`; component assertions establish that each
  displayed name uses it (not `slot`, not id).

## Implementation Steps

One PR: server function + wire field, server message, history, client labels,
tests.

## Risks and Mitigations

- A missed consumer would compile (handwritten shapes; `request<T>` casts the
  JSON), so the type checker is not the net: the API and component assertions
  in the Testing Plan are, and the two affected-surface searches plus the
  literal labels named above are re-run against the finished diff.

## Questions for David

- **Q2** — answered by David 2026-12-07 ("q2 1"): a published gag marked for
  removal keeps its number until publish.

## Definition of Done

Every admin-visible gag reference in the inventory above (searches, id-bearing
labels, literal labels, History detail, retained results) shows the
current-list name or no number; no "N of 3"; tests above pass; CI green.
