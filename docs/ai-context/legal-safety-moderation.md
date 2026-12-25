# Legal/Safety Moderation

> The CSAM/abuse-scanning, quarantine, evidence-preservation, and NCMEC
> CyberTipline reporting path — **a system entirely separate from
> content-quality review.** That one (`pending_reviews`, the three human
> gates, "is this joke good enough") is
> [`moderation-workflow.md`](./moderation-workflow.md); this one is "is
> this content illegal," and the two share no state, no queue, and no
> surface. Primary code: `artifacts/api-server/src/lib/moderation/`,
> `lib/db/src/schema/moderation.ts`, `lib/db/migrations/0097_ncmec_submission.sql`.
>
> ## ⚠️ This document is deliberately incomplete, and must stay that way
>
> This repo is public. Detection specifics are **deliberately omitted
> here and must not be added** — not tuning values, not per-path coverage
> maps, not vendor/configuration pairings for the classifier layers, not
> the conditions under which any check degrades, and not the observable
> differences between one check firing and another. Each is documented
> in-code beside the logic it governs, which is where it belongs.
>
> **If you are an agent updating this file: adding those details is not
> "improving the docs," it is the failure mode this header exists to
> prevent.** Describe *that* a control exists, *who* it serves, and *what
> happens to content and evidence* — never anything that would let
> someone determine where coverage is thinner, reproduce a check offline
> to tune against it, or tell from the outside which check they tripped.
>
> This applies to composition, not just to individual sentences. Several
> facts that are harmless alone compose into an evasion methodology; an
> adversarial review of an earlier draft of this file found exactly that,
> assembled from four separately-defensible sentences. Before adding
> anything here, ask what it enables *combined with the rest of the
> document*, not only on its own.
>
> **The same specifics fail the canonical disclosure check wherever they
> appear** (`workstream-tracking.md`, *Sensitive / disclosure-carve-out
> workstreams*) — an approved plan under `docs/plans/`, an issue, a PR body,
> a harvest or a handoff, not only this file. Prose that carries them takes
> the private path that section names; a plan for this subsystem written
> without them is committed like any other (`claude-core.md` Planning
> rule 3).

## What is actually live vs. what is not

This distinction matters more than anything else in this document.
Documenting aspirational safety infrastructure as though it were
operational would be actively harmful.

**Live and running in production code paths today:**
- Scanning on the upload and generation paths (below). **Note the layer
  count is a description of the available controls, not of any single
  path's depth** — no entry point runs all of them, and coverage differs
  by path.
- The reject contract: a generic, non-specific error to the caller that
  never reveals which check fired (`types.ts:11-12,49`).
- Quarantine: evidence bytes written to an unservable restricted prefix,
  plus a `quarantined_overhypes` audit row (`quarantineImage`, `quarantine.ts:89`).
- For a quarantine that owes a report: the case row records that a report
  is owed, the uploader's details and the request context, with the
  evidence; then an `ncmec_reports` row and a case alert to the fixed
  safety address (`legal@overhype.me`) and the reachable admins
  (`quarantine.ts`, `ncmec.ts`, `safetyCases.ts`). Launch Phase 14,
  increment 7.
- A case holds every version its report recorded: a maxed AI Image's, or an
  Overhype's with a larger file, is the maxed picture and the page picture in one
  case (David, 2026-12-18, Q4: 1; Issue #2029; `reports/handoff.ts`). See
  *A case's files*, below.
- The manual filing path (Q2, David 2026-11-17): the admin Safety screen
  (`/admin/safety`, `routes/adminSafety.ts`), which lists cases and records
  a filing and holds, audited; the daily recovery and re-alert and the
  evidence purge in the daily maintenance run; the operator's evidence
  transfer script. The procedure:
  [`child-safety-procedure.md`](../engineering/child-safety-procedure.md).
- The `ncmec_reports_link_quarantine_trg` DB trigger, which backfills
  `quarantine_id` on those inserts (`0097_ncmec_submission.sql:423-447`).
- The reserved-config 403 guard (`ncmecConfig.ts`, enforced in the
  `PATCH /admin/config/:key` handler, `routes/admin.ts:1487-1490`).
- `deleteObject()`'s refusal to delete anything under `/restricted/`
  without an explicit force flag (`objectStorage.ts:197`, `deleteObject`).

**Built, wired and switched on in production (launch Phase 14, increment 7b.1; plan
`docs/plans/PLAN_PHASE14_7B_NCMEC_API.md`):**
- The automated filing worker (`ncmecSubmission.ts`, queue `ncmec_submit`):
  one job runs a case's whole submit, upload, file-details, finish
  sequence through the ISPWS client (`ncmecClient.ts`) and the XML
  builders (`ncmecXml.ts`). NCMEC's report id is persisted before the
  upload; the next attempt retracts an open report first, and a report
  NCMEC says is already finished (5102) is recorded, never filed again.
  Each upload writes its transfer row before the evidence is read.
- One finalisation for a filed case (status, NCMEC's id, the filing time
  and whether it is the `/finish` moment or a later confirmation, the
  retention date); a CHECK (0189) ties `submitted` to all four. One
  meaning of "filed" for both methods (`ncmecJobs.isFiledSql`), which the
  screen, the re-alert and the purge read.
- A failed case's status, audit row and alert emails commit together; the
  reconciler (`reconcileSubmissions`, a 5-minute in-process timer and the
  daily run's `child-safety-filing` step) recovers missing case rows,
  records a case whose job failed unrecorded, alerts any failed case
  nobody was told about, and queues owed cases — only when filing is on.
- Manual handling (A4): `takeManualHandling` / `resumeAutomatic` stop and
  restart automation for a case, refused while a job holds it; "Record a
  filing" is refused for a case due to be filed automatically.
- `isSubmittable` / `classifyWaitingState` (`ncmecWorker.ts`), now with a
  manual-handling refusal and waiting state.

**The Safety screen runs it (launch Phase 14, increment 7b.2;
`safetyFiling.ts`, `routes/adminSafety.ts`):** each unfiled case carries its
automation state in words (queued, retrying with the last error, failed, a
report NCMEC may already hold, manual handling, test-system outcome), and
offers only the actions that cannot race a live job: retry (a failed case,
fresh attempt budget), take into / resume from manual handling, send to
NCMEC's test system (test environment only), settle a held report id (ask
NCMEC by retracting it — 5102 records the filing as confirmed; or record
what NCMEC's portal shows), settle an uncertain test send (recovering its
number only, never its completion), and mark a case that is not a real case
not reportable (A8; audited as `mark_not_reportable`, migration 0191; undone
by Reopen into manual handling). Counts per state sit above the cards, and
the screen re-reads itself while anything is being filed. Every action
needs a reason and writes an audit row. The switch panel shows the switch,
the environment, in-flight count and what blocks real filing; it writes
`ncmec_submission_enabled` / `ncmec_ispws_environment` with a `config_write`
audit row, and refuses production unless the process is the published app,
credentials and the reporting contact are set, a complete test filing is
acknowledged (A8), and a live connectivity check against production passes.

**Switched on in production by David, 2026-12-03 01:04 UTC (increment 7b.3,
Q38: 1)**, after test report 228095437 was acknowledged on production's
Safety screen: `ncmec_submission_enabled` is true and `ncmec_ispws_environment`
is `production` there (Issue #1030, comment of 2026-12-03 01:05 UTC). The
setting is seeded false, so every other database starts off, and real filing
is refused anywhere but the published app (`ncmecSubmission.productionRefusal`,
A17).
Classifier-hit reporting is hard-blocked in code pending an answer from NCMEC
on which incident type applies (`0097_ncmec_submission.sql:1014-1022`).

**Never built:** any viewer, download, or exit mechanism for quarantined
content beyond the audited transfers. The Safety screen shows case records,
never content or a storage path.

**No law firm before launch** (David, 2026-12-03;
[`decisions.md`](./decisions.md#2026-12-03--no-law-firm-before-launch-counsel-waits-for-real-revenue-a-friends-photo-is-on-at-launch)):
the statutory duties here — registration and reporting, evidence retention —
are unchanged by it. Asking a lawyer about a specific legal demand (law
enforcement process, a preservation request) is outside that decision; the
evidence transfer under legal process is still done with counsel
([`child-safety-procedure.md`](../engineering/child-safety-procedure.md)).

**Phase status:** phases 1–3 of the automated-filing programme shipped
(PR #293 merged 2026-08-07, PR #349 merged 2026-08-08). Launch Phase 14,
increment 7 built the manual path (Q2): provenance capture in
`quarantine.ts`, the Safety screen and its routes, alerting, recovery and
the evidence purge. David overrode Q2 on 2026-12-02 (automated filing now,
manual kept as the fallback, Q34); increment 7b built it in three parts,
completed 2026-12-03 when David switched real filing on.
See [`current-roadmap.md`](./current-roadmap.md#in-progress-slices).

## The scanning layers

Several independent controls exist, defined by the layer contract in
`lib/moderation/types.ts:1-12` and implemented in `arachnid.ts`,
`falSafety.ts`, and `nsfwClassifier.ts`.

**Do not read that as defense-in-depth on every path.** The suite has
multiple controls; an individual entry point does not necessarily run
more than one of them, and at least one live path runs exactly one
before content can be saved. Describe what the suite contains — never
assert that any given image received multiple independent checks.

**Two things about coverage are important, and only one belongs in this
document.** Which control runs on which entry point is *not* uniform, and
the controls differ in kind — one matches against known material, the
others assess imagery on its own. That shape is deliberate. The specific
per-path mapping is **intentionally not written down here**; read the
call sites if you're changing them, and see the header for why.

**The reject contract is uniform and deliberately uninformative**: a
rejected upload gets HTTP 422 and a fixed generic message
(`GENERIC_REJECT_MESSAGE`, `types.ts:52`); the response never indicates
which check fired. **Preserve this property in any change to these
paths — including in side effects.** The response body is not the only
channel a caller can observe; anything that varies visibly depending on
which check fired (a notification that does or doesn't arrive, an
account action that does or doesn't follow) weakens the same guarantee
the generic message exists to provide.

## Quarantine is a one-way door

`quarantineImage()` (`quarantineImage`, `quarantine.ts:89`) writes the bytes to a
restricted object-storage prefix, inserts a `quarantined_overhypes` audit
row, and — for a subset of quarantines, determined at the call site —
calls `submitNcmecReport()`.

**The bytes are not reachable through the ordinary serve routes** — and
that is a narrower statement than "never served to anyone," which is what
this document previously claimed and could not support.

What is true: both the public and private serve routes hard-404 anything
under the restricted prefix **before any ACL or auth check**
(`routes/storage.ts:126,166`). There is no admin viewer and no
UI that displays quarantined content.

> ### ⚠️ Those two routes are not the only way to reach an object
>
> The serve-route 404s do **not** establish that evidence can never be
> read or turned into a user-visible derivative. Other code paths accept
> a caller-supplied object path and read it without a restricted-prefix
> or ownership check, and the URL-signing helper carries no restricted
> guard of its own (`objectStorage.ts:245-251`). Treat "unreachable" as
> an **objective this system has not yet fully met**, not a property you
> can rely on.
>
> Tracked privately as an access-control gap rather than detailed here.
> **Any new code that resolves a caller-supplied storage path must
> exclude the restricted prefix explicitly** — do not assume an upstream
> guard covers you, because for at least one live path it doesn't.

Evidence bytes are intended to be read in-process only;
`ncmecClient.ts:27-33` states signed URLs for evidence are "forbidden,
categorically" — an intent the signing helper does not currently
enforce.

**What is *not* implemented, despite the surrounding comments:** no
synthetic `system:quarantine` owner is recorded on these objects.
`uploadRestrictedObjectBuffer()` validates the prefix and delegates to
the ordinary upload helper, which writes no ACL and no owner
(`objectStorage.ts:260-273`). The stated intent — that no end-user is the
legal "owner" of CSAM evidence — is achieved only insofar as the serve
routes deny everyone; it is not backed by a recorded ownership principal.
Do not cite an ownership guarantee here, and if one is wanted, it has to
be built in the upload helper.

**The original content is refused, not hidden.** Quarantine happens on
the reject path — on upload the caller gets a 422 and no Overhype row is ever
created; in generation the pipeline throws. There is consequently no
artifact for anyone to review.

**But refusal and preservation are separate events, and not every
refusal preserves anything.** Some rejection paths return or throw
without calling `quarantineImage()` — the content is still blocked, but
no `quarantined_overhypes` row and no evidence bytes exist afterward. Treat
"refused" and "preserved as evidence" as distinct properties; the first
does not imply the second. Which paths differ is deliberately not mapped
here (see the header) — read the call sites before relying on
preservation for any particular flow. **If preservation is meant to be
universal it currently isn't, and closing that is a code change, not a
documentation one.**

**Nothing exits quarantine.** Rows are soft-delete-capable but
`deletedAt` is never written by any code. There is no release, appeal, or
re-review mechanism, by design (`types.ts:7-12`, `quarantine.ts:14`).

**`quarantined_overhypes` is read only to rebuild and describe cases.** The
daily recovery reads it to create a missing report row from a case that
owes one, and the Safety screen reads its uploader snapshot and request
context when the report row lacks them. Nothing displays its evidence or
its storage path. Migration 0097's `ncmec_reports_link_quarantine_trg`
also reads it on report inserts to validate and backfill `quarantine_id`;
schema work touching this table has to account for that trigger.

**Two schema vocabulary items have no writer and must not be described as
behavior:** `OVERHYPE_STATUSES`'s `"quarantined"` value has zero references
outside its own declaration, and `QUARANTINE_SOURCES`'s `"manual"` is
never written. There is no "flip an Overhype to quarantined status" path and
no manual-escalation path.

## A case's files

**One case per reported item, holding every version recorded at intake**
(Issue #2029; plan `PLAN_CHILD_SAFETY_BOTH_VERSIONS.md`). The list lives in
`quarantined_overhypes.evidence_versions` (migration 0249); a case with none is
the one file `evidence_object_path` names, as every case was before, and none
was converted. **`caseFiles` (`moderation/caseFiles.ts`) is the only reader**:
anything that deletes, sends, lists or shows a case's evidence goes through
it. A file's number is its place in the list and never changes.

- **Making one** (`reports/handoff.ts`): every version is read before any is
  stored, and the case commits with the decision. One unreadable just now
  stops the handoff; one gone for good is recorded as gone.
- **One item, one case**: a confirmation holds the item's lock
  (`lockReportTarget`) from before it looks for a case until it commits. A
  later report adds only what the case lacks, while its evidence remains.
- **A failed attempt's files** are removed only after the item's lock is taken
  again, when no committed case names them. What cannot be settled is kept,
  with an alert; every name carries its report's id.
- **Automatic filing meets one-file cases only**: a CHECK allows a list on
  `human_report` alone, which that worker never takes.
- **Anything that changes the list holds the lock on the case's
  `ncmec_reports` row**, and reads the list after taking it.
- **Before that row lock it joins the case's queue** (`queueForCase`,
  `safetyCases.ts`), and so does everything else that decides on a case. A
  Postgres row lock is not granted in the order asked, so without the queue a
  hold already waiting could lose the case's next file (Issue #2266).

## Evidence retention

**The legal basis is stated in code: US 18 USC § 2258A** — once an ESP has
actual knowledge of apparent CSAM, the report and supporting bytes must
be preserved.

**The retention period (Q8, David 2026-11-17):** evidence is kept until
its case is filed, then until one year and 30 days after the filing
(§ 2258A(h), as amended by the REPORT Act, asks for one year), and for as
long as a hold is placed. `ncmec_reports.evidence_retention_until` is
empty until a filing is recorded and is then set from it; migration 0185
removed the old 90-days-from-detection default and cleared it on every
unfiled row. A CHECK ties a manual filing to a retention date, and 0189's
ties an automated filing to one (retention from the `/finish` moment, or
from the confirmation when that moment was lost, Q36).

**This section describes the preservation half only, and citing the
statute is not a claim of compliance with it.** § 2258A's *reporting*
duty is performed by the filing path above for a case that owes a report
(automatic since 2026-12-03, manual as the fallback); classifier-hit
reporting is still blocked (*Switched on in production*, above). Do not read the detail below as evidence that any
particular case was reported; it documents what is retained, not that
anyone has been notified.

**One code path deletes evidence: the purge in the daily maintenance run**
(`purgeChildSafetyEvidence`, `safetyCases.ts`), the only caller passing
`deleteObject()`'s force flag for a case's evidence. It selects cases that
are filed, past their retention date, not on hold and not yet deleted;
deletes one file at a time, locking and re-checking the case before each, so
a hold or a filing correction placed after selection wins, between two files
of one case too; and marks the case deleted, with its audit entry, only with
its last file. The case rows are kept after their evidence
is deleted. `deleteObject()` itself still checks only the path and the
force flag, so the retention floor lives in the purge's predicate: **any new
caller of the force flag on restricted evidence bypasses it, and is a
defect.** The one other caller removes a failed handoff's own files, which no
case names (`HandoffFiles.settle`, *A case's files*, above).

**The case's evidence going ends what child safety governs on the reports
side (Issue #1636; plan `PLAN_PHASE9_CS_DESTRUCTION.md`).** When a Phase 9
report hands an item to child safety, the item stays held (an unreleased
hold claim), hidden (a `child_safety` restriction no path lifts), and its
handling copies stop expiring. Reports upkeep (`childSafetyDisposal.ts`)
ends that once two things are true:

- every case linked to the item by any durable link has a case row with
  `evidence_deleted_at` set;
- no report on the item is open, and no other claim on it is unsatisfied.

Then it destroys the item's handling copies, the original's files and the
content row, and releases the hold. All of that happens in one
transaction under the preservation boundary held exclusive, rechecked
there. It reads the mark and never writes a case. It uses the force flag
only on handling copies (`restricted/handling/`), never on evidence. The
restriction stays.

Exclusions and limits:

- A fact or comment has no case, so this never acts on one.
- A file another content row still names is left whole, and the failure
  is alerted.
- The destroyed original passes through the 7-day media backup like any
  deletion (Q2, David 2026-12-05).

**Evidence deliberately survives an account deletion.** Three FKs are
`ON DELETE SET NULL` on purpose — `ncmec_reports.user_id`,
`quarantined_overhypes.user_id`/`overhype_id`, and `ncmec_reports.quarantine_id`
(`schema/moderation.ts:30-31,100,211-215`). Every account deletion —
a member's own, an admin's removal, an unfinished sign-up's — runs through
the one deletion engine
([`accounts-and-auth.md`](./accounts-and-auth.md#account-deletion)), whose
purge nulls the attribution while the report row, the quarantine row, and
the bytes all survive; the purge's file deletion never touches the
restricted prefix, and `deleteObject`'s guard would refuse it
if it tried.

**The audit ledger is designed to go the other way** —
`ncmec_safety_audit_log.report_id` is `ON DELETE RESTRICT` so a report
with logged handling can't be deleted, and `actor_user_id` carries **no**
foreign key specifically so that deleting an admin account cannot erase
attribution for suppressing a federal report; `actor_label` is NOT NULL
and a mutation is refused rather than recorded anonymously
(`schema/moderation.ts:309-352`).

**That boundary is not enforced yet, and the design only holds once it
is.** Migration 0097 is explicit that the ledger and its guard function
belong to the application role until a DBA transfers them to a dedicated
owner — and an owner can disable the append-only triggers. In the
default state, the same role can therefore remove an audit entry and
then delete the report the `ON DELETE RESTRICT` was protecting. The
hardening step is a separate, superuser-run procedure documented in
[`ncmec-audit-ledger-hardening.md`](../engineering/ncmec-audit-ledger-hardening.md).
**Until that runbook has been executed against an environment, describe
this as the intended boundary, not an active guarantee.**

## What happens today when the reporting path fires

When a quarantine owes a report (`quarantine.ts`, `ncmec.ts`): the case row
is written with the evidence, carrying "report owed", the uploader snapshot
and the request context; then one `ncmec_reports` row is inserted with
`submission_status = 'pending'`, linked to the case; then a case alert goes
to `legal@overhype.me`, the extra address in code
(`CODE_SETTINGS.ncmecSafetyAlertEmail`, empty today) when it holds one, and every reachable admin with notifications on. The alert
names case numbers and their age and links the Safety screen; it carries no
evidence path and no uploader details. **This step makes no network call to NCMEC** (`ncmec.ts` only records the case and alerts); the automated filing worker, queued by the reconciler, files it once filing is on, and the Safety screen's manual filing is the fallback.

If the report row or the alert fails, the upload is still refused and the
case still exists. The daily maintenance run's `child-safety-recovery` job
creates any missing report row from its case (idempotent on the
`quarantine_id` unique index) and re-alerts every unfiled case not alerted in
the last 20 hours, so the alert repeats daily until the case is filed. An
account deleted in between removes none of it: the case carries the snapshot.

**Not every quarantine owes a report, and no quarantine produces a
reviewable item.** Which ones owe a report is decided at the call site and
is deliberately not mapped here, because it is externally observable and
would let a caller infer which check they tripped — the same property the
generic reject message exists to deny them. Read the call sites; don't
restate the mapping in this file.

## The reserved config keys

Five keys reject writes with a 403 (`ncmecConfig.ts:24-48`):
`ncmec_submission_enabled`, `ncmec_ispws_environment`,
`ncmec_report_classifier_hits`, `ncmec_backlog_audit_cutoff`,
`ncmec_backlog_audit_completed_at`. Three seeded keys are deliberately
**not** reserved (`ncmecConfig.ts:80-84`): the safety alert email and two
async-retry keys.

**The membership rule is explicit**: "could this write make us file, or
make filing permissible?" — *not* "is this key NCMEC-related"
(`ncmecConfig.ts:24-28`).

**Why the guard exists:** migration 0097 seeded these keys into
`admin_config`, whose generic `PATCH /admin/config/:key` validates only
data type and bounds. Without the guard, an admin could have flipped
filing on and pointed it at production through a route that knows nothing
about the activation gate. The refusal fires **before the body is
inspected**, deliberately, so a validation error never misleads a caller
about why (`routes/admin.ts:1480-1490`). The guarded replacement is the
Safety screen's switch panel, `POST /admin/safety/filing-switches`
(`routes/adminSafety.ts`, increment 7b.2): it writes only the master switch
and the environment, with a `config_write` audit row, and refuses production
unless every precondition above holds. The other three reserved keys stay
writable by nothing.

**The three unreserved keys' own code comment self-corrects an earlier
overstatement** — their real protections don't exist yet, and the comment
used to describe them as though they did (`ncmecConfig.ts:50-79`). The
argument that this is safe rather than merely scheduled is structural:
every invariant those keys need is conditioned on production filing being
live. That precondition holds since 2026-12-03 01:04 UTC, when David
switched real filing on, so the argument no longer covers production. What
is left: the alert recipient cannot be emptied, because the fixed safety
address is always a recipient (`safetyCases.ts:45-56`); the two retry keys
still take any in-bounds value one at a time through the generic route, so
an admin can shorten the `ncmec_submit` retry horizon, which fails a case
sooner into the alerted manual fallback rather than losing it
(`asyncJobs.ts:285-288`; recorded on Issue #1030, not fixed). The code
comment at `ncmecConfig.ts:50-79` predates this.

## A friend's photo: the protections (plan `PLAN_FRIEND_PHOTO_PROTECTIONS.md`)

Increment 1 built the switch and the United States limit
(`memberPictures/someoneElse.ts`). Increment 2 adds, without detection
specifics (they live in code beside the logic):

- **The likeness rule and strict engine safety** on every Someone Else
  picture (`visual-pipeline.md`).
- **The child refusal**: the photo check returns one more reading, and a photo
  that plainly shows a child is unusable for Me and Someone Else alike, new
  and stored (a stored check without the reading is checked again at its
  next use). An ordinary refusal: no credit, never a child-safety case; it
  touches none of the scanning layers or quarantine above. Where the line
  sits is the classifier prompt's (`imagePromptConfig.ts`).
- **The tick and the permission event**: the wording is versioned in
  `photoConfirmationWording.ts` (`SOMEONE_TICK`, digest-locked); the page
  sends the version it showed and the server refuses any other. Each
  Someone Else AI Image writes one `someone_permission_events` row (plain
  ids, no foreign key), kept 3 years by `retention-windows`, which also
  clears the attempt's own copy then; provenance snapshots no longer carry
  consent (migration 0204 stripped existing ones).
- **Search exclusion**: `memberPictures/searchExclusion.ts` sets
  `X-Robots-Tag` on a Someone Else AI Image's page data, picture and preview
  card and on any Overhype embedding one, or made on a friend's new photo; the
  edge worker keeps the origin's header, cached copies included.
- **A friend's new photo also backs an Overhype** made on the photo itself
  (David, 2026-12-25). `createOverhypeRecord.ts` is the one place that admits
  it, only while it is open, and never one a takedown refused. It is still
  unlisted, unusable anywhere else, and cleaned on the same schedule; the
  Overhype is baked into its own file first.

## Relationship to content-quality review

**Strictly separate; they do not touch.** `quarantined_overhypes` and
`ncmec_reports` appear in no file that touches `pending_reviews` or the
review routes, and nothing in `artifacts/api-server/src/lib/moderation/`
reads or writes review
state. The only shared plumbing is the admin-email helper and the
`admin_config` store.

A quarantined item **cannot** reach the review queue — quarantine happens
on the reject path, so no Overhype row exists to review. A moderator
therefore cannot approve something quarantined, not because a guard
forbids it but because there is no artifact and no surface. There is
likewise no path to escalate a content-quality item into legal/safety
quarantine.

## Files to inspect before legal/safety work

- `artifacts/api-server/src/lib/moderation/` — the whole directory. Start
  at `types.ts` for the layer contract and the reject-message rule; the
  rest is navigable from there. (Deliberately not annotated file-by-file
  here — see the header.)
- `lib/db/src/schema/moderation.ts` — all three tables and the FK
  directionality reasoning.
- `lib/db/migrations/0097_ncmec_submission.sql` — the trigger, the
  append-only ledger triggers, and the seeded switches;
  `0185_child_safety_path.sql` — the manual path's columns and the
  retention date's new meaning; `0189_ncmec_automated_filing.sql` — manual
  handling, the filing-time basis, the observation generation and the
  submitted-is-filed CHECK.
- `artifacts/api-server/src/lib/moderation/safetyCases.ts` and
  `routes/adminSafety.ts` — recovery, alerts, filing, holds, the purge;
  `evidenceTransfer.ts` and `artifacts/api-server/scripts/transfer-child-safety-evidence.ts` —
  the only way evidence leaves.
- `artifacts/api-server/src/lib/objectStorage.ts` — the restricted-prefix
  ownership and the delete guard.
- `artifacts/api-server/src/routes/storage.ts` — the pre-auth 404 guards
  on the restricted prefix.
- Tests: `moderation.ncmecClient.test.ts`, `migrations.0097.test.ts`,
  `moderation.ncmecWorker.test.ts`, `ncmecAuditBoundaryStatus.test.ts`,
  `moderation.arachnid.test.ts`, `moderation.nsfwClassifier.test.ts`,
  `moderation.falSafety.test.ts`, `moderation.uploadRateLimit.test.ts`,
  `moderation.quarantine.test.ts` (CI-skipped — needs the live storage
  sidecar), and the reserved-key cases in `routes.admin.test.ts`.
- For content-quality review, a different system entirely:
  [`moderation-workflow.md`](./moderation-workflow.md).
