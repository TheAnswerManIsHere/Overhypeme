# Plan — remove the AI's triage suggestion (amends Launch Phase 13, increment 3)

Amends `docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md`, Increment 3 (approved by David 2026-12-03), by removing the AI's triage suggestion. Workstream: Issue #1607.

## Summary for David

1. **Problem.** The AI's suggestion on each fact at Triage isn't worth what it costs. You judged it useless at UAT: a person decides faster, and each suggestion is a paid AI call.
2. **What you get.**
   - **On the Triage step:** facts show no AI suggestion, and no suggestion is requested when a fact arrives or its wording is edited. The duplicate check, accept, reject and their keys work as today.
   - **Queue header:** the "AI suggestion matched your call" count is gone.
   - **Dashboard:** the triage row no longer mentions AI suggestions.
   - **AI Settings page:** the suggestion's row is gone.
   - **Stored data and queued work:** every review's stored suggestion is permanently deleted, along with any suggestion work still waiting to run.
   - **Costs page:** past spend still shows under "Triage suggestions".
3. **What it leaves out.** Any replacement, such as a spam or offensive flag; you chose full removal.
4. **Questions for David.** None.
5. **How you'll check it.** Automated checks prove that the suggestion is gone from every screen, that nothing requests one, that the stored data and queued work are deleted, and that the controls you keep still work. Your UAT is a judgement: on the dev app, whether the simpler Triage step and dashboard are still clear and comfortable to use.
6. **Costs and risks that are yours.** One irreversible step, which you approved (Q1: 1): the stored suggestions are deleted for good. Once deleted, going back to the previous version also means restoring the database structure, not just the code. Before launch, that harms no one.

## Problem

Increment 3 of Launch Phase 13 added an AI triage suggestion: after each submission's duplicate check, and after each wording edit at Triage, a paid model call stores a verdict (accept, duplicate, spam, offensive or lame) and a sentence of reason. The suggestion appears on the Triage step, in an agreement count on the queue header, in the dashboard's triage row, and on the read-only AI Settings page. At T1 of PR #1595's UAT run David found it useless ("A human will know what to do on this step") and asked for it to be removed entirely.

## Direction

`docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md` (the admin console), whose Increment 3 this amends. The keyboard review and the report rows from that increment stay.

## Product Intent

1. No triage suggestion is requested, stored or shown anywhere: not on the Triage step, not on the queue header, not on the dashboard, and not on the AI Settings page.
2. Every review's stored suggestion is deleted, and no suggestion work remains queued.
3. Past spend on suggestions stays visible on the Costs page under its recorded name.

## Must Not Change

- The duplicate check: when it runs, its verdict, its freshness after a wording edit, and how the screen shows it.
- Triage accept and reject, their keys, their checks and their emails; the wording edit at Triage and its validation and locking.
- The dashboard's other rows, including the report rows from the same increment.
- The comment moderation's AI screen, a separate suggestion stored on comments and shown on the same moderation page.
- Past cost-ledger records and the Costs page's label for them.
- Every other async-job queue and its jobs.

## Settled Decisions

- **Remove it entirely** (David, Q2: 1, 2026-12-05). The narrower spam/offensive flag was offered and not taken.
- **Delete the stored suggestions in a database migration** (David, Q1: 1, 2026-12-05).
- **Keep the cost kind and its Costs-page label.** Cost records store their own kind and reference no review or job, so they need no migration and keep reading correctly. The kind stays on the list of known cost kinds; only the retired queue's mapping to it goes.
- **Migration 0206 is not edited.** A new migration retires what it added.
- **One release, not expand-then-contract.** Before Seed, a contract may ship in the same release as the code that stops using it (`docs/engineering/migrations-and-backfills.md`, *When it binds*). That also means a code-only rollback after this migration runs is not enough, because the previous release still declares the dropped columns (*Risks*).
- **Affected-surface inventory.** The oracle is:

  `git grep -n -i -E "triage_suggestion|triageSuggestion|TriageSuggestion|suggestionAgreement|suggestion-agreement|SuggestionAgreement|aiSuggestion(Reason|Model|Status|Note|Input)|ai_suggestion|ai_suggested_at|aiSuggestedAt|pendingReviewsTable\.aiSuggestion|You help a moderator triage" -- . ':!docs/plans' ':!lib/db/migrations/0206_triage_suggestion.sql'`

  It was run against `215a902`. Its hits outside comments' own suggestion fall in 23 files:
  - **The suggestion's own module and its card:** `lib/triageSuggestion.ts`, `TriageSuggestionCard.tsx`.
  - **The two places that request a suggestion:** `duplicateVerdict.ts` and `reviewWording.ts`.
  - **Worker registration:** `index.ts`.
  - **The review route:** `routes/reviews.ts`, for the detail field and the agreement endpoint.
  - **The dashboard:** `adminDashboard.ts`, `dashboardModel.ts` and their test.
  - **The moderation page:** `moderation.tsx`.
  - **The AI Settings page:** `aiSettingsView.ts`, `codeOwnedPrompts.ts`.
  - **The cost ledger:** the queue map in `costLedger/context.ts`, and the Costs page label in `costs.tsx`, which stays.
  - **Test machinery:** the acceptance harness `coverage.ts` and the legacy-fixture allowlist.
  - **The review schema:** `schema/reviews.ts`.
  - **Tests:** `phase13.triageSuggestion.test.ts`, `keyboard.test.tsx`, and the browser tests `moderationKeyboard.spec.ts` and `adminQueueHealth.spec.ts`.
  - **Documentation:** `docs/ai-context/moderation-workflow.md`.

  `lib/db/migrations/0197_comment_trust.sql` also matches; it is comments' own field and stays. The Manual (`docs/manual/3-moderation.md`, `11-admin-console.md`) describes the suggestion in prose the pattern misses, and is in scope. After the change, the same oracle returns only the cost kind, the Costs-page label, migration 0206 and the new migration.
- **Now / next / never.**
  - **Now:** this removal.
  - **Next:** nothing.
  - **Never:** without a new decision of David's, the triage suggestion or another AI recommendation on the Triage decision. The duplicate check's own AI is unchanged.
- **Ceremony:** production-phase product code with a destructive migration. It takes the plan loop, the migration review (`overhype-migration-review`), Codex code review, and a UAT section.

## Proposed Design

- **No path requests a suggestion.** The duplicate-result write and the wording edit keep their locking, validation and freshness rules and stop asking for one. The job handler is no longer registered, so no process started from this release runs a suggestion.
- **Nothing reads one.** The review detail carries no suggestion field. The agreement endpoint is removed, as are the dashboard's suggestion section, the moderation page's suggestion polling and refresh state, the card, the agreement count, and the AI Settings row with its code-owned prompt.
- **What stays.** The comment screen's suggestion fields and display are untouched. The cost kind `triage_suggestion` and its label stay so past records read as before, but no queue maps to it.
- **Test machinery follows the code.** The acceptance harness's expectation of a suggestion call, and the legacy fixture's entries for the dropped columns, are removed so neither refers to anything that no longer exists. Keyboard tests keep every key-handling assertion and lose only the suggestion cases.

## Data Model and Migration Impact

**Two consecutive migrations in the same release, columns first.** The runner applies each migration in its own transaction (`lib/db/src/migrate.ts`, a `BEGIN` per entry), in journal order. The order is what keeps a job from surviving.

An old release's producer writes the review's suggestion columns and queues the job in one transaction. While the columns exist, a producer that commits after the job deletion has taken its snapshot would leave a queued job behind. Once the column drop has committed, no old producer can complete that transaction: its write to the dropped columns fails, so it rolls back and queues nothing. Separate transactions also keep the review table's exclusive lock from being held while job rows are deleted, which the job fence (it locks the job before the review) could otherwise deadlock against.

- **First migration: drop the columns.** It raises a notice with how many reviews held a suggestion. Then it drops the two check constraints 0206 added (`pending_reviews_ai_suggestion_check`, `pending_reviews_ai_suggestion_status_check`), then the seven columns (`ai_suggestion`, `ai_suggestion_reason`, `ai_suggestion_model`, `ai_suggestion_status`, `ai_suggestion_note`, `ai_suggestion_input`, `ai_suggested_at`).
- **Second migration: clear the queue,** following the precedent of `0171_drop_review_render_prepare_jobs.sql`. It deletes every `async_jobs` row on the `triage_suggestion` queue, whatever its status, and raises a notice with the counts by status. A pending job would never run again; a finished or failed one is history of a removed job. Jobs on every other queue are untouched. With the queue empty, Queue Health, which lists the queues found in stored rows, no longer shows it.
- **Both are idempotent, and an interrupted retirement resumes.** Every statement is `IF EXISTS` or guarded, and a re-run deletes and drops nothing. If the second migration has not run, the normal runner applies it on the next boot.

**Row-state matrix:**
- **Review with a stored suggestion:** loses the suggestion fields; every other field is unchanged.
- **Review without one:** unchanged apart from the columns' absence.
- **Suggestion job, any status:** deleted.
- **Other jobs and cost records:** untouched.
- **Human-edited fields:** none of the dropped fields is a human decision. They were advice only, and nothing acted on them.

**Rollback.** This is destructive and approved by David (Q1: 1). The deleted text cannot be recovered. Going back to the previous release requires re-adding the seven nullable columns, which is migration 0206's own statements and is safe because nothing is backfilled. Without that, the previous release's reads of the review table fail.

**Running work at cutover.** An old instance still serving during the rollout could be mid-call. Its write to a dropped column fails and the job fails. No review state changes, because the suggestion never moved a review. The second migration's queue deletion means no such job is retried. Deleting a job's row does not cancel a model call already sent: that call can still finish and record its cost under the kept kind.

**An old release's duplicate write or wording edit during the rollout** fails while the columns are gone, because it writes them in the same transaction. Before Seed this is accepted, as the rollout window harms no one (*Settled Decisions*).

## Admin/User UX Impact

- **The Triage step:** loses the suggestion card. The duplicate check and the buttons sit where they are.
- **The queue header:** loses the agreement count.
- **The dashboard's triage row:** keeps its count, age and "Start reviewing" action, and loses the AI line.
- **The AI Settings page:** loses one read-only row.
- **The Costs page:** unchanged.
- **Members:** see nothing different.

## Testing Plan

- **The migrations**, on a test database seeded with reviews with and without suggestions and with suggestion and other jobs in every status:
  - the columns and constraints are gone;
  - only suggestion jobs are deleted;
  - other reviews' fields, other jobs, comments and cost records are unchanged;
  - a re-run changes nothing.
- **An old producer overlapping retirement.** A transaction that writes the suggestion columns and queues a job, started before the drop and committing after it, either fails or leaves its job for the second migration to delete. No suggestion job survives a completed retirement.
- **No suggestion is requested.** A duplicate result and a wording edit at Triage leave no suggestion job queued.
- **No route serves one.** The review detail carries no suggestion field, and the agreement endpoint is gone.
- **The dashboard** returns no suggestion section, and its triage row renders without the AI line.
- **The browser tests** on the moderation page show no suggestion card and no agreement count, with the duplicate check, accept, reject and their keys still working. The AI Settings page shows no suggestion row.
- **The keyboard and moderation tests** keep every key-handling assertion. The API test file for the suggestion also holds the unrelated *open reports, urgent and otherwise* suite, which is kept or moved, never deleted with the file.
- **The inventory oracle above** returns only the expected survivors.
- **UAT:** David's judgement only, on whether the simpler Triage step and dashboard are still clear and comfortable to use. Every screen fact above is a machine-lane check.

## Implementation Steps

One pull request, from `main`:
1. The two migrations, and the review schema without the seven fields.
2. The server: stop requesting a suggestion, unregister the job, and remove the module, the route field, the endpoint, the dashboard section, the AI Settings row and the queue's cost mapping.
3. The client: remove the card, the agreement count, the polling and refresh state, and the dashboard's AI line.
4. Tests, the acceptance harness and the legacy fixture.
5. Documentation:
   - `moderation-workflow.md`, `admin-console.md` and `launch-definition.md`, which describe AI-assisted triage;
   - the Manual chapters, with Help regenerated from them;
   - a line in the Phase 13 plan's record pointing here.

## Risks and Mitigations

- **Rollback after the migrations needs the columns back.** Mitigation: the rollback is written above and in the first migration's header. Before Seed, a broken rollout harms no one.
- **A shared test or fixture still expects the suggestion.** Mitigation: the inventory oracle, re-run after the change.
- **The comment screen's own suggestion is caught in the removal.** Mitigation: it is named in Must Not Change, and its tests (`comments.phase9.test.ts`) must stay green.

## Definition of Done

- The inventory oracle returns only the expected survivors.
- The migrations' tests pass, including the re-run and the overlapping-producer case.
- CI is green, and Codex's review has returned on the head.
- The dev app shows no suggestion on Triage or the dashboard, and David's UAT has passed.
