# Plan — Gags view: say which live example is out of date, and why (Issue #1368)

## Summary for David

1. **Problem.** When a fact carries "Example stale", nothing on its Gags view shows which picture is out of date, or why.
2. **What you get.** On the Gags view, the moderation screen and the fact sheet alike, each out-of-date live example gets one line under it:
   - *"Drawn by an older engine (Nano Banana 2). Draw it again on Renders to replace it."*, naming the engine; or
   - *"Drawn from an older prompt format. Draw it again on Renders to replace it."*; or
   - *"Drawn by an older engine (Nano Banana 2) from an older prompt format. Draw it again on Renders to replace it."* when both apply.

   The line and the badge come from the same check, so a fact shows the badge exactly when at least one of its live examples carries a "Draw it again" line. Current pictures show no line. Approving or replacing a picture also refreshes the open fact sheet's badge and the Facts list's filter and count, so the screen never shows the badge and the line disagreeing.
3. **What it leaves out.** The same line on the Renders view's locked tiles. That comes next.
4. **Questions for David.**
   - **Q55** — when a live example is out of date but its replacement is already approved and waiting for Publish changes (the badge has already cleared): 1. the line's second sentence becomes *"Its approved replacement goes live at Publish changes."*; 2. no line. **Recommendation: 1.** The old picture is still what members see, and this explains it without asking you to redraw. An approved replacement that is itself out of date doesn't count, and the line keeps saying "Draw it again".
5. **How you'll check it.** On fact #34749 (or any fact with "Example stale"), open the Gags view on the fact sheet and on the moderation screen. The out-of-date pictures carry the line, and the current ones don't. Approve a fresh replacement on Renders, and the line changes to the Q55 wording while the badge clears.
6. **Costs and risks that are yours.** None. There are no paid AI runs: tests use recorded provenance, and your check uses pictures already drawn, plus at most one redraw you choose to make.

## Problem
Seen on dev with fact #34749 (Issue #1368): both live pictures were drawn by Nano Banana 2 from a planner prompt, and today's routed engine is GPT Image 2.6. The fact sheet header and the Facts list say "Example stale". The Gags view's "Live example" tiles say nothing.

## Direction
This serves the fact lifecycle rebuild's needs-attention work (#1018; PR #1364 — Fact lifecycle rebuild, increment 3.3: the needs-attention strip, bulk actions and step-through on the Facts page). This increment makes the "Example stale" reason readable at the picture it is about.

## Product Intent
Under each out-of-date live example on the Gags view (`GagsPanel`'s `OfficialExamples`, shared by moderation and the fact sheet), show one line naming the reason: an older engine (named), an older prompt format, or both. A current example shows no line. The line comes from the badge's own check.

## Must Not Change
- Which facts carry "Example stale", and the Facts page's filter and count. That is the behaviour as merged in PR #1369 (Bugfix: "Example stale" clears once its replacement pictures are approved, not at Publish), including its `draftHoldsCurrentPick` rule.
- The Renders view's "Drawn from an earlier version of this gag…" note, which is a separate check (`isAttemptStale`).
- What members see.
- Nothing is drawn, approved or published by this change.
- The bulk redraw's choice of what to redraw, which also reads `renderIsCurrent`.

## Settled Decisions
- **One predicate, split in two.** `renderIsCurrent` (`lib/factAttention.ts`) is rewritten as the AND of two exported halves: `renderEngineIsCurrent` and `renderPromptIsCurrent`. Each half keeps its own null handling: the recorded-fallback exception, the pre-routing engine defaults, and the unrecorded prompt-version inference. A NULL in either half reads as not current, as the whole does today through its outer `COALESCE(..., false)`. All existing callers (the badge, `draftHoldsCurrentPick`, the bulk redraw, `reviewRenderScenarios`) keep using `renderIsCurrent`, so none of them changes behaviour.
- **The line's scope mirrors the badge's.** The server marks a live example (the approved-stage example of a gag not removed) as out of date only on an approved fact (`approvedFact`). That is the badge's scope, so the line never shows where the badge could not. The replacement state uses `draftHoldsCurrentPick(gag, kind)` itself, so an out-of-date or wrong-kind replacement never reads as "goes live at Publish changes".
- **Agreement, stated exactly.** A fact has the badge if and only if at least one of its live examples carries the "Draw it again" form of the line. Under Q55: 1, the replacement form can remain after the badge clears: the picture is still old, but nothing needs drawing.
- **The engine's name comes from the engine catalogue's label, server-side.** The trailing "(…)" mode note is dropped, so "Nano Banana 2 (edit / image-to-image)" reads "Nano Banana 2". An id absent from the catalogue shows the id itself. The browser applies no freshness rule of its own.
- **The scope check found no new surface.** The view's example reader (`gagView.ts` `examples()`) is the only producer of `GagExample`. Searching for `GagExample` across the repo, excluding tests, finds only `lib/api-zod/src/gags.ts`, `gagView.ts` and `GagsPanel.tsx`. It is a TypeScript interface, not a generated validation schema.
- **The screen agrees, not just the server (Astra C1, round 1).** Today the fact sheet's header badge reads its own response and is only reloaded when the sheet opens. The Facts list is told only when "Unpublished changes" flips. So after the approval that clears the badge on the server, the open sheet still shows it beside the new line. This is a gap left by PR #1369 that this line would make visible. Fix: when the official picks in the sheet's Gags view change (any live or approved-next attempt id), the sheet reloads its fact (attention included) and tells the list to refresh, whether or not "Unpublished changes" flips. Both server predicates are unchanged, and the browser has no freshness rule.
- **Coordination.** The branch is cut from `main` at `582102a`, which includes PR #1369. #1304 (render history) also touches `GagsPanel`, so the `GagsPanel` edit stays inside `OfficialExamples`. The refresh lives in `FactSheet.tsx`. Launch Phase 7 (#1289) is untouched.
- **Now:** live examples on the Gags view. **Next:** the Renders view's locked official tiles. **Never:** an automatic redraw.
- **Ceremony:** production-phase product code. Short plan, Astra review, David's approval, PR, Codex review loop, UAT section.

## Proposed Design
- **API type.** `GagExample` gains `outOfDate: { olderEngine: string | null; olderPrompt: boolean; replacementApproved: boolean } | null`. It is null for a current example, for any example that is not live, and on an unapproved fact. `olderEngine` is the drawing engine's display name when the engine half is false.
- **Server.** In `gagView.ts`, `examples()` reads the attempts through raw SQL aliased `a`. It selects `renderEngineIsCurrent`, `renderPromptIsCurrent`, the drawn-engine id (the same `drawnEngine` expression, exported for this), and `draftHoldsCurrentPick` for each live example's gag and kind. `buildFactGagsView` already has the fact row, and it adds `approvedAt` to that read. If the same attempt is both live and the draft pick, it is the same picture: when it is out of date, the replacement test is false, so the line says "Draw it again".
- **Fact sheet refresh.** `FactSheet` derives a key from `gagView`: each gag's live and approved-next attempt id per kind. When the key changes after the first view, it calls the existing `load()` (re-reading `loadFactSheet`, attention included) and `onChanged()` (the Facts list's reload of results and counts). It sits beside the existing unpublished-changes report, which stays as it is. When refreshes overlap, only the latest one requested may set the fact or its load error, so an older response can't restore a badge state that has since been superseded (Astra C2, round 2).
- **UI.** `OfficialExamples` renders the line in the existing figcaption style, under the role label, on `role === "live"` tiles only. The wording is built from the three fields, as in the Summary.

## Admin/User UX Impact
Admin only: one muted line of text under a picture, with no new controls. Loading, empty and error states are unchanged. "The picture is not available" with an out-of-date provenance still gets the line, because the reason is about provenance, not the file.

## Testing Plan
Runner: `pnpm --filter @workspace/api-server test` (DB-backed against the local test DB) and `pnpm --filter @workspace/overhype-me test`.
- **Invariant: the line and the badge agree.** On seeded facts covering every case, a fact has `example_stale` exactly when one of its view's live examples has `outOfDate` with `replacementApproved: false`. The cases are: engine-old, prompt-old, both, current, recorded fallback (current), pre-routing null engine, unrecorded prompt version (planned and planless), a current replacement, an out-of-date replacement, a wrong-kind replacement, a removed gag, and an unapproved fact.
- **Invariant: splitting the check changed no one.** `renderIsCurrent` gives the same result as before over the same provenance matrix, for the badge, the bulk redraw and `reviewRenderScenarios`. The existing attention and bulk tests stay green unchanged.
- **UI.** `GagsPanel` tests: each of the three reason wordings, both Q55 forms, no line on a current example, and no line on an approved-next tile.
- **Fact sheet transition.** In a `FactSheet` test, a fact has two stale live examples. Approving the first replacement keeps the badge. Approving the second clears it, even though "Unpublished changes" stays true throughout, and the list is told each time. The reverse also holds: a replacement made not current (its pick is replaced by an out-of-date one) brings the badge back. With the first refresh held until after the second completes, the badge stays cleared.
- **UAT.** One judgement step: the line reads right on the real fact sheet and moderation screen. The screen facts above are already asserted by the tests.

## Implementation Steps
1. Split `renderIsCurrent` into two halves, export `drawnEngine`, and add the provenance-matrix test.
2. Add `outOfDate` to `GagExample`, read it in `gagView.ts`, and add the agreement test.
3. Show the line in `OfficialExamples`, and add the component tests.
4. Refresh the fact sheet and the list when the official picks change, and add the transition test.

## Risks and Mitigations
- **The split changes the badge or the bulk redraw without anyone noticing.** The provenance-matrix test pins both the whole check and its halves.
- **A merge collision with #1304 in `GagsPanel`.** The edit is confined to `OfficialExamples`. Merge `main` before opening the PR.
- **Extra reloads.** The key changes only when a pick changes (an approval, a publish, a removal), not on a draw's progress polls, so the sheet reloads only at those moments.

## Questions for David
- **Q55** — the wording on a stale live example whose current replacement is already approved for the next publish. 1. *"Drawn by an older engine (Nano Banana 2). Its approved replacement goes live at Publish changes."* (and the same for the prompt-format and both forms); 2. no line. **Recommendation: 1.** Astra agrees (scope exchange, round 0).

## Definition of Done
- The intended behaviour can be exercised on dev: fact #34749's Gags view shows the line on both screens.
- The tests in the Testing Plan pass, and CI is green.
- The PR carries a UAT section and has had its Codex review.
