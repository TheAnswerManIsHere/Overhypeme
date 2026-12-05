# Plan: destroy what child safety governs once its evidence is destroyed (Phase 9 follow-on, Issue #1636)

## Summary for David

1. **Problem.** When a report about a minor is confirmed, we keep the reported item (hidden) and any copies earlier reports made of it, governed by child safety. Child safety later destroys its own evidence on its retention schedule, but nothing ever destroys the item and the copies, so they outlive the evidence they belong to.
2. **What you get.** Once every child-safety case on an item has destroyed its evidence, and no open report or other unfinished claim still needs the item, the reports upkeep run (every 15 minutes) destroys the copies and the original, permanently. A still-existing item is deleted the way the ordinary deletion path removes it (Q1: 1): it leaves its owner's library for good, its record is gone, and nothing can restore or rebuild it. The item stays hidden throughout; nothing is ever shown. Each destruction is recorded in the admin action log. A destruction that keeps failing fails the daily maintenance check and sends the existing operational alert; it is retried every run.
3. **What it leaves out.** Facts and comments handed to child safety (they have no case and no evidence date, so nothing says when to destroy them); the separate copy-expiry recheck bug (#1512 gap 7); any change to child safety's own code.
4. **Questions for David.**
   - **Q2 — The 7-day media backup.** Every deletion of an ordinary stored file first copies it into the private recovery backup, which is never served and deletes it after 7 days (longer only while backups are failing). Child safety's own evidence is exempt; the original item is not. (1) Accept it: the destroyed original sits in the private backup for up to about 7 more days, then expires on its own. (2) Also erase it from the backup at destruction, which adds a second deletion path into a backup that is deliberately write-once. **David: 1 (2026-12-05).** The backup is never served, nothing restores a single item from it, and the original has been in it since upload; erasing would weaken the recovery guarantee for every other file to shorten this one by days.
5. **How you'll check it.** Nothing for you to click: every case is exercised by automated tests on synthetic items with no real imagery. There is no new screen.
6. **Costs and risks that are yours.** Irreversible by design: once destroyed, the item and copies cannot be recovered (apart from Q2's backup window). An item a member still has is removed from their library without notice to them (Q1: 1). In the rare case that the very same picture file also serves another, unreported item, nothing about the governed item is destroyed: it stays hidden and held, and you are alerted every run until it is resolved.

## Problem

`confirmChildSafety` (`lib/reports/actions.ts`) leaves the report's hold claim unreleased and places a `child_safety` restriction that nothing lifts; it marks the item's handling copies `child_safety_quarantine_id` with no expiry. `expireHandlingCopies` skips governed copies by design, and `purgeChildSafetyEvidence` (`lib/moderation/safetyCases.ts`) deletes only the case's own evidence and sets `evidence_deleted_at`. No step ends the disposition, so the original's files (kept from every destroyer by the hold) and the governed copies are kept forever.

## Direction

`docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md` (approved): *Costs and risks*, "child-safety evidence follows its existing retention rules"; *Involves a minor*, "its disposition governs the original and any handling copy". Phase 14 (#1030) owns the case and its retention. This increment makes the disposition end when the evidence's retention ends.

## Product Intent

Reports upkeep destroys an item's handling copies and the held original that child safety governs, once every child-safety case linked to that item has destroyed its evidence and no other open matter (any open report, any unsatisfied claim of another report, copyright included) still claims the item. A still-existing item is deleted through its own takedown lifecycle and leaves its owner's library (Q1: 1).

## Must Not Change

- Phase 14's code. Upkeep reads `evidence_deleted_at`; it never sets it, and writes nothing to the case or its audit log.
- The `child_safety` restriction is never lifted; the item stays hidden, and every refusal (`childSafetyRefusesPath`, report previews, admin tracing) keeps refusing until the material is gone.
- Every other destroying path, the boundary's behaviour for them, and Q13 expiry of ungoverned copies.
- No surface shows governed material at any point.

## Settled Decisions

- **Eligibility is per item and complete** (Astra C1). An item `(target_kind, target_key)` is eligible only when all hold:
  - child safety governs it (an unreleased hold claim or an unlifted `child_safety` restriction);
  - its case set is non-empty. The set is every quarantine linked to the item by any durable link: a `human_report` quarantine whose request metadata names the target (including one whose report update never committed), a handling copy's `child_safety_quarantine_id`, a report's recorded `quarantineId`;
  - every quarantine in the set has a case row, and every case row has `evidence_deleted_at`. A quarantine with no case row, or a case without the mark, keeps the item. Two cases (#1512 gap 1) wait for both;
  - no report on the item is open (`status <> 'closed'`), whatever its category;
  - no claim on the item other than child safety's own hold is unsatisfied and unreleased.

  A closed report, or a future Q13 deadline on a copy, does not keep governed material.
- **Permission to destroy is separate from work still to do** (Astra C4). An item is *selected* only when it is eligible **and** has remaining work: an unreleased hold claim on it, an undestroyed handling copy of it, or a content row that still exists for it. The child-safety restriction is never part of either condition's completion; it stays and keeps meaning refusal. Completion is proved by all three being absent, which the one transaction makes true together; for a rowless original, the released hold is the proof, and it is released only in the transaction that deleted the claimed files. A completed item is never selected again, so it gets no second audit entry or count.
- **The governed copies are every handling copy of the item**, marked or not (a copy published after the hand-off has no marker and is still governed through the restriction).
- **Destruction is one unit of work, rechecked under lock at the moment of destruction** (Astra C2, settled differently from its proposal). Upkeep's selection only nominates items. For each, one transaction takes the boundary lock **exclusive**, then the item's report-target lock, rechecks the full eligibility rule, and only then:
  - destroys the governed copies' files and marks them destroyed;
  - destroys the original's files (the paths the hold claims record, and the item's own stored paths where its row still exists);
  - deletes the item's content row the way the content purger does for its kind, together with the takedown's own side effects (a photo that is someone's profile picture stops being it; reactions on a meme go with it);
  - releases child safety's hold claims;
  - records the run.

  Exclusive, not shared, is the point: legal intake places claims under the exclusive lock, so no claim or open matter can appear between the recheck and the deletion. A report that arrives after the commit finds the material gone and is recorded as unavailable, the existing behaviour. Overlapping upkeep runs serialise on the same locks, and the second finds nothing eligible. The boundary module is not changed for other destroyers. Astra proposed instead carrying the eligibility rule into the boundary itself; this does the destruction under the lock rather than handing it to the hourly purger, so there is no window to protect.
- **Lock order follows the existing paths and adds no deadlock with them.** Where the takedown needs the owner's content or picture lock, it is taken before the boundary, as the content purger and photo takedown already do. The build states the order in the module header and a concurrency test covers it.
- **Every started storage operation finishes before the boundary lock is released** (Astra C2, round 1). Deletes run one at a time, never in parallel, so a fast failure cannot return while another delete is still in flight. On failure the transaction rolls back: the hold, the copy rows and the content row stay, the files already deleted stay deleted, and the next run rechecks eligibility and retries the rest, counting a missing file as deleted.
- **The terminal state leaves nothing to reconstruct or reclaim** (Astra C3, round 1). The content row is deleted in the locked unit, not left for the hourly purger: a retained row would let `resolveTarget` treat the item as existing, let a meme's recipe re-render a new handling copy, and let an owner who cancels a scheduled account deletion get it back. With the row gone, a report that arrives afterwards finds nothing, and intake records it as unavailable. This holds whatever state the row was in: live, deleted and restorable, past its window, or owned by an account being deleted.
- **A shared-file reference is not successful disposal** (Astra C6). Serving refuses a file only while a restricted content row names it (`objectAccess.ts`). Deleting the governed row while another row still names the same file would make the bytes servable. So the per-item transaction detects such a reference before deleting anything, retains the target's hold, copies, row and refusal state, and reports the item as incomplete through the failure count and operational alert. No completion audit entry and no destroyed count is written, and the item is retried every run. Whether reportable items can share files today is unestablished: Overhype intake admits only `member_picture` rows, and current generation stores a fresh file per row. This is a fail-closed guard, not an expected path.
- **The existing per-kind deletion is reused, not re-implemented** (Astra C3). The content purger's per-kind destroy steps and the takedown's profile-picture step are made callable inside a caller's transaction, with unchanged behaviour for their existing callers. An item whose row is already gone is covered by destroying the claimed paths directly; a file queued in `stored_file_deletions` for that reason is resolved by the same delete.
- **The record is on the reports side, and failure is loud** (Astra C5). One `admin_actions` entry per item, written in the committing transaction, with a new action value, a system actor label, the target, the case ids, and counts of copies, files and rows destroyed. So the record never claims a destruction that did not happen. The upkeep result gains `childSafetyDestroyed` and `childSafetyFailed`. A non-zero failure count fails the daily maintenance judgement for reports upkeep and raises the existing reports operational alert on any run. No new Operations display: today nothing carries upkeep results to that page, and the oracle does not ask for one.
- **Text targets are out.** A fact or comment handed to child safety has no case, so the non-empty-case-set rule excludes it by construction.
- **No migration.** The existing columns (`released_at`/`released_by`, `destroyed_at`, `evidence_deleted_at`) carry the state. A new `admin_actions` action value is a code enum (`lib/api-zod/src/adminActions.ts`); if the build finds that column constrained in the database, it takes the migration review and its number at merge time.
- **Affected-surface oracle** (Preflight): `git grep -n "child_safety_quarantine_id\|childSafetyQuarantineId\|cause.*child_safety\|kind = 'hold'"` lists every reader of the governed state. Each one is a reader that keeps refusing; none needs changing, because destruction removes what they guard rather than altering how they decide.
- **Sibling lanes.** The new logic lives in a new module under `lib/reports/`, plus one call in `jobs/reportsUpkeep.ts` and the takedown adaptation, to keep clear of #1635's edits.
- Now: the above. Next: #1512 gap 7 (Q13 expiry recheck), a separate bugfix; text items held by child safety. Never: lifting the restriction; changing Phase 14. Tier: sensitive, full plan, Astra loop, David's approval, standard code-review loop.

## Proposed Design

A new module, `lib/reports/childSafetyDisposal.ts`:

- **Eligibility and remaining work are each one SQL predicate over an item**, used together both to nominate items (bounded batch) and as the recheck inside the per-item transaction. One definition each, so selection and recheck cannot drift (the gap 7 lesson).
- **The per-item transaction** follows *Settled Decisions*. Handling-copy files are deleted with `force` (they live under `restricted/handling/`). Original files are deleted through `destroyStoredFiles`, one path per call, after the hold is released within the same transaction. Its own claim recheck then sees only other claims, which the eligibility recheck has already ruled out, so it acts as a second net and never keeps a file silently. A kept file aborts the transaction as a failure.
- **`runReportsUpkeep`** calls it after `expireHandlingCopies` and adds its counts. The daily maintenance entry's judgement gains the two counts and treats a non-zero failure count as a failure.

**What the member sees:** a hidden item in their library (Q8: "Hidden while we review a report") disappears from it for good. No mail is sent, as with a takedown today.

## Security, Permissions, and Validation

No route, permission or validation boundary changes. The run is system-only. The audit entry carries ids and counts, never paths or content.

## Testing Plan

Integration tests against the test database, with a fake storage remover, on synthetic items (no imagery). Invariants, each with its negative:

- An eligible item loses its governed copies (marked and unmarked), its original's files and its content row, in every row state (live, restorable, past its window, owner's account being deleted, already gone). Its restriction stays, its hold is released, and one audit entry is written; later and overlapping runs write no second entry and count nothing.
- After completion, a new report of any category about the item records the material as unavailable; a recipe meme yields no new handling copy; cancelling the owner's scheduled account deletion brings nothing back.
- A governed item whose file another row still names: nothing is destroyed, its hold, row and copies remain, the actual serving path still refuses the file, the failure count and alert fire, and no completion entry is written.
- Nothing is destroyed for:
  - two cases with one purged;
  - a quarantine with no case row;
  - a case without the mark;
  - an open report of any category, including one whose copy claim is already satisfied;
  - another report's unsatisfied claim;
  - a fact or comment target.
- A claim placed by legal intake concurrently with the run either lands first, and the item is kept, or after, and it finds the material gone. Neither interleaving destroys claimed material.
- A fast storage failure alongside a delayed delete and a concurrent legal intake: the delayed delete finishes before the lock is released, the database obligations (hold, copy rows, content row) remain, and the next run completes the item. A non-zero failure fails the maintenance judgement and raises the alert.
- An item whose row is already gone (owner deletion, account purge) has its claimed files destroyed.
- Ungoverned copies keep their Q13 expiry, unchanged.

Runner: `pnpm --filter @workspace/api-server test` (TESTING.md). No UAT step: there is no screen, and every property is a machine check.

## Implementation Steps

1. Make the purger's per-kind destroy steps and the takedown's profile-picture step callable in a caller's transaction; existing callers unchanged.
2. The disposal module: the eligibility and remaining-work predicates, the per-item transaction, the counts.
3. Wire it into reports upkeep, the maintenance judgement and the alert; add the action value.
4. Tests as above; doc updates to `legal-safety-moderation.md` (retention section) and the module headers.

## Risks and Mitigations

- **Deleting something still needed** (irreversible). Mitigated by the complete eligibility rule rechecked under the exclusive lock, by failing closed on any missing link (no case row, no mark), and by the negative tests.
- **Lock contention:** the exclusive boundary lock stalls other destroyers while one item is processed. Items are rare and each transaction is short; batches are bounded.
- **Backup window** (Q2).

## Questions for David

- **Q2 — The 7-day media backup.** As in the Summary. (1) Accept the up-to-7-day private backup window for the destroyed original. (2) Also erase its backup states. **Decided: 1 (David, 2026-12-05).**

## Definition of Done

- The Testing Plan's invariants pass in CI, and `Build`, `Test`, `Frontend Test`, `E2E Smoke` and `Review gate` are green.
- A disposal failure fails the reports-upkeep maintenance judgement and raises the alert.
- `legal-safety-moderation.md` states the disposition's end.
- Phase 14's files show no diff.
