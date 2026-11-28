# Moderation Workflow

> **Out of date below this banner, until the batched documentation pass.**
> Increments 1.2a–1.2c-ii of Issue #1018 rebuilt the lifecycle: refresh and
> resubmission reviews are gone, Reject is on every step and Withdraw is gone,
> and the stages are now `triage → reading → gags → test_renders`, ending
> `approved` or `rejected` (migration 0155). The reading (research, then a
> draft humor note the moderator approves) is `artifacts/api-server/src/lib/readingJobs.ts`; the
> taxonomy runs beside moderation and gates nothing; every transition takes
> its rows in one order (`artifacts/api-server/src/lib/reviewLocks.ts`). Trust the code and
> `docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md` over the sections below.
> Since Issue #1304 (increment A), Reject purges a never-approved staging fact
> with its renders and their files (`artifacts/api-server/src/lib/rejectedSubmissionPurge.ts`; decisions
> 2026-11-25); the review row and its reason stay.

> Staged, cost-gated review of user-submitted facts. Source of truth for the
> stages: `lib/api-zod/src/moderationWorkflow.ts`. Route logic:
> `artifacts/api-server/src/routes/reviews.ts`. Admin UI:
> `artifacts/overhype-me/src/pages/admin/moderation.tsx`.
>
> **Reconciliation note:** some older/spec notes call the AI-prep stages
> `enrichment_pending` / `enrichment_failed`. The **current repo enum uses
> `prep_pending` / `prep_failed`** (prep = enrichment + visual-idea drafting). Use
> the repo names below.

## Why staged moderation exists

Enrichment and test renders **cost money** (model calls, image
generation). Staged moderation puts a **cheap human triage gate first**, so no
paid work runs on spam/duplicate/low-quality submissions. Paid prep only starts
after a human provisionally accepts a submission.

## Workflow stages

Submissions land in **`pending_reviews`** (never directly in `facts`) with a
coarse `review_status` (`pending | approved | rejected`) and a fine-grained
`review_workflow_stage`:

```
triage_pending ──reject──> triage_rejected
      │ provisionally accept
      ▼
prep_pending ──prep abandon──> prep_failed ──retry──> prep_pending
      │ prep ok (enqueues Visual-Idea candidates; NO renders yet)
      ▼
concept_review                                        ← Step 2: Gags gate
      │  approve the gags              ↑ back to gags
      │  (a saved gag + ideas OK → one male render per new or changed gag)
      ▼
production_review                                     ← Step 3: Test Renders gate
      │ production approve
      ▼
production_approved   (fact is now live)

prep_pending · prep_failed · concept_review · production_review
      ──Withdraw: wording needs replacing──> production_rejected (first-time only)
```

**Rejection only happens at `triage_pending`.** Once a first-time submission
clears triage, there is no reject path — a failed prep, an unfinished Visual
Concept, or a render that isn't ready just leaves the candidate parked
(`prep_failed` / pending `concept_review` / pending `production_review`) until
an admin resolves the underlying issue (retry prep, fix the concept, fix the
render). It is the admin's job to get it unstuck, not to reject it. Two
exceptions: a **refresh cycle** (re-reviewing an already-live fact), and
**Withdraw: wording needs replacing** — see *Rejection paths* below.

Stages group in the UI as **Needs first pass → Prep → Gags →
Test Renders → Resolved**. The wizard shows three steps: **Triage → Gags →
Test Renders** (the Gags step was called Visual Concept until plan
`docs/plans/PLAN_THREE_GAGS.md`). Rejection reasons (`review_reason`): `duplicate | spam
| offensive | lame`.

**Three gates, not two.** Enrichment success now lands at `concept_review`
(Step 2), NOT `production_review`, and enqueues **no renders**. The moderator
must evaluate/approve the **Visual Concept** — the core description of how the
gag works visually — on every fact before the full render spend. "Approve the visual
gag" advances `concept_review → production_review` via an atomic compare-and-set
and enqueues the male iteration render of each new or changed gag, keeping
any render already drawn for the same content. A save on the Gags step draws
nothing (2026-11-21: that step shows no renders); Test Renders shows each gag
as its three render windows and nothing else, and its optional female and pet
renders are drawn there on the moderator's ask
([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates);
only the male example is required since 2026-11-28, [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).

## The ingestion funnel — one entrance

Every way a fact enters the system funnels through one primitive,
`createTriageReview` (`artifacts/api-server/src/lib/moderationStaging.ts`): a
user's submission and an admin/API-key bulk import both insert a
`pending_reviews` row starting at `triage_pending` — neither can create a fact
directly. `facts.is_active` defaults to `false`, so a fact is never born active
or already enriched.

**Triage shows a duplicate verdict, never a percentage** (plan
`docs/plans/PLAN_DUPLICATE_VERDICT.md`, David 2026-11-17). The server checks a
review's saved wording itself (`artifacts/api-server/src/lib/duplicateVerdict.ts`)
and stores the result on the review: `duplicate_outcome` (`duplicate` |
`distinct` | `unavailable`; null is "not checked"), the matched or nearest fact
(`matching_fact_id`), or the other pending review an exact match found
(`matching_review_id`). It runs after a submission commits (the submitter never
waits, and browser-sent match fields are discarded), inside a triage wording
edit (the verdict is replaced with the wording, under the review lock), and
when triage opens a review with no usable verdict (`POST
/admin/reviews/:id/duplicate-check`; David's Q1: a review from before this, or
a bulk import, is checked on first open). A result is written only while the
wording it checked is still the wording and the review is still at triage. A
stored duplicate whose target no longer supports it (the pending review was
edited or resolved, the fact deleted or deactivated) reads "not checked yet"
and is checked again. "Couldn't check" shows the closest fact straight away;
"Not a duplicate" keeps it behind a click.

**A near-duplicate has two outcomes at Triage:** the moderator either rejects
the submission as a `duplicate` or accepts it as a fact of its own. Nothing
links one fact to another ([`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md#every-fact-stands-alone)).

## The activation chokepoint — one exit

A fact can only become `is_active = true` through `activateFact`
(`artifacts/api-server/src/lib/factActivation.ts`), called from exactly one place
(`approveForProduction`). Inside the activating transaction it re-reads and
re-validates, atomically with the flip:

- the fact has an approved gag (`fact_gags`, migration 0139: a gag is
  approved with its approved male example, `fact_gag_examples`, migrations
  0143 and 0177, female and pet being optional since 2026-11-28
  ([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)); a gag approved before example sets is
  grandfathered), and
- its wording is still the wording the production gate validated (a
  compare-and-set on `facts.text`).

A deferred constraint trigger, `facts_live_requires_approved_gag` (with its
twin on `fact_gags`, so removing or un-approving the last approved gag of a live
fact fails too), backstops this at the schema level — no writer, present or
future, can leave a live fact without an approved gag even by accident. It
replaced the `facts_active_requires_concept` CHECK when gags moved out of the
enrichment.

## Deactivation is reversible, through moderation — never a direct toggle

The admin Facts editor's Active toggle can turn a fact **off** freely, but
**never directly back on** — a `false → true` PATCH is rejected
(`ACTIVATION_REQUIRES_MODERATION`). To bring a deactivated fact back:
`POST /admin/facts/:id/resubmit-for-moderation` re-enters it at `prep_pending`,
exactly like a first-time staging fact — same enrichment → Visual Concept →
Test Renders → production-approval pipeline, reusing the fact's existing id and
history (never a duplicate row). It rejects (409) if the fact is already active
(use Send Back to Review instead), if a review is already in progress for it, or
if its wording was withdrawn for replacement (`WORDING_WITHDRAWN`).

## Staging facts

Provisional acceptance creates an **inactive staging fact** (`facts` row with
`isActive = false`), linked from the review (`stagingFactId`). All paid prep runs
**against the staging fact**, so the live catalogue is never touched by
in-progress work. `isActive = false` = staging; `isActive = true` = live/published
(there is no status enum on `facts` — published means an active row exists).

## Triage

The cheap first pass. A moderator either rejects outright (`triage_rejected`,
picking a reason) or **provisionally accepts**, which creates/reuses the staging
fact and enqueues prep. **No paid enrichment/render work runs before this
point.**

### The wording locks at triage

A fact's wording is edited **only at triage** and never changes once the
submission is accepted (plan `docs/plans/PLAN_THREE_GAGS.md`, increment 3;
David, 2026-11-14: *"If it's a new fact and it's in moderation, an admin should
be able to edit it before any enrichment happens. Once it's locked, that's it.
Locking should be the very first thing that happens as part of step 1."*).

- **The triage edit** — `POST /admin/reviews/:id/wording`
  (`lib/reviewWording.ts`, `editTriageWording`): allowed only while the review
  is `triage_pending` with no staging fact. The wording is validated like a
  submission (10–2,000 characters, token grammar), the duplicate match is
  recomputed for it, and the review keeps the wording as submitted
  (`submitted_text_original`, set at the first edit) and who edited it, when
  (`wording_edited_by`, `wording_edited_at`). The moderation screen shows the
  wording in an editable box at triage and holds acceptance while an edit is
  unsaved.
- **Acceptance locks it first.** Provisional approval takes the review row's
  lock (`lockReview`) and creates the staging fact from the wording it reads
  under that lock; the triage edit takes the same lock and re-checks the
  stage, so an edit either lands before acceptance or is refused
  (`WORDING_LOCKED`), never overwritten by wording read earlier.
- **The database holds it.** Trigger `facts_text_is_locked` (migration 0141)
  refuses any `UPDATE` that changes `facts.text`. A token or normalisation
  repair that would rewrite stored text needs its own migration that lifts the
  rule, on David's say. Its one use so far is migration 0165, the fact wording
  house style's one-time pass (David, 2026-11-23, Q2: 1), which disables the
  trigger for its own update and re-enables it in the same transaction. No
  admin route writes an approved fact's wording: `PATCH /admin/facts/:id`
  went in fact lifecycle 3.2c, with the confirmation-gated approved-text edit
  and the staging-fact text edit that re-ran prep before it. The text-edit
  history (`fact_text_edit_history`) was dropped by migration 0167 (3.2e);
  its rows, an audit of those past edits, are kept nowhere else, and the
  `pre-cut/fact-admin-legacy` tag holds the code that wrote them.
- **Replacing a wording.** A live fact: deactivate it (soft delete; its memes
  are kept) and submit the
  corrected wording as a new fact, with no transferred votes, comments or
  shares. A submission past triage: **Withdraw** (below), then submit the
  corrected wording, which enters triage as a new fact.

## Enrichment (the "prep" stage)

`prep_pending` runs the async prep jobs against the staging fact: **enrichment**
(AI classification/taxonomy — see
[`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md)) and the
visual-idea drafting; no render runs in prep. On terminal failure the review moves to
`prep_failed` — retryable only; a first-time submission is never rejected here,
it stays pending until the retry succeeds.

## Gags review ("Step 2", `concept_review`)

The mandatory human gate on the fact's **gags** — each one a
[Visual Concept](./glossary.md#visual-concept), the authoritative scene
description of one way the joke works (see [`visual-pipeline.md`](./visual-pipeline.md))
— before the full render spend: here each saved gag version draws only one
male render to judge it by ([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates)). A fact has one to three gags (plan
`docs/plans/PLAN_THREE_GAGS.md`); the second and third are optional. In
`concept_review` the moderator, in the **Gags panel**:

- writes or edits a gag, or uses an AI-drafted Visual Idea on one —
  **instead of the default gag**, **as an additional gag**, or **in place of
  gag N** — each saved as that gag's pending change,
- tunes the enrichment via the embedded **Enrichment Editor** (Advanced Options),
- inspects the **Runtime Compiled Prompt** preview,
- then **approves the gags** (advances to Step 3, drawing one male render per
  new or changed gag)
  or sends it back to prep. (A first-time submission is never rejected here —
  see **Rejection paths** below.)

A gag is saved through the gag routes (`/api/admin/facts/:id/gags`), and a
blank scene can't be saved (`fact_gags_pending_scene_nonempty`). The enrichment
no longer carries a gag: a save that sends one is refused (`GAG_IN_ENRICHMENT`),
and the candidate PATCH that saved a refresh's gag is retired (`410`).

**Visual Ideas are a blocking prep artifact here**, not best-effort: the gag
gate requires a saved gag with a non-empty scene **and** terminal-OK generated
ideas (`facts.visual_concept_status === "ok"`).
A stale-but-saved concept is allowed (the *saved* concept, not the AI candidate
cards, is the approved artifact). Re-prep/regenerate is blocked while ideas are
`pending` so a new cycle can't coalesce onto a stale in-flight concept job.

## Test Renders review ("Step 3", `production_review`)

The render review, per gag (plan `docs/plans/PLAN_GAG_EXAMPLES.md`;
[decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates)). Approving
the Gags step draws **one male render** of each new or changed gag, and nothing
for an unchanged gag; every save of a gag does the same. A render is matched to
its input, so the same content reuses its render and a change draws a new one.
All taxonomy/enrichment knobs stay exposed. The moderator:

- sets the **Final hashtags** (their own section) and reads the **Runtime
  Compiled Prompt**;
- iterates on each gag against its male render, editing and saving until the
  gag works; then, optionally, **Render female and pet (optional)** draws its
  other two renders, and any single render can be drawn again;
- approves each gag's **male** render as its **example**, and its female and
  pet ones too if it wants them (**Approve this render** on each tile). A pick
  lands in the draft; publishing (or, inside a refresh, promotion) makes it
  what members are offered;
- then **production-approves**: every gag that will be offered must have its
  approved male example, or be grandfathered, and the refusal
  (`CONCEPT_MISSING`) names each gag missing it ("Visual gag 1 needs male
  render approved."; [decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)); or
  **sends the fact back to Gags** (Step 3 → Step 2). Renders already drawn are
  kept, and re-approval draws only what a change needs. (A first-time
  submission is never rejected here — a render that isn't working is the
  admin's job to fix, per **Rejection paths** below.)

The review-wide render grid, its scenario checkboxes, the render waiver, the
Generic (text-to-image) and object/vehicle renders, and the "How the AI read
this fact" panel are gone (2026-11-15); a subject is a person or a pet, so no
vehicle or object render exists anywhere ([the rule](./decisions.md#2026-11-15--a-pictures-subject-is-a-person-or-a-pet-vehicles-objects-and-mascots-are-not-subjects); migration 0145).

## Test renders, the hero gate, and Pexels

**Shipped (2026-11-15, plan `docs/plans/PLAN_GAG_EXAMPLES.md`;
[decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates)):** a gag's
approved example is a **hard gate on going live**, per gag. Since 2026-11-28
every gag offered to users carries an approved **male** example, from that
gag's own unstyled renders; female and pet examples are optional and members
are shown the male one ([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)). The database refuses approved
content without it at commit (migration 0177). There is no waiver and no
"no-hero fallback". The one exception is a gag approved before example sets
(carried over by 0139): it stays offered, **grandfathered**, until it first
has its male example; giving each one is a launch-readiness item
([launch definition](./launch-definition.md)). Styled examples per look
are later. `pending_reviews.visual_render_approval_waiver` is kept as history
of past waivers and is no longer written.

Pexels stock images were a second review aid and the source of user-facing
stock backgrounds; Pexels was deleted entirely in launch Phase 4, removal 6
(David, 2026-10-05; ledger [`docs/retired/README.md`](../retired/README.md),
lessons [`docs/retired/pexels.md`](../retired/pexels.md)).

## Final production approval

Production approval:

1. flips the staging fact **active** (`isActive = true`, now live),
2. stores the approved-fact linkage (`approvedFactId`) on the review,
3. embeds the fact (pgvector) for duplicate detection,
4. notifies the submitter (activity feed + email),
5. sets stage `production_approved`, status `approved`.

**Refresh cycle:** re-reviewing an already-live fact uses a *candidate*
enrichment version (`candidateVersionId`). The live fact stays published no
matter what happens to the review — approval promotes the candidate onto it;
declining just discards the candidate (retained as rejected history, never
hard-deleted) and the fact keeps its current taxonomy/enrichment until a
future refresh is promoted. See
[`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md#versioning-model).

**Gags in a refresh** (plan `docs/plans/PLAN_THREE_GAGS.md`): gags are written
as the last step of a refresh, inside its review — while a refresh is open, a
fact's gags can't be changed from the Facts editor. The live fact's approved
gags stay offered to users throughout. A change saved in the review, the
renders picked as its examples, or a removal is owned by the review and lands
when the refresh is promoted (a change only with its male pick); declining
the refresh discards the picks and the removal. A refresh can be
promoted only if the fact keeps at least one approved gag afterwards.

## Rejection paths

**A fact can only ever be rejected at `triage_pending`.** Rejection means "not
worthy of being in the database" — it is a first-time-submission-only concept.

- `triage_rejected` — rejected at first pass (no paid work spent). **This is
  the only rejection path for what a fact is.** Once triage passes, `canReject`
  (`lib/api-zod/src/moderationWorkflow.ts`) refuses every other stage for a
  first-time submission — the route 409s and the UI hides the Reject button —
  so a stuck candidate (`prep_failed`, an unfinished gag, a render
  that isn't ready) stays pending until an admin resolves it.
- `production_rejected` — reachable **only** via a **refresh cycle's** decline
  ("don't promote this update"), which is a *distinct concept from rejection*:
  a refresh candidate is a proposed update to a fact that already cleared
  triage, so it is never judged for database-worthiness again. Declining one
  never sets a `rejectionReason` (duplicate/spam/offensive/lame — those judge
  the fact, not the update) and never touches the live fact; it just doesn't
  get promoted. A refresh always starts past triage by design.
- **Withdraw: wording needs replacing** — `POST /admin/reviews/:id/withdraw`
  (`lib/reviewWording.ts`, `withdrawForWording`), the one way a first-time
  submission ends after triage. Available from acceptance until production
  approval (`prep_pending`, `prep_failed`, `concept_review`,
  `production_review`), never on a refresh, which is declined instead. It sets
  the review `rejected` / `production_rejected` with `withdrawn_at` /
  `withdrawn_by` (the note goes to `production_rejection_note`), so the
  submission leaves the queue and the submitter's pending count; it stamps the
  staging fact's `wording_withdrawn_at`, and CHECK
  `facts_withdrawn_stays_inactive` keeps that fact inactive for good. Resubmit
  for moderation refuses it (`WORDING_WITHDRAWN`), and a prep result or stale
  action arriving afterwards finds a resolved review. The submitter's activity
  feed says the wording needs replacing and invites a new submission. The
  moderation screen offers it behind a confirmation on the triage step's
  wording card. The rule that a moderator fixes rather than rejects stays for
  every other reason.

## Retry and failure states

`prep_failed` is retryable only (re-enqueues prep) — never rejectable for a
first-time submission. Underlying prep jobs have their own
`attempts`/`maxAttempts` in `async_jobs`; the backend's retry logic is what
ultimately fails a crash-looping job — the UI just reflects `done`/`failed`.

## Admin UX expectations

Moderation is async-heavy, so it must obey the two-altitude status rule (see
[`known-failure-patterns.md`](./known-failure-patterns.md#async-enqueue-treated-as-completion)):
clearly show **empty, loading, running, failed, partial, retryable, skipped,
complete, and no-op** states. The moderation sidebar item carries a red pending
badge (pending fact reviews + pending comments). Never impose a UI timeout on
legitimately long prep/render work — poll until terminal.

## Files to inspect before moderation work

- `lib/api-zod/src/moderationWorkflow.ts` — the stage/status/reason enums and
  stage display grouping (source of truth).
- `artifacts/api-server/src/routes/reviews.ts` — submission + transition logic.
- `artifacts/overhype-me/src/pages/admin/moderation.tsx` — the review UI.
- `artifacts/overhype-me/src/components/admin/EnrichmentEditor.tsx` — Step-2 editor.
- Staging/approval linkage columns in `lib/db/src/schema/reviews.ts` and `facts.ts`.
- Comment moderation: the comment panel in `pages/admin/moderation.tsx` + comment `status`/`flagged` (`/admin/comments` redirects there).
