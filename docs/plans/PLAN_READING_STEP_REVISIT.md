# Plan — the Reading step stays reachable for the whole review

Workstream: #1764

## Summary for David

1. **Problem.** In the moderation review window, Reading is skipped once a note
   is approved. You can't see the reading again or run it again. Back on Gags
   and renders jumps straight to Triage.

2. **What you get.**
   - Reading works like every other step. In the top bar you can click any step
     up to the one the review has reached. Back on Gags and renders goes to
     Reading, and Back on Reading goes to Triage. Continue on Reading takes you
     forward to Gags and renders.
   - Going back only changes the screen you're looking at. The review stays
     where it was.
   - Past the first pass, Reading shows the approved note, the latest reading
     (the AI's original wording, even if you edited it before approving) and
     its research, plus a **Run the reading again** button. A new reading
     updates on screen while it runs, and when it's finished it appears as a
     draft beside the approved note.
   - Nothing changes until you press **Use this note**. That saves the note the
     same way the Edit link on Gags and renders does, and it also records that
     the new reading's research is the research behind the note.
   - **What Use this note does to gags depends on where the review is.** While
     the review is on gags: new ideas are written, and gags that are still
     exactly an earlier idea are replaced. Hand-edited gags are kept. Once
     renders have started (Test Renders): new ideas are written and no gag
     changes by itself. This is the rule you set on 2026-11-21, and it is
     unchanged.
   - Approve the humor note still appears only the first time through.

3. **What it leaves out.** Reopening the fact's wording. A re-run never sends
   the review backwards.

4. **Questions for David.** None. Q1 is answered (option 1).

5. **How you'll check it.** Open a review at Test Renders. Click Reading in the
   top bar, then use Back and Continue through all four steps. Run the reading
   again, watch it finish, and press Use this note. You're judging whether the
   order of the steps and the approved-versus-new layout make sense. The
   automatic tests cover the rest: that ideas arrive, your gags are left
   alone, and the review doesn't move backwards.

6. **Costs and risks that are yours.** Each Run the reading again is one paid
   model call. By my estimate that is pennies per run, well under the $1 that
   gets logged; I couldn't confirm the exact price, and the reading engine's
   price in its cost table would settle it. Nothing in this is irreversible.

## Problem

The review window is a four-step wizard (Triage → Reading → Gags and renders →
Approved Renders), but the Reading step has a screen only while the review's
stored stage is `reading`. Once the note is approved the step cannot be opened
from the header, the Back buttons skip it, and the reading cannot be run again.

## Direction

David, 2026-12-09: "This should be a sequential process with steps that are
indicated by the top navigation and buttons at the bottom that allow me to move
forward or backwards through the steps. Reading is just another step." And: "I
may want to re-run the AI check. I should be able to go back and see that
screen again."

## Product Intent

1. Reading is an ordinary step. In the header, every step up to the one the
   review has reached can be opened, as today's rule allows for the others
   (Approved Renders keeps its unsaved-gags guard). Back on Gags and renders
   goes to Reading; Back on Reading goes to Triage; on Triage for a review past
   Reading, Continue goes to Reading; on Reading for a review past it, Continue
   goes to Gags and renders. "Approve the humor note" appears only on the first
   pass (stored stage `reading`).
2. Navigation never moves the stored stage.
3. Past the first pass, Reading shows the approved note, the latest reading
   run's draft and its reference research, and "Run the reading again".
4. A re-run past Reading leaves the review where it is. Its finished draft is
   shown beside the approved note. Nothing changes until "Use this note", which
   saves the note through the existing humor-note save and records that run as
   the note's source.

## Must Not Change

- Gags edited by hand, and renders drawn or approved.
- The first pass through Reading: draft, edit, Approve → Gags, and ideas
  written from the draft while the stage is `reading`.
- Editing the note on Gags and renders (Edit link), including that it leaves
  the note's recorded source reading as it is.
- The fact's wording, locked after Triage.
- A re-run finishing past Reading writes no gag ideas and changes no gag.
- The note-change effects of 2026-11-21, which depend on the stored stage:
  prefill replacement at `gags` only.

## Settled Decisions

- **Q1 (David, 2026-12-09): option 1.** A re-run never moves the review back;
  only "Use this note" applies it.
- **decisions.md 2026-11-21.** A changed note writes fresh ideas. Untouched
  pre-filled gags are replaced only while the stored stage is `gags`:
  `fillState` returns `"none"` for any other stage
  (`artifacts/api-server/src/lib/gags/prefill.ts:213`,
  `if (review.workflowStage !== "gags") return "none";`). This plan uses that
  rule as it is and does not change it.
- **A finished re-run past Reading cannot write ideas: enforced by a
  construct.** The reading job queues ideas only when the review is at
  `reading` and this is the fact's latest run
  (`artifacts/api-server/src/lib/readingJobs.ts:239`,
  `if (!stored || !review || review.status !== "pending" || review.workflowStage !== "reading") return;`).
  The job already runs at `gags` and `test_renders` (`reviewIsPreparing`,
  `PREPARING_STAGE_VALUES`). Only the retry route's eligibility
  (`canRetryReading`: `stage === "reading"`) blocks a later start.
- **The data is already served.** The review detail returns `reading`
  (`latest` and `approved`) at every stage (`reviews.ts:455`,
  `readingView(latestRun, stagingFact)`). No migration and no new store.
- **Writers of the note's source reading (affected-surface oracle).**
  `git grep -n "humorNoteReadingId" -- 'artifacts/api-server/src/**/*.ts' 'lib/**/*.ts'`
  finds one write: `reviews.ts:880` (approve-reading). The others are reads
  (`factSheet.ts:118` and `:136`, which picks the research shown on the live
  fact sheet; `reviews.ts:445`). This plan adds the second write, through
  "Use this note" only.
- Now: header/Back/Continue through Reading at every non-terminal stage; the
  past-Reading view; Run the reading again past Reading; Use this note.
  Next: none named. Never: reopening the wording; a re-run moving the stage.
- Ceremony: production phase, standard loop; tier `product`.

## Proposed Design

1. **Which steps can be opened.** `canOpenWizardStep` lets Reading open at
   `reading`, `gags` and `test_renders`. Triage, Gags and renders and Approved
   Renders keep their rules. Terminal stages still open nothing. Every caller
   (header, Back, Continue) follows this one rule. The Reading body renders
   whenever the step is Reading and the review is unresolved, not only while
   the stage is `reading`.
2. **The footer per step.** Triage at a later stage: Continue → Reading.
   Reading at stage `reading`: today's footer (Back to Triage, Reject; approve
   in the body). Reading past it: Back → Triage, Continue → Gags and renders,
   Reject as on the other steps. Continue never depends on the state of a
   re-run. Gags and renders: Back → Reading.
3. **The Reading body past the first pass.** The approved note (read-only),
   labelled as the approved note. Then the latest run in its own state:
   - pending: the live "Reading the fact…" line
   - failed: the reason and Try again
   - ok, and its id differs from the approved note's source: its draft in an
     editor, with **Use this note**
   - ok, and it is the approved note's source: its original AI draft shown
     read-only, since the approved text may have been edited from it

   Then the research of the latest successful run, labelled as from that
   reading, and **Run the reading again** whenever no run is pending. The
   approved note stays visible in every state. When the latest run is pending
   or failed, the latest *successful* run's draft and research stay shown: the
   review detail's reading view adds that run (most recent `ok` run of the
   fact, from the stored runs) beside `latest`, since today it returns only the
   absolute latest run. No migration.
4. **Run the reading again past Reading.** `canRetryReading` admits
   `reading`, `gags` and `test_renders` while the review is pending. The route's
   refusal of a run already pending (409 `READING_PENDING`) and of terminal
   reviews stays. At stage `reading` with a successful run, the button is also
   offered, so the step reads the same on every pass.
5. **Use this note.** The existing `PUT /admin/reviews/:id/humor-note` accepts
   an optional `readingId`. When it is given, the save checks under the
   existing lock order (review, then fact) that it names the fact's latest
   run, and that the run is `ok`. Otherwise it refuses with 409, as
   approve-reading's `newer_reading` / `READING_NOT_READY` do, and the screen
   says the reading was overtaken. When the check passes, the save sets
   `humorNoteReadingId` to it along with the text. With no `readingId` (the
   Edit link), behaviour is unchanged. The admin-action record carries the
   reading id. Idea writing and prefill follow the existing changed-text rule,
   stage-dependent as settled.
6. **Live status.** The detail poll that today runs while the stage is
   `reading` and the latest run is pending runs whenever the latest run is
   pending at any unresolved stage, with no timeout, as now. Leaving Reading
   and returning shows the current state.

## Admin/User UX Impact

Admin only. Copy follows the step's existing voice: "Approved humor note", "New
reading", "Use this note", "Run the reading again", and a line under the new
reading saying it changes nothing until used. No member-facing change.

## Security, Permissions, and Validation

All routes stay `requireAdmin`. `readingId` is validated as an id, and a
foreign or stale id is refused by the latest-run check. The retry stays
refused while a run is pending, so repeated presses cannot stack paid calls.

## Testing Plan

- **Unit:** `canOpenWizardStep` for every target × stage, Reading open at the
  three unresolved stages and at none of the terminal ones.
- **Route (database-backed):** retry at `gags` and `test_renders` starts a run;
  it is refused while pending and on a resolved review. A run finishing at
  `gags`/`test_renders` stores its result and queues no ideas. A save with the
  latest ok `readingId` sets the text and the source; one with an older or
  failed run is refused and changes nothing. A save without `readingId` leaves
  the source as it was.
- **Browser (E2E), extending `e2e/moderationReading.spec.ts`:** at
  `test_renders`, header and Back/Continue reach all four steps. At both
  `gags` and `test_renders`, a re-run goes from pending to a visible draft
  without a refresh, including after leaving Reading and returning; the
  approved note stays visible while pending and after a failure; Continue
  stays available; first-pass Approve is absent. Finishing a re-run adopts
  nothing. Use this note submits the shown text and the reading id, updates
  the approved note, and shows the overtaken-reading refusal. The stored stage
  is unchanged after navigation, a re-run and adoption. The first-pass flow
  is unchanged (the existing spec).
- **Reading view:** the approved note's own run shows its original draft
  read-only when the approved text differs from it; reopening with a newer
  pending or failed run still shows the last successful run's draft and
  research.
- **Regression:** existing prefill tests (replacement at `gags` only) and the
  approve-reading tests pass unchanged.

## Implementation Steps

One PR: shared eligibility (`canOpenWizardStep`, `canRetryReading`), the
save's `readingId`, the Reading body and footers, polling, tests.

## Risks and Mitigations

- **A moderator expects Use this note to rework gags at Test Renders.** The
  line under the new reading says what it changes at the current stage.
- **A reading run is pending when the moderator leaves the window.** It
  completes as now. The next open shows it, and only Use this note applies it.

## Questions for David

None open. Q1 answered (option 1).

## Definition of Done

CI green; Codex review returned and threads resolved; the UAT section in the
PR body; the Post-merge verification run at close-out.
