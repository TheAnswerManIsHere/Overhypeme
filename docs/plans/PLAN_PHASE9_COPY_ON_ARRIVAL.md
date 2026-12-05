# Phase 9 follow-on — a copy of an intimate image is caught when it arrives

Workstream: Issue #1635 (Phase 9 follow-on; parent #1488, closed). Tier: sensitive. An amendment to the approved `docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md`, which it extends and does not change.

## Summary for David

1. **Problem.** An intimate image's identical copies are looked for once, when the report arrives. A copy uploaded after that is never checked: one uploaded before you decide stays up after you uphold, and one uploaded after you uphold stays up for good.

2. **What you get.**
   - **Report still waiting on you:** an identical upload joins the report's list of copies and is hidden when you uphold, inside the same 48 hours.
   - **Report already upheld:** an identical upload is hidden the moment it is stored (Q21: 1), added to that report, and your phone is told. Nothing reopens and no new clock starts.
   - **Memes count too:** a meme someone makes from a copy before it is hidden is found and hidden with it.
   - **Each copy on the report shows** whether it is hidden, and has its own Lift button. Lifting a copy tells nobody, and a copy you lifted is not hidden again by the same match. The notice links straight to the report, even a long-closed one.
   - **Lifting the reported picture itself stops future matching under that report** (Q22: 1). Copies already hidden stay hidden until you lift each one. Lifting only a copy releases just that copy; a new upload or meme of the picture is still hidden.
   - **Deleting the original does not end it:** the report keeps the picture's fingerprints.
   - Reports already upheld before this ships get their fingerprints filled in. Any whose picture can no longer be fingerprinted are listed for you, and later uploads cannot be matched to them.

3. **What it leaves out.** Copies that already slipped through under reports upheld before this ships are not swept. Also left out: altered copies (re-saved, resized, cropped), telling a copy's owner why it was hidden, and matching for any other kind of report.

4. **Questions for David.** Answered by David on 2026-12-05: Q22: 1, Q23: 1.
   - **Q22 — You lift the hiding on a picture whose intimate-image report stays upheld. Does a new copy of it get hidden?** (1) It depends on which picture you lifted. Lifting the reported picture itself stops future matching under that report, so nothing new is hidden under it. Lifting only a copy releases that copy alone, and a new upload of the picture, or a new meme made from it, is still hidden. (2) A new copy is always hidden while the report stays upheld, even after you lift the reported picture. (3) A copy you lifted can be reused freely, and memes made from it stay up. Under 1 and 2 alike, copies already hidden stay hidden until you lift each one. *Recommendation: 1 — lifting the reported picture is how you reverse a decision, so new copies should follow it. Lifting a copy says only that this one is fine.* **Astra recommends 2:** lifting should only ever release the item lifted, and Q21's rule for fresh uploads should hold while the report is upheld. Options 1 and 2 differ only after you lift the reported picture itself.
   - **Q23 — Accept that the publish shipping this can miss copies for a few minutes?** (1) Accept it: while the old version is still finishing requests, copies it handles may slip through and stay up. (2) Do a controlled cutover instead: stop the old version before the new one takes any upload, which means a short outage. *Recommendation: 1 — we have not launched, so real intimate-image reports in that window are very unlikely. Astra agrees.*

5. **How you'll check it.** I run this walk on the Repl: report a test picture as intimate, upload a copy from a second account, make a meme from it, and uphold. Both are hidden. A third upload is hidden at once. Then I lift one copy from the report. Your part: confirm that your phone got the alert, and say whether the copy rows read clearly on the Reports page on your phone.

6. **Costs and risks that are yours.** During the one publish that ships this, the old version still handles some requests for a few minutes (Q23). A copy uploaded through the old version, or a report upheld on it, can miss a copy. That copy can stay visible after the publish, because filling in fingerprints later does not hide anything retrospectively. Once old requests finish, every new upload follows the new rules. Anyone who uploads an identical copy of an upheld picture sees it hidden, which tells them a report exists on that picture. They already hold the picture, so this reveals little. Altered copies get through until near-duplicate matching is built.

## Problem

Verified on `main` at `b403390`. `findKnownCopies` (`lib/reports/targets.ts`) runs once, at intake (`lib/reports/intake.ts`). It stores its result on `content_reports.known_copies`. `upholdReport` (`lib/reports/actions.ts`) restricts that stored list and closes the report. The shared upload pipeline (`processAndStoreUserUpload`, `lib/userImageUpload.ts`) records the stored bytes' sha256 in image provenance. It records the scan hash in `upload_image_metadata`, but nothing compares either with a report.

The finder follows embedding links only from the reported item. A meme built on a copy is therefore never found (Astra, scope S2). The Reports API attaches restrictions only to the reported item, and the page lists copies as text with no state and no lift (S3). `liftOneRestriction` tells the *report's* owner "restored" when a lifted known-copy restriction leaves the copy visible. That person is the wrong one, and the mail is wrong for a copy.

## Direction

The approved Phase 9 plan, Product Intent 13: "removal covers known identical copies hosted here, found through existing upload hashes and media lineage". This increment makes that true for copies that arrive after the report, not only those present at receipt.

## Product Intent

1. **Open report.** An upload identical to the picture of an open intimate-image report joins that report's copies. It is restricted when David upholds, under the existing 48-hour clock and re-alerts.
2. **Upheld report (Q21: 1).** An upload identical to the picture of an upheld intimate-image report is restricted at once. It is recorded on that report, and David is told by an operator alert linking to the report. The report does not reopen, and no clock starts.
3. **Uphold restricts what exists at the moment of decision.** Copies that arrived since receipt are included, and so are memes built on the reported picture or on any of its exact copies.
4. **Matching outlives the original.** Each intimate-image report keeps the content hashes it matches on, so deleting or purging the original changes nothing.
5. **David sees and lifts each copy.** The report lists each copy with its restriction state and a lift for each. Lifting a copy sends no mail. A lifted copy is not re-restricted by the same report matching the same item again. A later, different upload is a new match.
6. **An upheld report matches only while its reported item's own restriction is in force** (Q22: 1). Lifting that restriction is the reversal of the decision: matching under the report stops, and no new copy is restricted by it. Lifting a copy changes nothing else. A new upload of the picture, or a new meme whose source is any restored copy, is still a new copy and is restricted. The owner deleting the reported item lifts nothing (restriction rows are keyed, not cascaded), so the report keeps matching.

## Must Not Change

- "Copy" means byte-identical stored bytes (the same sha256), or a meme whose recorded source is the reported picture or one of its exact copies. A picture that shares only a source photo, an AI picture generated from it, and a re-encoded, resized or cropped version are not copies. Nothing perceptual is added.
- Restricting hides and never destroys, and lifting is one press. Child-safety restrictions, claims and dispositions are untouched. A child-safety-governed item is never lifted or re-placed by anything here.
- A matching upload still succeeds for the member; what it stored is restricted, and its owner sees it "Hidden while we review a report" (Q8: 1). No new mail goes to anyone; a copy's owner is told what an owner of a copy found at receipt is told today.
- Only `about_me` reports with the intimate tick drive matching. Dismissed reports and reports whose target never existed match nothing.
- Q13 retention is unchanged. The stored hashes are not handling copies and do not extend anything's life.
- Sibling lanes: nothing in #1634 (member Report button), #1636 (reports upkeep and child-safety copies), #1637 or #1535.

## Settled Decisions

- Q21: 1, Q22: 1 and Q23: 1 (David, 2026-12-05); plan approved by David on 2026-12-05. Scope agreed by David on 2026-12-05. Astra's scope exchange (round 0) supported the work as one increment and asked for S1–S3, which this plan adopts.
- The 48-hour clock and re-alerts cover copies (Phase 9 Q3: 1, Q6: 1). An owner sees a hidden item per Q8: 1.
- **Hash family.** The sha256 of the stored bytes, which `finishAndStore` computes locally for every picture it stores. The scan's sha256 is of the same stored bytes, so it adds no second family. **Oracle:** `git grep -n "runLayer1Moderation(req, res, storedBytes"` and `git grep -n "bytes: storedBytes"` in `lib/userImageUpload.ts` both hit, showing that both hashes see `storedBytes`. Intake's existing reads of `arachnid_sha256_hex` stay as they are.
- **Affected-surface inventory (where a picture enters as a member's upload).** `git grep -n "INSERT INTO upload_image_metadata\|insert(uploadImageMetadataTable" -- artifacts/api-server/src ':!*__tests__*'` returns one hit, `lib/userImageUpload.ts` (`persistUploadMetadata`). Meme photos, avatars, provider pictures and friend photos all pass through it. Pictures the system generates (memes, Overhypes) are new bytes. They are reached through the embedding rule, never by hash.
- **Where a meme takes a source.** `git grep -n "insert(memesTable" -- artifacts/api-server/src ':!*__tests__*'` at `b403390` printed one hit: `lib/createMemeRecord.ts:403`, inside a transaction. That single insert is where meme admission joins the boundary.
- **Sequencing with PR #1656 (Issue #1521 increment 4, agreed with that session on 2026-12-05).** Its migration 0217 re-creates `content_restrictions_cause_chk` to add `same_photo`. This plan adds no cause and reuses `known_copy`, so that CHECK stands. Both plans edit `liftOneRestriction`: #1656 adds a refusal release for `report`-cause lifts, and this plan narrows the "restored" mail; the two compose. Both also edit `upholdReport`: #1656 adds a Someone Else step after the known-copies loop, and this plan moves intimate uphold inside the copy-matching boundary. Whichever merges second keeps both. The two hash stores stay separate: #1656's refused-photo hashes are not intimate-image match hashes. This plan's migration number is taken at merge.
- Serving a restricted photo is already refused wherever it is served (`objectAccess.ts`, `uploadOwnership.ts`, `friendPhoto.ts`, `myContent.ts`, `render.ts`, `createMemeRecord.ts`). Restricting a copy therefore needs no new access rule.

## Source-of-Truth Analysis

- **What an intimate-image report matches on:** its stored match hashes, written at intake from its target's stored files, and nothing else at match time. It is never re-derived from the original's current files, which may be gone.
- **Which copies a report has:** `known_copies` remains the list David sees. Each entry gains when it was found and whether it was found at receipt, before the decision, or after it. Whether a copy is hidden is always read from its restriction rows, never stored on the entry.
- **Whether an item is restricted:** unchanged. It is restriction rows only.

## Proposed Design

**Match hashes.** At intake, an intimate-image report records the sha256 of each of its target's stored files. These come from image provenance for those object paths, plus the scan hash for a photo. The hashes go in a durable store keyed by hash, so an upload finds its reports with one indexed read. A report whose target has no recorded hash is created as today, and is marked as having nothing to match on.

**One serialization boundary for copy matching (Astra S1/S2, round 1).** Copy discovery and copy admission share one transaction-scoped advisory lock, the *copy-matching lock*. Every participant takes it **first**, before any report-row lock, item lock or the preservation boundary, and holds it only for its short database transaction. Scanning, conversion, rendering and object writes stay outside it. The participants are:
- intimate-image intake;
- upload admission;
- the meme insert whose source is a photo or an Overhype;
- uphold, dismissal and lift of an intimate-image report or one of its copies;
- the backfill.

Inside the boundary, each participant re-runs its discovery and commits all of the following together: its own row, the report membership, and any restriction that applies. Because one lock orders every participant, two of them cannot each miss the other, and concurrent additions to one report's copies are serialized, so none is lost. Uphold changes its transaction boundary for intimate-image reports to take this lock before the report row. Other decisions are untouched. The lock is one key because these writes are rare (uploads are rate-limited) and short. A per-hash key was considered: it cannot serialize a meme insert, whose source is an item rather than a hash, without a second lock family, and two lock families are where Astra found the deadlock.

**At intake.** The report records its match hashes and its first copy list inside the boundary. An upload therefore either commits before intake, and intake finds it, or after, and finds the report.

**On upload (Intent 1 and 2).** Inside the boundary, in the transaction that writes the upload's metadata row, the upload finds every intimate-image report matching its stored bytes' hash that is open, or upheld and still matching (Intent 6). It then:
- appends itself to each open report's copies, deduplicated by item;
- for each upheld report, places a `known_copy` restriction tied to that report, appends itself marked as arriving after the decision, records an admin action, and raises an operator alert after commit.

If that transaction fails, the upload fails as a storage failure does today. The stored object then has no upload row, and an object with no upload row is unusable as a photo (`userOwnsUpload` requires the row), so no unchecked copy is admitted.

**At uphold (Intent 3).** Inside the boundary, uphold performs its final discovery and restricts what it finds, as today. The discovery covers:
- the exact copies by hash;
- memes whose recorded source is the reported item or any exact copy that is a photo or Overhype.

**Memes from a reported picture or a copy (S2, Intent 6).** A meme whose source is a photo or an Overhype is inserted inside the boundary. It re-reads whether its source is restricted; a restricted source is refused, as today (Q8: 1). It then checks whether the source is the **reported item, or a listed copy,** of an intimate-image report:
- **open report:** the meme joins that report's copies;
- **upheld report that still matches:** the meme is inserted, restricted at once as a copy, recorded on the report, and alerted, exactly as an upload is. This applies to a restored copy only; a restored reported item has stopped matching (Intent 6).

Rendering happens before the transaction, so the boundary covers only the insert and the checks.

**Lifting (Intent 5 and 6).**
- **Mail.** `liftOneRestriction` on a `known_copy` restriction sends no mail. The "restored" notice goes only to the reported item's owner, and only when the lifted restriction was on the reported item itself.
- **Re-matching.** A `known_copy` restriction David lifted stays as a lifted row tied to that report and item, and re-matching the same item for the same report does not place another. A different upload is a different item and matches afresh.
- **Reversal.** Lifting the reported item's restriction stops the report matching (Intent 6). The copies it already restricted keep their own rows, each with its own Lift. Whether lifting the original should also release them is not changed here: today's per-row independence holds.
- **Dismissal.** Dismissing an open report lifts its copies' restrictions as today. Copies are never restricted before uphold, so this is a no-op for them.

**Reaching the report.** The operator alert carries the report id. The Reports page opens a single report by id whatever its status, which is a targeted lookup, not a change to the queue. The queue and the closed list keep their order.

## Data Model and Migration Impact

- **New: report match hashes**, one row per (report, sha256). The hash is indexed. A report deleted with `SET NULL` cascades are not possible, because reports are never deleted. The row's life is the report's, outside Q13's handling-copy schedule.
- **New: a hash state on `content_reports`** (`pending` / `recorded` / `unmatchable`, null for reports that are not intimate-image), with a partial index on pending rows.
- **`known_copies` entries** gain optional `foundAt` and `found` (`receipt` | `before_decision` | `after_decision`). This is JSON, needs no column, and old entries read as `receipt`.
- **Backfill.** For every existing intimate-image report whose target existed, take the sha256 of its target's stored files from image provenance, plus the scan hash for a photo. The target's files are found from the paths its preservation claim recorded (`preservation_claims.material`, which outlives the content row), or from the content row where no claim names them. It is idempotent (insert-if-absent).
- **Row-state matrix.** Hashes found → rows written. Nothing found (the original's records gone, or a target with no files) → no rows; the report is counted **unmatchable** and named by id for David. A dismissed report → rows written but never consulted. Re-run → no change.
- **Hash state per report.** Each intimate-image report carries a hash state:
  - *pending* — the column default; also what a report written by the previous release has;
  - *recorded* — hashes are written;
  - *unmatchable* — no recoverable hash, checked and final.

  A database failure while recording leaves the report *pending*, so it is retried. It is never recorded as unmatchable.
- **Cutover with no service interruption (Astra C3, round 2).** The previous release keeps accepting reports, without hashes, for the minutes a publish overlaps (`docs/engineering/deploy-and-rollback.md`, step 6 and *What a visitor sees during a publish*; `migrations-and-backfills.md`, migration policy). Pending reports are therefore not left to a one-time pass. Inside the copy-matching boundary, **every upload admission and every meme admission first records hashes for any pending intimate-image reports** (a partial index makes the normal case a zero-row read), and only then matches. The migration's backfill does the bulk of the work; this catch-up closes the overlap.
  - **Uphold recovers too.** An uphold on the new release records hashes for its own report first if the report is still *pending*, then runs its final discovery. It does not wait for an upload to do it.
  - **Residual (Q23).** While the old release finishes requests, an upload it admits performs no arrival matching, and an uphold on it restricts only its stored list. Copies missed that way are not revisited later. Catch-up records hashes; it does not hide copies retrospectively. The guarantee begins once old requests have drained. Q23 asks David to accept this, with Astra's agreement; the alternative is a controlled cutover with a short outage.
- **Done means** every eligible report is *recorded* or *unmatchable*. The unmatchable list is posted on #1635.
- The backfill restricts nothing: copies uploaded before this ships are not swept (Summary item 3). Q21 governs arrivals, and a sweep would be a decision about the past.
- Migration number taken at merge; `overhype-migration-review` applies.

## Admin/User UX Impact

- **Reports page, each copy:** its kind and link, when it was found (at receipt / before your decision / after it), whether it is hidden, and a Lift action on its active restriction. A child-safety-governed copy shows as such, with no action.
- **Opening a report by id** from the alert works for an open or a closed report.
- **Member:** nothing new. A hidden copy reads as any hidden item does (Q8: 1).

## Security, Permissions, and Validation

- The new report lookup is `requireAdmin`. It returns what the queue row returns, and none of it for a child-safety-held item, which keeps today's refusals.
- The match runs on the server's own hash of the stored bytes. Nothing client-supplied selects a report.
- Every restriction placed on arrival is audited with the report id. The actor is recorded as the system, not David.

## Testing Plan

Integration tests against the test database (`pnpm --filter @workspace/api-server test`). The properties they prove:
- **The three arrival cases.** A copy uploaded while the report is open joins its list unrestricted and is restricted on uphold. A copy uploaded after uphold is restricted at admission, recorded, and alerted. A copy of a dismissed report's picture is untouched.
- **Every overlap.** An upload overlapping intake is on the new report's list in either order. An upload overlapping uphold ends restricted in either order. A meme insert overlapping uphold is either found and restricted by it or refused, and either way never stays visible. Two uploads added to one report at once both appear. A meme built on an open report's copy, or on the reported picture, is restricted at uphold.
- **Q22.** After the reported item is lifted, a new identical upload is untouched. After only a copy is lifted, a new meme from that copy is restricted and recorded.
- **The admin outcome (API integration, plus frontend tests in `Frontend Test`).** The alert's report id opens that report even when it is closed and outside the latest 200. Each copy row shows its true state. Lifting one copy lifts that restriction only, and the row refreshes. A child-safety-governed copy shows no lift. The matching upload returns success, and its owner's library shows the hidden marker.
- **Negative cases.** A different picture, a re-encoded copy of the same picture, and an AI picture from the same source photo are all untouched.
- **The original's deletion.** Matching still works after the original is deleted and its provenance purged.
- **Lifting.** Lifting a copy leaves the original and every other restriction (child safety included) in force and sends no mail. Re-matching that item does not re-restrict it. A fresh upload of the same bytes is restricted.
- **Backfill and cutover.** The backfill is idempotent, and its unmatchable count is reported. A report written in the old format after the backfill is recorded by the next upload before that upload matches. Take an old-format report committed after the backfill, with a copy admitted before any new-release action: if the first new-release action is uphold, uphold records the hashes and finds and restricts that copy. A forced database failure while recording leaves the report *pending*, not *unmatchable*.

UAT (judgement residue only): whether the copy rows read clearly on David's phone. The walk in Summary item 5 is scripted and run by me on the Repl. David confirms only that the phone alert arrived, which only his device can show.

## Implementation Steps

One increment, one PR:
1. Migration: match hashes, with the backfill.
2. The copy-matching boundary. Intake records hashes, and the upload admits under the boundary.
3. Uphold's final discovery, meme admission, matching stopping when the reported item is lifted (Q22), and the lift mail fix.
4. Admin projection and Reports page for copies and lookup by id.
5. Tests, and the UAT section.

## Risks and Mitigations

- **Contention on the single copy-matching lock:** it is held only for short database transactions. Scanning, rendering and storage run outside it. Its participants are uploads (rate-limited), photo or Overhype meme inserts, and rare report decisions. If contention ever shows, the boundary can be split by hash family with one total order. That is a later change, not this one.
- **A failed admission after storage:** the upload fails and no upload row exists, so the object is unusable, as for any storage failure today.
- **An alert flood from a re-upload loop:** the Sentry rule throttles repeats per source. Each copy is still recorded on the report.
- **Altered copies evade matching:** accepted for now (Summary item 6). Near-duplicate matching is *next*.

## Questions for David

All answered by David on 2026-12-05: Q21: 1, Q22: 1, Q23: 1. The text below is kept as asked.

- **Q23 — Release overlap.** (1) Accept it: during the publish shipping this, requests still handled by the old version can miss copies, and those copies may stay visible; the guarantee starts once old requests drain. (2) Controlled cutover: drain and stop the old version before the new one admits uploads, at the cost of a short outage. **Recommendation: 1.** We are pre-launch, so the exposure is a few minutes with almost no traffic, and catch-up already closes the lasting gap in which a report has no hashes. A sweep or extra deploy machinery for these minutes is disproportionate. **Astra's view (round 3): 1.**

- **Q22 — After a restriction is lifted on a picture whose intimate-image report stays upheld, is a new copy of it hidden?** (1) It depends on which picture was lifted. Lifting the reported item reverses the report, and nothing new is matched under it. Lifting only a copy releases that copy alone, and a new upload, or a new meme from any copy, is still hidden. (2) A new copy is always hidden while the report is upheld, whatever was lifted. (3) A lifted item is reusable, and memes made from it stay up. **Recommendation: 1.** Upheld reports have no "reverse" action; lifting the reported item is how David reverses one (`actions.ts`, `liftOneRestriction`). Under option 2, a reversed report would keep hiding fresh uploads of a picture David has cleared. A lifted copy is the same picture David judged intimate, so under option 3 one lift would launder every future meme of it. Under options 1 and 2, restrictions already placed stay, each with its own Lift (Phase 9 Product Intent 12: rows are independent). **Astra's view (rounds 1 and 2):** option 2, which keeps lifting item-specific and keeps Q21's rule for fresh uploads while the report is upheld. Astra calls option 1 coherent but notes that it adds a report-wide consequence to lifting the original.

## Definition of Done

- The Testing Plan's properties pass in CI, alongside `Build`, `Test`, `Frontend Test` and `E2E Smoke`.
- The migration review is passed, and the backfill's unmatchable list is posted on #1635.
- The intended behaviour can be exercised in the product: the Summary item 5 walk works on the Repl.
