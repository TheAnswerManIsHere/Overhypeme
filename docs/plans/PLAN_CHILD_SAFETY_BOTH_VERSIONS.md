# A child-safety handoff carries both versions of a maxed picture

Acceptance lock: required

Issue #2029. Baseline `main` at 6c13e20.

## Summary for David

1. **Problem.** When you confirm a child-safety report about a maxed Overhype, the case keeps only the maxed picture. The page picture, which can show a different face, is left out.
2. **What you get.**
   - One case holding both pictures. Memes with a larger version follow the same rule.
   - The Safety screen lists the case's files by number and name ("File 1: Maxed version", "File 2: Page version"), and says if one was already gone, was added later, or has been deleted.
   - Holds, deletion and handing evidence over cover every file. A case says "Evidence deleted" only when all of them are.
   - If a picture can't be read just now, no case is made, the item stays hidden and you can try again. If one picture is gone for good, the other is still kept and the case names the missing one.
   - A later report on the same item joins its case and adds any version the case lacks, while the case still has its evidence.
   - Two reports confirmed at the same moment make one case.
3. **What it leaves out.** Any way to view or download evidence, the admin preview, automatic filing, and contact with the real NCMEC service.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - What if a file joins a case you already filed? It is added, and the case says so without being opened, so you can tell NCMEC. The kept-until date does not move, which follows your retention rule. If that date has already passed, the daily run can delete the new file with the rest, so place a hold if you need it longer.
   - How is a two-file case handed to NCMEC or the police? One file at a time, each to its own upload address. The transfer refuses to run until it is told which file, and refuses an address it has recorded for another file on the case. For a transfer made before this check existed, a fresh address is needed.
   - What does a failed deletion say on the screen? A plain sentence, not the storage system's own error text, which could name where a file is stored.
6. **How you'll check it.** On the dev site: report a maxed Overhype as involving a minor, confirm it, and read the two files on its case. Harmless test pictures only.
7. **Costs and risks that are yours.** This needs your approval because it changes the database, and how evidence is permanently deleted. The database change only adds. No paid runs. Once a two-file case exists, going back to an older version of the site would let its daily run delete one file and call the case deleted, so any rollback must put a hold on those cases first. The release notes will say so.

## Problem

`confirmChildSafety` reads the reported picture through `pictureOf`, which returns the first recorded version only. For a maxed Overhype, and a meme with a larger file, that is the larger one. The page version, recorded at intake because an enlargement can change a face, never reaches the case. A case can hold one file.

## Direction

Launch readiness on the legal-safety path (`docs/ai-context/launch-definition.md`; Issue #2029). Lands before launch, and preferably before the Seed freeze. True afterwards and not before: a child-safety case holds every version its report recorded, and everything that acts on a case's evidence acts on all of it.

## Product Intent

- PI-1 [increment 1]: Confirming a report about a maxed Overhype as a child-safety matter makes one case holding both versions recorded when it was reported, the maxed one and the page one. A meme that had a larger file when reported follows the same rule.
- PI-2 [increment 1]: The Safety screen says, on the case, which versions it holds, in words and with no picture, link or storage address.
- PI-3 [increment 1]: Everything that later acts on a case's evidence acts on every file in it: deletion after the retention period (never "deleted" while a file remains), a hold, the daily recovery of a missing report row, and the audited handover to NCMEC or law enforcement (each file sent to its own address the recipient gives, and recorded with its own fingerprint and outcome).
- PI-4 [increment 1]: If one version cannot be read just now, the handoff does not complete: the item stays hidden, the report waits for another try, and no half case is made. If one version is verifiably gone for good, the handoff goes ahead with the other and the case says which one is gone.
- PI-5 [increment 1]: A second report on an item that already has a case still links to that case and never makes another; if it recorded a version the case lacks, that version is added to the same case while the case still keeps its evidence, a case made before this change included.

## Must Not Change

- MNC-1 [increment 1]: A report on an Overhype that was never maxed, and every other picture report, still makes a one-file case.
- MNC-2 [increment 1]: Existing one-file cases stay valid and keep behaving as now; the change itself rewrites none of them. The one way such a case gains a file is PI-5.
- MNC-3 [increment 1]: One item, one case, including when two reports about it are confirmed at the same moment (today that can make two).
- MNC-4 [increment 1]: Evidence stays unviewable and undownloadable in the app; the one audited view to assess is unchanged.
- MNC-5 [increment 1]: Cases from a member's report are still filed by hand only; automatic filing of the other kinds of case is unchanged (always one file).

## Settled Decisions

- **Both versions, one case** (David, 2026-12-18, Q4: 1); two cases per report is rejected by the issue. Scope agreed by David 2026-12-23.
- **An older case gains a file only through a new confirmed report** (the agreed scope, answering Astra's C1). Nothing is converted at deployment.
- **The admin preview is unchanged.** `GET /admin/reports/:id/image` answers 404 for `category === "minor"` before it reads a version, so no child-safety report reaches it.
- **Retention stands** (Q8): filing plus one year and 30 days, longer under a hold.
- **Affected-surface inventory.** Class: code that reads or acts on a case's stored evidence path. Oracle, run on this baseline: `grep -rn "evidenceUri\|evidence_uri\|evidenceObjectPath\|evidence_object_path"` over `artifacts lib scripts`, excluding tests, `dist` and migrations. Hits that act on the bytes or list the files: the recovery insert and the purge (`safetyCases.ts`), the operator transfer (`evidenceTransfer.ts`), automatic filing (`ncmecSubmission.ts`), the production-reset evidence manifest (`productionReset.ts`) and the restore rehearsal's exclusion check (`restore-rehearsal.ts`). `childSafetyDisposal.ts` reads no path but trusts `evidence_deleted_at`, so it belongs to the class by consequence.
- Now: the above. Next: nothing. Never: an evidence viewer or download; the real NCMEC service or real imagery in tests; a publish.
- Ceremony: sensitive tier, migration review, Tier B-grade build.

## Source-of-Truth Analysis

The list of a case's files gets one home, the preserved case row (`quarantined_memes`), because recovery already rebuilds everything from that row alone. `evidence_object_path` and `ncmec_reports.evidence_uri` stay and keep naming the case's first stored file. One shared reader answers "which files does this case have", and every consumer in the inventory uses it, except automatic filing, which is constrained to one-file cases by the database (below). For a case with no list, the reader returns the one file its path names, so a legacy case needs no conversion.

## Proposed Design

**What a file entry records.** Its version (maxed or page), the recorded source file it is a copy of, the restricted path (none when that version was verifiably gone), which report added it and when, whether it joined an existing case and whether that case was already filed at that moment, and when it was deleted. Entries are only appended or marked, never removed or reordered, so "File 2" always means the same file. One recorded as gone that later becomes available is filled in, keeping its number and its history. The source file decides whether a later report's version is already in the case; it is internal and never leaves the server.

**Making a case.** Every recorded version is read before anything is stored, through `readVersion`, so the page version keeps its existing fallback to the picture's own original. One unreadable now: nothing is made and the report waits, as a failed handoff does today. Every one verifiably gone: also as today. Otherwise the readable ones are stored, and the case row and the decision on the report commit together, in the decision's own transaction. Today the case commits on a separate connection, so its outcome can be unknown to the decision; afterwards they commit together or not at all. The report row and its manual-handling audit entry are written under a savepoint in that transaction: a failure there alone leaves the complete case and the decision to commit, and the daily recovery makes the missing report row, as today. The first alert is sent only after the commit.

**Cleaning up after a failure.** Files are stored before that transaction commits, so a failure can leave copies no case names.

- A confirmed rollback: that attempt's files are removed.
- An uncertain outcome (a lost connection at commit): the item lock is taken again in a new transaction, which waits out the first writer, and only then are the committed cases read. Files no case names are removed.
- Anything still unestablished, a storage write whose answer was lost included: the files are kept and an operational alert names the report. Every stored name carries its report's id and is chosen before the upload, so a leftover, a crash's included, can be found by hand; the procedure document says how.

The same rules cover a failed addition to an existing case. Evidence a committed case names is never deleted by this cleanup. The item's originals stay under their preservation hold throughout, so an attempt that fails loses nothing.

**One item, one case.** Confirming takes the existing per-item lock (`lockReportTarget`) before it looks for a case and holds it until the decision commits. Confirm is the only creator of `human_report` cases, so two confirmations of one item run one after the other and the second finds the first's case. A case stored by the previous release whose decision was then lost is still found and linked.

**Adding to a case.** This is for a report other than the one that made the case; the case's own report, confirmed again after a lost decision, only links. Under the item lock and the case's own row lock, the same one the purge takes, the report's versions are compared with the case's entries by source file. One that is absent, or was recorded as gone and can now be read, is added, with an audit entry (`evidence_added`) naming the report, the version and whether the case was already filed; if that entry cannot be written, the addition and the decision roll back together. A purge or a hold in progress therefore finishes first, and a case whose evidence was deleted gains nothing: the report still links. The unreadable-now rule applies here too: the confirmation waits rather than linking with a version missing.

For a case made before this change, its one file's source is taken from the report that made the case, by the rule in force then (the first recorded version). When that cannot be determined (a report from before versions were recorded), the case's file is compared byte for byte with the new report's versions: an identical one is the same file and is not added again; a different one is added. If the comparison cannot be made just now, the confirmation waits. A file that matches nothing is listed as "Picture on record".

If the case has no report row yet, recovery creates it first, so there is a row to lock and audit against.

**Deletion.** When a case is due, its files are deleted one at a time. Each deletion takes the case's lock first, then re-checks that the case is still due and reads the current list inside that transaction, so a file added while it waited is seen; it then marks the entry and commits. A hold or a correction placed between two files protects what remains. The case is marked deleted, with its one audit entry, only with the last file. A failure leaves the case unmarked and retried the next day; a file already gone counts as deleted. Disposal of the item's original and copies therefore cannot begin while any evidence file remains.

**Handing over.** The transfer sends one file to one address per run and takes a file number. A case with more than one stored file refuses to run without one, before the attempt is recorded and before a byte is read. Each attempt records the file number, the version and a one-way fingerprint of the address, never the address itself; an address whose fingerprint belongs to an attempt for a different file of the same case is refused. The check and the attempt's record happen together under the case's lock and commit before a byte is read, and the lock is released before sending, so two runs at once cannot both take one address. That stops one file overwriting the other through a reused address; it cannot detect two different addresses the recipient points at one place, and a transfer made before this change recorded no fingerprint. For such a case the procedure says to get a fresh address from the recipient for the added file, and to settle any uncertain transfer first. Each file has its own outcome, and only the unsuccessful one needs sending again. A run ends by naming the case's files with no delivered transfer to that recipient. A file already deleted, or never held, is refused.

**Production reset and restore rehearsal** list every stored file a case names, not the first alone.

## Data Model and Migration Impact

One migration, additive, numbered at merge (0248 is claimed by open PR #2185):

- `quarantined_memes.evidence_versions jsonb`, nullable, no default. A CHECK allows it only on `source = 'human_report'` rows, and only as a non-empty array. That constraint is what guarantees automatic filing, which never handles `human_report`, can never meet a case with more than one file.
- The audit vocabulary gains `evidence_added`, by the block 0185, 0189 and 0191 use, carrying 0191's full list forward. The mirrored CHECK in `lib/db/src/schema/moderation.ts` omits `mark_not_reportable` today and is corrected with it. That block only warns when it lacks the privilege, so the installed constraint is read back after the migration, in tests and after the merge.

| Row | State after |
|---|---|
| Existing case | list empty; read as its one file; untouched |
| New versioned case (Overhype or baked meme) | complete list, one entry per recorded version |
| New case with no recorded versions (photo, unbaked meme, pre-version report) | list empty, one file, as now |
| Older case a new report adds to | list written then: its existing file first, the added ones after |
| Case with no report row | recovery rebuilds it from the case row; the list is not copied, so there is nothing to lose |
| Partly deleted | deleted entries marked, case not marked, retried daily |

No backfill, so no processed/skipped counts. Idempotent: `IF NOT EXISTS`, and constraints dropped and re-added, since Replit's publish may apply them first. The CHECK holds for every existing row, because the column is null on all of them.

**Rollback.** Before any two-file case exists, the previous release simply ignores the column. Once one exists, a forward fix is preferred. The previous release's purge would delete the first file only, mark the case deleted and let the item's original and copies be destroyed. An older filed case that gained a file can already be due, so there is no safe waiting period. Before an older release may run its purge, every case with more than one file and evidence remaining gets a hold, whatever its filing date; existing holds and their reasons are left alone. The holds stay until a compatible release is back and each case's files have been checked. The older transfer script and Safety screen know the first file only, so no handover is made meanwhile. A case with no report row is recovered first, since a hold lives on that row. The migration header, the PR's release notes and `docs/engineering/deploy-and-rollback.md` carry this.

## Admin/User UX Impact

The Safety case card gains an **Evidence** line per file: number, version, and state in words: held; "gone for good when report <reference> was confirmed"; "added <date>"; "added <date>, after the case was filed"; deleted with its date. Whether the case was filed is recorded when the file joins it, so correcting a filing date later never changes the words. A filed case's card starts closed, so a file added after filing is also flagged on its closed heading. A one-file case with no recorded version reads "File 1: Picture on record". A failed deletion shows a fixed sentence; the storage error goes to the log. Reports screen copy is unchanged. `docs/engineering/child-safety-procedure.md` is updated with the behaviour: two files to mention on NCMEC's form, one address per file, what to do with a file added after filing, and how a leftover copy is found and removed.

## Security, Permissions, and Validation

No new route and no new permission. `GET /admin/safety` (admin only) gains file number, version label, state and dates; never a restricted path, a source path, a hash, an address or its fingerprint. Restricted files stay refused by storage routes and by deletes without force. The only new forced delete is an unfinished handoff's own unpublished files, under the cleanup rules above.

## Testing Plan

Synthetic solid-colour images only, distinguishable by content; no external host.

- **Acceptance (locked, browser), one or more tests per PI and MNC item.** Overhypes and memes, a page-only report from before the maxing, each version missing in turn, and a legacy case. The two overlapping confirmations are held at a fixed point, never left to timing. The legal report form allows five an hour from one address, so the stack's journeys use separate addresses. A signed-in member's maxed Overhype is reported through the site's report form, confirmed on the Reports screen, and read on the Safety screen. Deletion, recovery and transfer have no screen by design, so the test server runs the same entry points the daily run and the operator script use, and the result is read on the Safety screen and at a fake recipient. That needs a child-safety control on the acceptance launcher, built in the acceptance PR as test tooling only.
- **Server invariants:** both files' bytes equal the recorded versions'; no case after a failed read, store, case write or decision, and no leftover file after a confirmed one; a failed report row alone keeps the complete case, and recovery run twice makes exactly one, in manual handling; an uncertain commit or a lost upload answer never deletes a committed case's file and ends in cleanup or an alert; concurrent confirmations make one case; retry after a lost decision links without duplicating; the case's own report never adding to it; adding to a legacy (identified, identical and different bytes), filed, held and deleted case; the filed flag surviving a filing correction; the add racing the purge, both orders; partial deletion, then hold, then retry; disposal refused until the last file is deleted; received bytes per file, a reused address refused, two overlapping runs to one address sending once, one file resent alone; a file's number and transfer history staying with its bytes when a missing version is filled in later; the CHECK refusing a list on any other source; no path in the Safety response, failed deletion included; the scanner's own cases still filing automatically and a human-confirmed one refused.
- **Migration:** applied twice equals once; existing rows unchanged; audit actions old and new accepted.
- Runners: `docs/tests/TESTING.md`. The PR carries a short UAT for the wording on the case card.

## Implementation Steps

1. Acceptance PR: this plan, the manifest, the locked tests with every item in its true state today, the launcher control.
2. Increment 1, one PR: migration and schema; the shared reader; case making, linking and the item lock; purge, transfer and operator script; reset and rehearsal lists; the Safety response and card; the procedure and `legal-safety-moderation.md`.

## Risks and Mitigations

- **Rolling back once a two-file case exists** (above): holds first.
- **Deleting too much or too little evidence.** Every deletion re-checks the case under its lock, per file; the case mark comes last.
- **The item lock is held while files are read and stored.** Seconds, for one item, on an admin action; another urgent report of the same item waits for it.
- **A file added late to a filed case inherits its date**, which can already have passed; the next daily run may then delete it with the rest. The screen says when it was added; a hold keeps it. This follows Q8.

## Questions for David

None.

## Definition of Done

- Reporting a maxed Overhype, confirming it and opening the Safety screen on the dev site shows both files on one case.
- Every manifest item is `required` and passing; none is `pending`.
- Migration review done; full CI and the review loop complete; the Repl synced and its migration verified.
- The procedure and the subsystem document describe the behaviour.
