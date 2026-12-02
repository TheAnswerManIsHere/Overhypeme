# Plan — Launch Phase 14, increment 7b: automated NCMEC filing

Workstream: #1030 (parent #628). Amends `docs/plans/PLAN_PHASE14_COMPLIANCE.md` v4 (increment 7). Tier: sensitive (legal-safety). v3, approved by David 2026-12-02.

## Summary for David

**Problem.** Increment 7 made you the person who files each child-safety report by typing it into NCMEC's web form. You overruled that (2026-12-02): reports must go to NCMEC through its reporting service, automatically. NCMEC approved the registration the same day, and its test system accepts our credentials.

**What you get.**
- Every case that owes a report is filed with NCMEC automatically, the preserved picture included, without anyone typing anything. It is filed once, never twice, even when NCMEC's service or ours fails partway, and it keeps trying daily while the site is quiet.
- The Safety screen shows where each case stands: queued, being sent, retrying (with the error), filed (with NCMEC's report number), failed, or waiting on you. A case that fails, even while it is still retrying, alerts `legal@overhype.me` and the admins.
- Filing by hand stays as the fallback (your Q34). You first take the case into manual handling on the Safety screen, which stops automation, then file on NCMEC's form and record it. A case whose automatic retries run out waits for you this way.
- Evidence is kept for one year and 30 days after a filing, automatic or manual (your Q8), and deleted only after that, never under a hold.
- Real filing starts only when you switch it on, from the published app only, after you have seen one complete filing in NCMEC's test system. Before you switch it on, you check the list of existing cases for any you filed by hand.

**What it leaves out.** Reporting the other kinds of refused pictures, which NCMEC has not yet said how to classify; one report per case, no bulk tools.

**Questions for David.** This plan finishes the design you approved on 2026-07-30 for the same job, adjusted to what increment 7 built. One question:
- **Q36 — Evidence clock after a recovered filing.** If NCMEC finished a report but we can't recover exactly when, may the one-year-and-30-days clock start when we confirm it finished? Evidence is then kept longer than Q8 by however long confirming took, which has no fixed maximum if NCMEC's service stays down or the case needs you. **David: 1 (2026-12-02).**

**How you'll check it.** On the dev app: watch a test case go from queued to filed in NCMEC's test system, with NCMEC's test report number on the Safety screen; then a refused case alerting you, and you filing it by hand.

**Costs and risks that are yours.**
- **Switching on real filing is irreversible** (a report NCMEC receives cannot be unsent): it is on the irreversible list and asks you every time.
- **It needs from you**: the reporting contact you registered with NCMEC (your name, email and phone) added to the Secrets, beside the credentials; and, after the test filing, a publish and the production secrets.
- None of this costs money.

## Problem

Increment 7 (PR #1429, merged `86ec45b`) built the manual path: a case alert, the Safety screen, a filing typed into NCMEC's web form and recorded by hand. David, 2026-12-02: "Trying to fill out their incident report form is a complete waste of time. We need to implement the API." Every case that owes a report must instead reach NCMEC through ISPWS, its reporting web service.

## Direction

Readiness row 7 of `launch-definition.md` ("NCMEC path, … the safety path usable"; must at Seed), with Q2 overridden by David on 2026-12-02: automated filing now, not after five cases in 90 days.

## Product Intent

1. Every case that owes a report is filed with NCMEC automatically through ISPWS, the preserved evidence file included, with no human typing anything.
2. Each submission's progress and any failure shows on the admin Safety screen; a failure alerts the safety address and the reachable admins.
3. Manual filing stays as the fallback (Q34): "Record a filing" remains on the Safety screen for when NCMEC's service is down or refuses a report.
4. NCMEC's test environment first. Production filing is switched on only by David, after a successful test filing; switching it on is on the irreversible list and asks every time.

## Must Not Change

- What a refused uploader sees (the uniform, uninformative rejection), whatever happens to the case behind it.
- The one evidence deleter (the purge), its holds, and retention from the filing (filing + 1 year 30 days, Q8).
- The append-only audit log.
- No viewer, download or signed address for evidence; evidence bytes leave only by an audited server-side transfer (to NCMEC through ISPWS `/upload`, or the operator transfer script).
- Detection specifics stay out of every document, issue and PR.

## Settled Decisions

- **Q2 overridden by David, 2026-12-02**: automated filing now. **Q34, 2026-12-02**: manual filing kept as the fallback. **Q8**: retention runs from the filing. **Q35 → 2**: `safety@overhype.me` is the trusted-flagger channel given to NCMEC (an address, no code).
- **The design is the July plan, finished.** `PLAN_NCMEC_CYBERTIPLINE_SUBMISSION.md` (approved by David 2026-07-30; frozen with its known gaps, its §10) is the design for the automated path. It is read where it already is, at commit `ca19717` on closed PR #280's branch, and is **not** copied into the repository, because it names detection specifics this work keeps out of every document. This plan states the operative invariants itself (A0); the July sections are cited for depth: the ISPWS client, the duplicate-filing guard, the submission lease, the reconciler, the waiting-state classifier, the failure notification, test-then-production activation. Its phases 1–3 shipped (`ncmecClient.ts`, `ncmecXml.ts`, migration 0097, `ncmecWorker.ts`'s pure functions; PR #293, PR #349). **7b builds its phases 5–7 with the amendments below.** Where the two disagree, this plan wins.
- **A0 — The operative invariants, carried from July.**
  - **Exactly one production report per case** (July must-not-change 7).
  - **Every case is final or in exactly one waiting state**, by one ordered classifier, and every waiting state is visible (July must-not-change 8, `classifyWaitingState`).
  - **One job runs a case's whole sequence**: submit, upload, file details, finish.
  - **The NCMEC report id is persisted before anything is uploaded.**
  - **Recovery resolves an open report before opening another** (A13).
  - **Retries run past 72 hours** (8 attempts; the seeded delays).
  - **A failure is notified once per failure**, and the notification is marked sent only when it was (July N2, N3).
  - **Nothing is filed as a side effect of landing code**: real filing needs the explicit switches (July must-not-change 6).
- **A1 — The backlog audit is retired** (David, 2026-08-07, recorded in `ncmecWorker.ts`). The July plan's backlog-audit cutoff, completion marker, unaudited count and identity-omission approval are not built, and N5's activation preconditions are replaced by A8's. Why it is safe now: the audit existed so a report filed by hand outside the system could not be filed a second time automatically. Since increment 7, a manual filing is recorded on the case (`manually_filed_at`, `manual_report_id`), which is final and never enqueued. `unable to verify: whether any case was ever filed through NCMEC's web form outside the system (the July plan records an earlier registration, 2026-07-23; NCMEC approved the current one 2026-12-02); David knows.` So at activation (A8) David confirms that none of the unfiled cases listed was filed by hand, and records any that was, before the switch.
- **A2 — Capture at preservation is increment 7's**, which writes the report-owed marker, the uploader snapshot and the request context. 7b adds the content's origin (an upload or a generated picture), which the July report mapping reads (§5.7) and increment 7 does not yet write; recovery copies it with the rest.
- **A3 — The admin surface is increment 7's Safety screen, extended.** The July §5.8 contracts are adopted where they still apply: the submission state per case from `classifyWaitingState`, retry, send-to-test, the connectivity check, the guarded config write path, and the resolution endpoints with gaps G6–G9 discharged. The backlog-audit and identity-omission endpoints are not built (A1).
- **A4 — Manual filing starts by taking the case out of automatic handling.** Before filing on NCMEC's web form, the operator takes the case into **manual handling** on the Safety screen. That audited step stops new automatic attempts, and it is refused, with the reason, until any active or uncertain attempt for the case is resolved: a running job, a `/finish` in progress, or an uncertain test attempt. A case already finally submitted is refused outright. The case stays in manual handling until the filing is recorded, which makes it final, or until automation is explicitly resumed, which is audited too. "Record a filing" keeps increment 7's final-state safeguards and is allowed only on a case in manual handling, or on one that is failed or waiting on a person. A manual filing typed for a case NCMEC already holds automatically is the July `resolve-automated-id` situation, handled there.
- **A5 — One finalisation, for every route to a confirmed production filing.** A successful `/finish`, a recovery that learns the report already finished (`5102`), and a resolution endpoint's determination all finish a case through one operation. It sets the status, the confirmation evidence and the retention date together, in one transaction. It records **which time is known**: the filing time when this process saw `/finish` succeed, otherwise the time the filing was confirmed. Retention runs from the filing time plus one year and 30 days. When only a confirmation time is known, it runs from that, which is later than the true filing by at most the recovery window (Q36). The database enforces "finally submitted implies a retention date", as it does for manual filings. The purge treats a case as filed only per A12, and never touches a case whose submission is not final.
- **A6 — One set of recipients.** The July failure notification (N2, `ncmec_notify_failed`) goes to increment 7's recipients: the fixed safety address, the `ncmec_safety_alert_email` setting when set, and the reachable admins with notifications on. N4's purpose (a recipient always exists) is met by the fixed address. Increment 7's daily re-alert covers only cases waiting on a person or failed; a case queued or in flight is not "unfiled" for alerting.
- **A7 — Submission, and its alerts, keep running when the site is idle.** The deployment scales to zero after 15 idle minutes (`replit-platform.md:100`), and both the queue worker and the July reconciler's 5-minute cadence live inside the process. The daily maintenance call (increment 6b) therefore also runs one reconciler pass and works off the due submission jobs, failure notifications and their emails, bounded. Increment 7's `sendEmail` enqueues delivery, so returning from it proves nothing. The drain is what delivers the email. A case the system owes a submission is attempted at least once per daily run until it is final, a failure it produces is delivered by the same run, and the July retry horizon is measured against that floor.
- **A8 — Activation.** In NCMEC's test environment nothing is filed for real, and only an explicit per-case send-to-test submits (July §7 step 3). Production filing needs all of: a complete test filing David has seen on dev (submit, upload, file details, finish, NCMEC's test report id on the Safety screen), which he acknowledges on production's Safety screen, citing that test report id, as an audited action, since production cannot read dev's database; the production secrets set by David in the published deployment; a passing connectivity check against the production host; and David's switch, on the irreversible list, flipped in the July §7 step 5 order. At activation the Safety screen lists every existing unfiled case. David confirms whether any was filed by hand outside the system (A1). One that was is recorded as a manual filing; one that is not a real case is marked not reportable, with a reason. Every other case is filed by the automated path.
- **A9 — Classifier-sourced reporting stays off** (July phase 8 and §5.6): the report builder refuses an unmapped incident type, and only cases that owe a report today are filed. Next, not now.
- **A10 — The July gaps.** G1 (the application role owns the audit ledger) was accepted by David on 2026-11-26 (`decisions.md`, Q20 → 1). G2 and G3 were discharged by 0097's backfill and trigger, and recovery now sets `quarantine_id` explicitly. **G4–G10 are requirements of 7b**, each closed by a test on the PR that introduces it. July §8.4 (ordinary admin, no capability system) stands, with its trigger: a second admin account.
- **A11 — The July must-not-change "no evidence is deleted" is superseded** by Q8 and increment 7's purge, bounded by A5.
- **A12 — One meaning of "filed", for both methods.** A case is filed when it is manually filed (`manually_filed_at`) or finally submitted to production (`/finish` succeeded against the production host). Its filing date is the one that applies, and its NCMEC number is the API-issued `report_id` or the operator-typed `manual_report_id`, shown as which it is. One predicate, defined once beside increment 7's `isUnfiledSql`, serves the screen, the re-alert, retention and the purge. A test submission sets none of it.
- **A13 — Recovery, per failure class.** One job runs the whole sequence (submit, upload, file details, finish): NCMEC deletes an unfinished report and offers no report-status lookup, so a sequence spread across jobs invites a half-built report. The NCMEC report id is persisted on the case before any upload, so the next attempt can tell what happened.
  - **A lost response, a lost database write, a restart or a lost lease after the id is persisted**: the next attempt retracts first. A successful retract, or `5101 Report already retracted` (a retract whose answer was lost), means a clean restart. `5102 Report already finished` means A5's recovered finalisation. `5001 Report does not exist` means a restart (July §5.2.1).
  - **A lost `/submit` response, with no id persisted**: that draft is abandoned. An execution that cannot persist the id never uploads to it or finishes it, and the next execution opens a new draft. NCMEC deletes an unfinished draft at the later of 24 hours after it was opened and one hour after its last change, so an abandoned draft never becomes a filing. The client's "ambiguous, not retryable" verdict for this case is the worker's signal to restart, not to stop for a human.
  - **Ownership.** Production jobs and send-to-test go through the same case-deduplicated queue path: one job at a time per case, fenced by the queue's own lease (`asyncJobs.ts` and `jobFence.ts`, both changed since July). Operator transitions (A4) take the case's row lock and refuse while a job holds the case. No caller-side savepoint machinery: `enqueueJob` already makes one when given a transaction.
  - **An incomplete or uncertain upload**: the attempt fails. The next attempt retracts the open report and restarts from `/submit`.
  - **A refusal NCMEC marks non-retryable, or retries exhausted**: the case becomes failed, with the reason, and alerts (A6). Retry and the manual fallback are offered on the screen.
  - **A failure while retrying** is visible too, not only at the end: from its first failed attempt a case shows "retrying" with the last error, and the daily re-alert includes it.
- **A14 — The test path is the real worker's sequence, marked as a test.** Send-to-test runs the same submit, upload, file-details and finish sequence against NCMEC's test host and writes only the test fields (`test_submitted_at`, `test_report_id`). The case stays unfiled and keeps its one production filing (July §7). The automatic-enqueue refusal in the test environment (`isSubmittable`) stays: in test, nothing submits unless an admin sends a case. The synthetic case of 7b.3 exists only in dev's database, which production never reads (Phase 3: separate databases built from code).
- **A16 — Each automatic upload of evidence is audited before it leaves.** It uses increment 7's transfer-event pattern: an `evidence_transfer_started` row, with a system actor, the case, the destination environment and an attempt id, is committed before the bytes are read. If that write fails, nothing is uploaded. The paired outcome row follows. An attempt interrupted after transmission stays visible as unresolved. The file uploaded is the case's preserved evidence, read in-process and identified by its hash in both the transfer row and NCMEC's upload response.
- **A17 — Only the published app can file for real.** Production ISPWS submission is refused unless the process is the published deployment, in addition to the environment and enabled switches. The dev app cannot reach NCMEC's production host, whatever its configuration or credentials.
- **A15 — Who is reporting.** The report builder requires the registered reporting entity and a reporting contact (`ncmecXml.ts`, `reporter-contact-missing`). The organization is the operator (Q4). The contact's name, email and phone are what David registered with NCMEC. They are read from the deployment's secrets beside the ISPWS credentials and never committed, since they are a person's details.
- **Affected-surface inventory.** *Paths that write a case's filing state*: `git grep -n -e "manuallyFiledAt" -e "submissionStatus:" -e "submission_status =" -- artifacts/api-server/src/lib artifacts/api-server/src/routes`, run at the plan's base and re-run by each increment; today it finds increment 7's `recordFiling`, the purge and the preservation insert. *Readers of "filed"*: the same search plus `isUnfiledSql` / `isPurgeDueSql` in `safetyCases.ts`.
- Now: automated submission against the test environment, then production behind David's switch; status, failure alerts, manual fallback. Next: classifier-sourced reporting; incident-alert aggregation (July §9); bulk tools. Never: a viewer or download of evidence.
- Ceremony: sensitive. Plan review with Astra; the specialist migration review; Codex code review on each increment; Opus.

## Proposed Design

Three increments, one PR each, in this order; each leaves production unable to file until A8.

**7b.1 — The submission machinery, switched off.**
- The July phase 5: the worker (`ncmec_submit`, bulk lane), the reconciler (`ncmec_reconcile`, fast lane, three passes) and the failure notifier (`ncmec_notify_failed`), registered and gated off by `ncmec_submission_enabled = false`, which stays seeded false.
- A2's origin capture at preservation; A12's "filed" predicate, with A5's retention on automated finalization; A4's refusals on "Record a filing"; A6's recipients and re-alert scope, including A13's retrying cases; A7's daily reconcile-and-drain step; A15's reporting identity from secrets.
- Gaps G4, G5 and G10 closed.
- Invariant (July must-not-change 7): exactly one production report per case. Invariant (July must-not-change 8): every case is final or in exactly one waiting state, and every waiting state is visible on the Safety screen.

**7b.2 — The Safety screen runs it.**
- Each case shows its submission state from `classifyWaitingState`, NCMEC's report number when filed, the environment (test or production) and the last error in plain words.
- Actions: retry a failed case; send a case to the test environment; check connectivity; the guarded switches (enable, environment), each refusing an unsafe combination and each audited. Gaps G6–G9 closed.
- The written procedure (`child-safety-procedure.md`) is rewritten for the automated path, with manual filing as its fallback section.

**7b.3 — The test filing, then David's switch.**
- David adds the reporting contact (A15) to the dev Repl's Secrets.
- On the dev app, with the test credentials already in its Secrets: one synthetic case, with a harmless placeholder picture as its evidence, sent to NCMEC's test environment end to end. Recorded: NCMEC's test report id, the uploaded file's id, the case still not counted as filed (a test submission is not a filing).
- Then David publishes, sets the production secrets, and switches production on through the Safety screen (A8). Each is an irreversible-list ask.

## Data Model and Migration Impact

One migration, in 7b.1, numbered from `main` when written.
- On `ncmec_reports`: the CHECK that a manual filing has a retention date gains its automated twin. A row finally submitted to production has a retention date. Expand-safe: no row is `submitted` today.
- The audit vocabulary gains the actions the July resolution endpoints record (G7), plus taking a case into manual handling, resuming automation and acknowledging the test filing, in the form PostgreSQL prints back.
- A case's manual-handling marker and whether its filing time is known (A4, A5): nullable columns, expand-safe.
- No backfill. Row states the code must handle, beyond increment 7's: queued / leased / submitted-awaiting-finish / finished / failed-unalerted / failed-alerted / test-submitted / test-uncertain.
- The vestigial 0097 backlog-audit columns and config keys stay, unused; removing them is a contract migration for later.

## Admin/User UX Impact

- **Safety screen.** Per case, one state in words: queued, sending, retrying (the last error), filed with NCMEC (number, date, and whether NCMEC issued it or it was typed), failed (why, with Retry or Take into manual handling), in manual handling (Record a filing, or Resume automatic), waiting on you (why), or sent to the test environment (test number; still unfiled). Aggregate counts per state. A switch panel: environment and enabled, with the last connectivity result and the reason any switch is refused.
- **Uploader.** Unchanged.

## Security, Permissions, and Validation

- Admin only, server-side; every mutation audited with the acting admin (July §5.4, §5.8.1).
- ISPWS credentials are read only from the deployment's secrets, never logged, never in a response. Evidence goes to NCMEC only as the `/upload` request body, read in-process; there is no URL to it.
- The production switch refuses unless A8's conditions hold, and is an irreversible-list action for the agent: no agent flips it.

## Testing Plan

- **`ci`:** the July §6 suites for the worker, reconciler and notifier, against a fake ISPWS (the committed fixtures); exactly one production report per case across retry, crash and lease-loss interleavings, including a lost `/submit` response with no id and a lost retract answer (`5101`); the dev process refuses production ISPWS; an upload is never sent without its transfer row, and an interrupted one stays unresolved; manual handling refused while a job holds the case, and automation refused while the case is in manual handling; recovered finalisation (`5102`) sets retention from the confirmation time; a failure produced in the daily run is delivered by the same run; a test submission never makes a case final;  an automated filing sets retention and the purge never selects a non-final case; the daily run attempts a due submission; every non-final case classifies to exactly one state; G4–G10 each by a test.
- **`scripted` (browser, local stack, fake ISPWS):** the Safety screen's states and actions, and no response carrying an evidence path or a credential.
- **7b.3's test filing** is a submission to NCMEC's test system: a mutation, not a read-only `live` check. It is run by me on dev and recorded on the PR, with David watching the Safety screen.
- **UAT (David):** the test filing on the Safety screen; a failed case alerting him, taking it into manual handling and recording his filing of it; the switch panel refusing production before the test filing.

## Implementation Steps

7b.1 → 7b.2 → 7b.3, each: branch from `main`, build, `/simplify`, PR with this plan's oracle, the specialist migration review where it has a migration, Codex review under the standard loop, merge, sync, post-merge checks. David's actions: watch the test filing; publish; set the production secrets; switch production on.

## Risks and Mitigations

- **A duplicate federal report.** The July duplicate guard and lease (§5.2.1, §5.2.2) and A4's manual refusals. A test proves it across interleavings.
- **A silent case.** The July invariant 8 classifier, A6's re-alert and A7's daily floor.
- **NCMEC's test environment differs from production.** The connectivity check against the production host comes before the switch (A8).
- **The July plan's remaining edge semantics** (its §10). These are named requirements per increment, closed by tests, not by prose.

## Questions for David

- **Q36 — Evidence clock after a recovered filing.** If NCMEC finished a report but we cannot recover its filing time, may the one-year-and-30-days retention period start when we confirm completion? (1) Yes: evidence is kept longer than Q8 by the delay in confirming the filing; that delay has no guaranteed maximum if NCMEC's service stays unavailable or resolution needs David. (2) No: then a different starting point must be chosen (for example, when the sending attempt began), which would be a separate relaxation of Q8 that can delete evidence before Q8's period ends. *Recommendation: 1, to avoid deleting evidence early. Astra recommends the same.* **Answered by David 2026-12-02: 1.**

## Definition of Done

- A synthetic case filed end to end in NCMEC's test environment, visible on the Safety screen, and David has seen it.
- Manual filing works as the fallback and is refused wherever it could duplicate.
- Production filing is switched on by David, or recorded as outstanding against readiness row 7.
- `legal-safety-moderation.md` and the procedure describe the automated path.
