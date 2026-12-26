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
| Analysis | the draft humor note and the research it was written from; reachable at every preparing stage | `reading` (opens at `reading`, `gags` and `test_renders`) |
| **Gags** | the gags screen: a list of the fact's gags, and the chosen one's words beside its picture | `gags` and `test_renders` |
| **Approved Renders** | each gag's approved examples with their face cut-outs, the final hashtags, Approve for Production | a view at `test_renders`, not a stage |

The stored stages and their transitions are unchanged by the step merge; the
screen maps both `gags` and `test_renders` to the one Gags step
(`stageToWizardStep`, `artifacts/overhype-me/src/components/admin/moderationQueueState.ts`).

**Reject, with a required reason, is on every step until a fact goes live**
(`canReject`: status `pending` and a non-terminal stage; decisions.md
2026-11-17). "Reject…" on the bar opens its reason, its own note and what it
will do; nothing is sent before the yes. That note is never sent on an approval,
which has a note of its own. Rejecting a submission that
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

### No AI suggestion at triage

Triage is the moderator's own call. Launch Phase 13, increment 3 added an AI
suggestion on each submission at triage; David removed it entirely on
2026-12-05 (Issue #1607; plan `docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md`):
a person decides faster than it advised, and each one was a paid call.
Migrations 0212 and 0213 dropped its stored fields and its queue's jobs.
Past spend on it still reads under the ledger kind "Triage suggestions".

Before provisional approval nothing paid runs except the duplicate check;
everything else paid waits for that approval (*Why staged moderation
exists*).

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

The step is labelled **Analysis** on screen (Issue #1788); the stored stage
and the code keep the name `reading`.

**The stored stage and the step on screen are two things** (Issue #1764,
PR #1783). Analysis opens at any preparing stage (`reading`, `gags`,
`test_renders`); one predicate, `isPreparingStage`
(`lib/api-zod/src/moderationWorkflow.ts`), backs both the step header and
`canRetryReading`, so the reading can be run again for the whole review. A
re-run past the first pass changes nothing by itself (David, Q1: 1): only
"Use this note" adopts the new reading, recording `humorNoteReadingId` so
the fact sheet shows that reading's research. Adopting names the reading
(`readingId` on the humor-note PUT); the server answers 409
`READING_REPLACED` when a newer run exists and `READING_NOT_READY` while it
runs, so a stale screen cannot adopt the wrong one. The detail carries
`lastOk`, so the last good draft and research stay visible while a re-run is
pending or after one fails. Moving the review's stage back to `reading` on a
re-run was rejected: it would discard approved gags and renders.
`moderationWorkflow.guards.test.ts` pins each guard's allowed stages, so
widening one changes that test in the same PR.

## The review is a page of its own

A review and an approved fact open as one page that fills the screen
(`components/admin/workspace/FullScreen.tsx`; plan
`docs/plans/PLAN_FACT_GAG_WORKSPACE.md`, prototype phase, #2235): the fact's
wording on the top line, the steps or tabs, the work, and one bar of actions.
While it is open the admin console leaves the page
(`components/admin/workspace/wholeScreen.ts`), so nothing behind it can scroll
(David, 2026-12-26), and it comes back where it was.
It is as tall as what a phone's keyboard leaves. The address names what is open
(`/admin/moderation?review=<id>&gag=<key>`, `/admin/facts?focus=<id>&tab=gags&gag=<key>`,
where a key is `p<gag id>` for a picture gag and `v<gag id>` for a video gag),
so a refresh, a link and the Back button agree with the screen.

## Gags — the gags screen

One screen for the `gags` and `test_renders` stages and for the fact sheet's
Gags tab: `components/admin/gags/GagsPanel.tsx`, laid out by
`components/admin/workspace/GagFrame.tsx` (three columns on a computer, two on
a tablet held sideways, the result pinned over the words on a phone). Every
gag's card stays mounted and one is shown, so switching gags, steps or tabs
keeps unsaved words and answers still on their way.

1. **The list**: picture gags (one to three, plan `docs/plans/PLAN_THREE_GAGS.md`),
   each with its first words and state, then video gags where the site has them
   (the dev site only; `routes/adminReels.ts` answers 404 on the published one).
2. **The words**: the gag ideas (`VisualConceptCandidates`), open on an empty
   gag and folded once it has words; the scene with its speech bubbles. Ideas apply only through an explicit action on a card.
3. **The result**: a tile each for male, female and pet, male by default, and
   one picture. Choosing a tile never draws. The line under the picture says
   which it is — being worked on, live, or waiting to go live — and whether the
   words have changed since.
   - **"Save" draws nothing.** **"Save and draw"** saves the edit, then asks
     for a render of the chosen kind; the render draws exactly the saved
     content. With nothing unsaved the button reads "Draw male" or "Draw male
     again".
   - **The first "Save and draw" on a review at `gags`** passes today's gate
     (`POST /admin/reviews/:id/approve-visual-concept`: a saved non-empty
     scene, else `CONCEPT_MISSING`; gag ideas exactly `ok`, else
     `IDEAS_PENDING` or `IDEAS_NOT_GENERATED`; no fill running, else
     `GAGS_FILLING`) and moves the stored stage to `test_renders`, then draws.
     A refusal draws nothing and shows its usual words. There is no separate
     "approve the gags" button. The server's guard stays: a render asked for
     while the review is at `gags` is refused `GAGS_STEP`
     (`assertCanRunGagRenders`, `artifacts/api-server/src/lib/gags/gagStore.ts`).
   - While the ideas are pending, or a fill from them is running, drawing is
     held with its reason.
   - **"Use as the male example"** (or female, or pet) makes the render on
     screen that kind's example in the draft (`approveGagRender`). It publishes
     nothing, and it is offered on any finished render of the words as they are
     now, an earlier one included.
   - **The steps** over each gag: write the gag, test renders, pick the example,
     cover the face, approve. They are read from what is saved; the server
     keeps none. Picking the male example opens the oval, saving the oval opens
     the last step, and that step's one-line description, approved there, is
     what finishes the gag.
   - **Versions:** every render, read through the render history, newest first.
     Any two compare with the changed words marked; **"Use these words"** puts
     a render's scene back in the editor as an unsaved change, which a save
     keeps without drawing. The full record of every render sits below.
4. **Render progress** keeps its words (queued, drawing, saving, retrying,
   failed, refused) and the 2-second poll; an engine refusal is final and
   says so.

**The keys act on the gag and the picture on screen** (`s`, `d`, `e`;
`components/admin/moderation/keyboard.tsx`), whatever was last clicked. A gag
that is not showing, and a video gag, have nothing for them to press.

**Automatic pre-fill never reaches render review** (decisions.md 2026-11-21):
the fill from the first ideas runs only at `gags`, and the stage moves at the
first draw, so once rendering has begun refreshed ideas arrive only as cards.

## Approved Renders

A view of what has been approved, reached from the workbench at
`test_renders` ("Approved Renders" on the bar). Each gag shows its approved
**hero render** (its male example) and any approved female and pet examples —
the draft's picks when the gag has a draft change, else the published ones —
or "No approved render yet — approve one on Gags". It holds the
**Final hashtags** editor and **Approve for Production**. A place per gag is
kept for **styled examples**, which a later increment draws and approves.

**The face cut-out is placed here** (Issue #1733; plan
`PLAN_EXAMPLE_MASK_HARDENING.md`; decisions.md 2026-12-09). Every example
picture the public sees carries a "YOUR FACE HERE" cut-out a moderator
placed on the hero (male) render: an oval, a label box and an arrow, stored
per render attempt in `example_face_masks` (migration 0226; routes
`/admin/example-face-masks/:attemptId`). The label's text is fixed, never
the visitor's name, and its colour is one per placement (white by default,
black, orange or any `#rrggbb`); the arrow stays orange (Issue #1780). The
same tool is the fourth of a picture gag's five steps on the gags screen
(`components/admin/workspace/Steps.tsx`), in a review and on the fact sheet
alike, with the whole picture at the column's full height. The drawing
is shared by the site and the server (`@workspace/api-zod/faceCutout`, used
by the Fact of the Day picture, [`email.md`](./email.md)). On the site, a
cut-out that cannot be drawn falls back to the plain picture and is reported
once per kind per page (`image-failed`, `font-failed`; `MaskedExample.tsx`);
the email serves its placeholder instead. Pixelation, face detection and model-drawn masks
were rejected (decisions.md 2026-12-09).

## Production approval — one exit

`POST /admin/reviews/:id/approve-for-production` (`approveForProduction`,
`artifacts/api-server/src/routes/reviews.ts`), in one transaction under the
review's lock and then the fact's:

1. refuses without at least one hashtag (`HASHTAGS_REQUIRED`);
2. publishes the draft gag set (`publishDraft`,
   `artifacts/api-server/src/lib/gags/publish.ts`), which re-checks the
   go-live rule: every offered gag has its approved male example of its
   current content and a reviewed description (`checkGoLive`; female and pet
   are optional since 2026-11-28), and each offered gag's male example has
   its face cut-out placed (`needsFaceMask`; David, Q12: 1). Placements are
   read `FOR SHARE` inside the transaction, so a Clear racing a publish
   waits. The placement rule also holds at Publish changes and at
   Reactivate on the admin fact page, which refuse with `GO_LIVE` rather than
   this route's code; a live fact whose cut-out is cleared stays live and
   meets the rule when it next goes live. A failure here is refused
   `CONCEPT_MISSING`, naming each gag and what it lacks;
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
`j` / `k` previous and next fact (swapped 2026-12-13 to match the keyboard and the buttons: David), `a` accept at triage, `1`–`4` reject as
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
  (`GagsPanel.tsx`), drawn versions (`VersionStrip.tsx`), Approved Renders
  (`ApprovedRenders.tsx`).
- `artifacts/overhype-me/src/components/admin/moderation/BatchViews.tsx` —
  the queue's batch views.
- `artifacts/overhype-me/src/components/admin/moderation/keyboard.tsx` —
  keyboard review.
- Comment moderation: the comment panel in `pages/admin/moderation.tsx`.
