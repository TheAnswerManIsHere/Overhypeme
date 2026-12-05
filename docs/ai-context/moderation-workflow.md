# Moderation Workflow

> Staged, cost-gated review of submitted facts. Source of truth for the
> stages and their guards: `lib/api-zod/src/moderationWorkflow.ts`. Routes:
> `artifacts/api-server/src/routes/reviews.ts` (the review and its
> transitions) and `artifacts/api-server/src/routes/gags.ts` (a fact's gags and
> their renders). Admin UI: `artifacts/overhype-me/src/pages/admin/moderation.tsx`.
> Rewritten to the code as built in launch Phase 13, increment 2 (plan
> `docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md`); the history of how it got here
> is `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md` and `decisions.md`.

## Why staged moderation exists

The reading, the gag ideas and every test render **cost money** (model calls,
image generation). A **cheap human triage gate comes first**, so no paid work
runs on spam, duplicates or weak submissions; paid prep starts only after a
moderator provisionally approves a submission, and every test render starts
only when a moderator asks for it ([decision](./decisions.md), 2026-11-25).

## Stages and steps

Submissions land in **`pending_reviews`** (never directly in `facts`) with a
status (`pending | approved | rejected`) and a workflow stage (migration
0155):

```
triage ──provisional approve──> reading ──approve the reading──> gags
                                                                   │ the first "Save and draw"
                                                                   │ (passes the gags gate)
                                                                   ▼
                                                              test_renders ──approve for production──> approved
reject (with a reason) from any of the four ─────────────────────────────────────────────────────────> rejected
```

The **moderation screen shows four steps**, not one per stage:

| Step | Shows | Stage(s) |
| --- | --- | --- |
| Triage | the wording (editable here only), the duplicate verdict, the submitter | `triage` |
| Reading | the draft humor note and the research it was written from | `reading` |
| **Gags and renders** | the gag ideas, then each gag's editor, render window and drawn versions | `gags` ("Writing gags") and `test_renders` ("Testing renders") |
| **Approved Renders** | each gag's approved examples, the final hashtags, Approve for Production | a view at `test_renders`, not a stage |

The stored stages and their transitions are unchanged by the step merge; the
screen maps both `gags` and `test_renders` to the one workbench step
(`stageToWizardStep`, `artifacts/overhype-me/src/components/admin/moderationQueueState.ts`).

**Reject, with a required reason, is on every step until a fact goes live**
(`canReject`: status `pending` and a non-terminal stage; decisions.md
2026-11-17). Past triage it asks for confirmation. Rejecting a submission that
was never approved purges its staging fact with its renders and their files
(`artifacts/api-server/src/lib/rejectedSubmissionPurge.ts`); the review row and
its reason stay. Reasons: `duplicate | spam | offensive | lame | visual`.

## The ingestion funnel — one entrance

Every way a fact enters goes through `createTriageReview`
(`artifacts/api-server/src/lib/moderationStaging.ts`): a member's submission
and an admin or API-key import both insert a `pending_reviews` row at
`triage`. `facts.is_active` defaults to `false`, so a fact is never born live.

**Triage shows a duplicate verdict, never a percentage** (plan
`docs/plans/PLAN_DUPLICATE_VERDICT.md`): the server checks the saved wording
(`artifacts/api-server/src/lib/duplicateVerdict.ts`) and stores
`duplicate | distinct | unavailable` with the matched or nearest fact. A
near-duplicate is either rejected as `duplicate` or accepted as a fact of its
own; nothing links one fact to another
([`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md#every-fact-stands-alone)).

### The AI's triage suggestion

Each submission at triage gets an AI suggestion — accept, or reject as
`duplicate`, `spam`, `offensive` or `lame` — with a short reason (launch
Phase 13, increment 3; `artifacts/api-server/src/lib/triageSuggestion.ts`).
It is advice only (Q7): **no route acts on it**, and the accept and reject
routes never read it (`phase13.triageSuggestion.test.ts` scans the routes
for it).

- **When it is asked.** Once the duplicate check stores its verdict, and
  again after a triage wording edit: the job reads the wording and the
  duplicate evidence, and the review stores a hash of them
  (`ai_suggestion_input`). The same input is never asked twice.
- **A suggestion belongs to the wording David sees.** A finished job installs
  its answer only while the review is still pending at triage and its input
  hash still matches, under the review's lock; anything else is discarded as
  superseded and never overwrites newer advice. The screen marks a shown
  suggestion out of date while the wording is being edited.
- **Its cost** is the `triage_suggestion` queue's, recorded under the ledger
  kind "Triage suggestions"; it stops while paid AI is paused, and the screen
  then says the suggestion is unavailable, with why, and keeps watching it
  until it lands. A wording save or a stored duplicate check puts the shown
  suggestion aside at once and shows its replacement when it lands. The step is listed on
  the read-only AI Settings page.
- **Its record.** The queue's header shows how often David's decision
  matched it (`GET /admin/reviews/suggestion-agreement`: an accept matched
  by a provisional approval, a reject by a rejection with that reason), and
  the dashboard's triage row sums what the suggestions say.

This is the one paid call before provisional approval; everything else paid
still waits for it (*Why staged moderation exists*).

### The wording locks at triage

The wording is edited **only at triage** (`POST /admin/reviews/:id/wording`,
allowed while the review is at `triage` with no staging fact). Provisional
approval takes the review's lock and creates the inactive **staging fact**
from the wording it reads under that lock, so an edit either lands first or is
refused. Trigger `facts_text_is_locked` refuses any later change to
`facts.text`.

## Reading

Provisional approval moves the review to `reading` and starts the reading run
(`artifacts/api-server/src/lib/readingJobs.ts`): research, then a draft humor
note. The moderator edits the note if needed and approves it (`POST
/admin/reviews/:id/approve-reading`), which moves the review to `gags` and
starts the gag ideas. The taxonomy runs beside moderation and gates nothing.

## Gags and renders — the workbench

One screen for the `gags` and `test_renders` stages (launch Phase 13,
increment 2; David, 2026-12-03). Top to bottom:

1. **Gag ideas** (`VisualConceptCandidates`): "Writing gag ideas…" while
   pending, failed with its retry, or the cards when ready. Each card offers
   its uses on the gags below: instead of the default gag, as another gag, or
   in place of gag N. Ideas apply only through that explicit action.
2. **One card per gag** (one to three gags, plan `docs/plans/PLAN_THREE_GAGS.md`):
   the scene editor with its speech bubbles, the gag's one-line descriptions,
   and **one render window with a subject choice — male, female or pet, male
   by default**. Switching the choice shows that kind's latest render of the
   current content, or "Not drawn yet"; it never draws.
   - **"Save" draws nothing.** **"Save and draw"** saves the edit, then asks
     for a render of the chosen kind; the render draws exactly the saved
     content. With nothing unsaved the button reads "Draw" or "Draw again".
   - **The first "Save and draw" on a review at `gags`** passes today's gate
     (`POST /admin/reviews/:id/approve-visual-concept`: a saved non-empty
     scene, else `CONCEPT_MISSING`; gag ideas exactly `ok`, else
     `IDEAS_PENDING` or `IDEAS_NOT_GENERATED`; no fill running, else
     `GAGS_FILLING`) and moves the stored stage to `test_renders`, then draws.
     A refusal draws nothing and shows its usual words. There is no separate
     "approve the gags" button. The server's guard stays: a render asked for
     while the review is at `gags` is refused `GAGS_STEP`
     (`assertCanRunGagRenders`, `artifacts/api-server/src/lib/gags/gagStore.ts`).
   - While the ideas are pending, or a fill from them is running, "Save and
     draw" is disabled with its reason.
   - **"Approve this render"** makes the render that kind's example in the
     draft (`approveGagRender`). It publishes nothing.
   - **Drawn versions:** each render stores the gag as it drew it
     (`image_prompt_attempts`, read through the render history), so a
     version is a scene that was drawn. The strip shows each drawn content
     once, newest first, with its male render; picking two shows their scenes
     side by side with the differences marked; **"Use this version"** puts an
     earlier scene back in the editor as an unsaved change, which a save
     keeps without drawing.
   - The gag's **render history** sits below, as it did on Test Renders.
3. **Render progress** keeps its words (queued, drawing, saving, retrying,
   failed, refused) and the 2-second poll; an engine refusal is final and
   says so.

**Automatic pre-fill never reaches render review** (decisions.md 2026-11-21):
the fill from the first ideas runs only at `gags`, and the stage moves at the
first draw, so once rendering has begun refreshed ideas arrive only as cards.

## Approved Renders

A view of what has been approved, reached from the workbench at
`test_renders` ("Continue to Approved Renders"). Each gag shows its approved
**hero render** (its male example) and any approved female and pet examples —
the draft's picks when the gag has a draft change, else the published ones —
or "No approved render yet — approve one on Gags and renders". It holds the
**Final hashtags** editor and **Approve for Production**. A place per gag is
kept for **styled examples**, which a later increment draws and approves.

## Production approval — one exit

`POST /admin/reviews/:id/approve-for-production` (`approveForProduction`,
`artifacts/api-server/src/routes/reviews.ts`), in one transaction under the
review's lock and then the fact's:

1. refuses without at least one hashtag (`HASHTAGS_REQUIRED`);
2. publishes the draft gag set (`publishDraft`,
   `artifacts/api-server/src/lib/gags/publish.ts`), which re-checks the
   go-live rule: every offered gag has its approved male example of its
   current content and a reviewed description (`checkGoLive`; female and pet
   are optional since 2026-11-28). A failure is refused `CONCEPT_MISSING`,
   naming each gag and what it lacks;
3. activates the fact through `activateFact`
   (`artifacts/api-server/src/lib/factActivation.ts`), a compare-and-set on
   the wording;
4. marks the review `approved` and attaches the hashtags.

After commit it embeds the fact and notifies the submitter. The trigger
`facts_live_requires_approved_gag` (migration 0139) backstops the rule: no
writer can leave a live fact without an approved gag.

## Batch views in the queue

The moderation queue has two batch views beside the queue itself (launch
Phase 13, increment 2), opened by `?view=renders` and `?view=publish`; the
dashboard's "Needs you" rows link to them.

- **Renders to review** (`GET /admin/gags/renders-to-review`): every
  finished render, at the facts at `test_renders`, that is the newest render
  of its gag's current content for its kind and is not that kind's pick (the
  dashboard's renders row reads the same rule, `rendersToReviewOf`,
  `artifacts/api-server/src/lib/gags/batchReview.ts`). **"Approve selected"**
  (`POST /admin/gags/approve-batch`, at most 50) runs the single-render
  approval once per render, server-side, in order, each with the kind's pick
  the admin saw; a render another approval overtook is refused
  `PICK_CHANGED`, and one whose gag was edited `CONTENT_CHANGED`, while the
  rest go ahead. Approving examples never publishes a fact.
- **Ready to publish** (`GET /admin/reviews/ready-to-publish`): facts at
  `test_renders` whose draft passes the go-live rule. **"Publish selected"**
  (`POST /admin/reviews/publish-batch`, at most 25) runs the unchanged
  production approval once per fact, each with a revision of what the admin
  saw (wording, hashtags, each gag's content and picks); a fact changed since
  is refused `CHANGED_SINCE_SELECTED`. Each publication is its own
  transaction, so a partial batch is a normal outcome and nothing rolls back
  across facts.

Both views report each submitted item (approved or published, refused with its reason,
failed) and one aggregate line, from a snapshot of what was submitted, so an item that left the list keeps its result. Only the refreshed list is selectable: a refused item that is still eligible can be selected again.

## Keyboard review

The queue and every step of the review window take keys (launch Phase 13,
increment 3; `artifacts/overhype-me/src/components/admin/moderation/keyboard.tsx`):
`j` / `k` next and previous fact, `a` accept at triage, `1`–`4` reject as
duplicate, spam, offensive or lame, `s` save a gag, `d` save and draw it, `e`
approve a render, `p` publish (Approve for Production), `?` the shortcut
sheet.

- **A key presses a button already on screen**: a button carries
  `data-shortcut`, and the key clicks the enabled one inside the gag or
  render (`data-shortcut-scope`) David last clicked or focused. A gag's keys
  (`s`, `d`, `e`, listed in `data-shortcut-owns`) act only there: a key
  whose button there is disabled, absent (a render already approved), one of
  several, or gone (the Approve just clicked) presses nothing — never another
  picture's or another gag's. So a key can never do what its button could
  not.
- **Keys never act while typing** in a field, nor with a modifier held, nor
  on a held key's repeats: only a deliberate press counts.
- **A reject key confirms on a second press of the same key**; the first
  shows what will happen, and Esc or any other key cancels it. Past triage
  that second press is the confirmation the Reject button asks for.
- **Esc with no reject waiting closes the review window**, as a click outside
  it does (Issue #1596); focus starts on the window itself, so no key acts
  until David clicks or focuses inside it, and returns to the queue when it
  closes.
- The key is shown beside its button, only inside the queue and its review
  window (`data-keyboard-review`), since the same gag buttons appear on the
  Facts editor where no key works.

## Admin UX expectations

Moderation is async-heavy, so it obeys the two-altitude status rule
([`async-ui-status.md`](./async-ui-status.md)): per item and in aggregate, it
shows empty, loading, running, failed, partial, retryable and complete
states. The menu's Moderation count is the pending fact reviews plus the held comments. No UI timeout
on long prep or render work: poll until terminal.

## Files to inspect before moderation work

- `lib/api-zod/src/moderationWorkflow.ts` — the stages, guards, reasons and
  stage display.
- `artifacts/api-server/src/routes/reviews.ts` — submission and transitions,
  production approval, batch publishing.
- `artifacts/api-server/src/routes/gags.ts` and `artifacts/api-server/src/lib/gags/` — gags,
  renders, approvals, the go-live rule, batch render approval.
- `artifacts/overhype-me/src/pages/admin/moderation.tsx` — the review modal
  and the queue.
- `artifacts/overhype-me/src/components/admin/gags/` — the workbench
  (`GagsPanel.tsx`), drawn versions (`GagVersions.tsx`), Approved Renders
  (`ApprovedRenders.tsx`).
- `artifacts/overhype-me/src/components/admin/moderation/BatchViews.tsx` —
  the queue's batch views.
- `artifacts/api-server/src/lib/triageSuggestion.ts` and
  `artifacts/overhype-me/src/components/admin/TriageSuggestionCard.tsx` — the
  AI's triage suggestion.
- `artifacts/overhype-me/src/components/admin/moderation/keyboard.tsx` —
  keyboard review.
- Comment moderation: the comment panel in `pages/admin/moderation.tsx`.
