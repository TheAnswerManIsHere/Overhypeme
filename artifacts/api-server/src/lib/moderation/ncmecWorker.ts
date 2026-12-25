/**
 * NCMEC submission eligibility and waiting-state classification — phase 3 of the
 * CyberTipline plan.
 *
 * Two pure functions, no persistence, no config reads, no callers yet. Phase 5 adds the
 * worker and reconciler to this module; phase 6 adds the admin surface that renders the
 * counts. Both functions are deliberately total over their stated domain and take every
 * input explicitly, because both are about to be shared by four call sites that must not
 * be allowed to drift:
 *
 *   `isSubmittable`         — the initial enqueue in `quarantine.ts`, the reconciler,
 *                             the admin retry endpoint, and the worker's own recheck
 *                             inside the lease transaction.
 *   `classifyWaitingState`  — the `/admin/safety` table, its global counts, and the
 *                             tests that assert those counts are exhaustive and disjoint.
 *
 * **Neither function reads config itself, and that is the point.** The worker's recheck
 * and the `/finish` recheck must both use *authoritative, uncached* config reads that
 * bypass `adminConfig.ts`'s 60-second process-local cache; the admin surface's counts may
 * use the cached path. Taking the tuple as a parameter keeps that decision at the call
 * site, where the caller knows which read it performed, instead of burying a cache policy
 * inside a predicate.
 *
 * **The plan's backlog-audit ceremony is gone (David, 2026-08-07).** The plan predates
 * the decision that pre-activation rows need no review pipeline: the platform has never
 * been live, so every `ncmec_reports` / `quarantined_overhypes` row in the database today is
 * a test artifact, not evidence — there is no backlog, only leftovers. The activation
 * runbook deletes them before the switch is thrown; nothing ships tooling to audit,
 * disposition, or individually release them. Consequently there is no
 * `ncmec_backlog_audit_cutoff` in the config tuple, no `unaudited_backlog` refusal or
 * waiting state, and the 0097 columns and config keys that served the ceremony
 * (`backlog_audited_at`, `backlog_audit_note`, `identity_omission_approved_at`, the two
 * cutoff keys) are vestigial pending a cleanup migration. Do not reintroduce the branch:
 * a row predating activation is deleted, not classified.
 *
 * **Superseded in part by A8 (plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md, approved
 * 2026-12-02):** at activation David reviews every unfiled case on the Safety screen, and
 * one that is not a real case is marked not reportable with a reason
 * (`safetyFiling.markNotReportable`, undone by `reopenCase`). There is still no audit
 * ceremony, cutoff or waiting state; the classifier is unchanged.
 *
 * The module also lands `NCMEC_SEQUENCE_DEADLINE_MS` and the test that guards its coupling
 * to the queue's reclaim cutoff — the plan's known gap G11, **partially discharged**: the
 * inequality this module owns (the constant vs. `RECOVER_STUCK_CUTOFF_MIN`) is enforced,
 * but it is necessary, not sufficient. See {@link NCMEC_SEQUENCE_DEADLINE_MS} and G15
 * below. G5 is discharged by {@link NcmecRefusalClass}.
 *
 * **Two gaps found in PR #349 review, tracked for the phases that create the exposure —
 * neither is reachable today, because this module has zero callers.**
 *
 * - **G14 (phase 4/5).** `isIdentityUnresolved` infers "identity was never captured" from
 *   `userId !== null` alone. But `ncmec_reports.user_id` has `onDelete: "set null"`
 *   (`schema/moderation.ts`), and the existing account hard-delete admin action
 *   (`routes/admin.ts`, unrelated to NCMEC) runs `db.delete(usersTable)`. So an admin
 *   hard-deleting the uploader of a row correctly parked as `identity_unresolved` — a
 *   capture defect, snapshot missing, account attached — silently cascades `user_id` to
 *   `null`, and the row reads as "anonymous by design" instead of "identity was lost."
 *   `isSubmittable` would then accept it, filing with the uploader omitted and nobody
 *   having approved that. The fix needs an immutable fact captured once at quarantine time
 *   — "an uploader existed" — that survives the live FK's cascade; phase 4 is where
 *   quarantine-time provenance capture lands, and phase 5's worker is the first thing that
 *   could actually reach this predicate with an enqueued row. Until then it is inert: no
 *   caller, no exposure.
 * - **G15 (phase 5).** `asyncJobsTick` (`lib/asyncJobs.ts`) stamps up to 10 claimed rows
 *   `processing` in one transaction *before* dispatching any of them; `mapWithConcurrency`
 *   then runs only `ASYNC_JOBS_MAX_CONCURRENCY` (default 3) at a time. A row claimed late
 *   in a batch can sit `processing` for real minutes before its own ISPWS sequence even
 *   starts, and `NCMEC_SEQUENCE_DEADLINE_MS`'s test only bounds *that* sequence against
 *   `RECOVER_STUCK_CUTOFF_MIN` — it says nothing about the queueing delay before it. Under
 *   today's defaults the total stays well inside the 30-minute cutoff, but the invariant as
 *   written can pass while the mid-sequence reclaim race it exists to prevent is still
 *   open. Phase 5's worker must bound elapsed time since *claim*, not since *handler
 *   start* — by refreshing/fencing the lease immediately before the ISPWS sequence, or by
 *   deriving the deadline from remaining time rather than a fixed constant.
 *
 * @purpose Pure NCMEC submission-eligibility (isSubmittable) and waiting-state (classifyWaitingState) functions and the sequence deadline; the worker and reconciler in ncmecSubmission.ts and the manual path in safetyCases.ts call them.
 * @subsystem legal-safety
 */

import { IN_FLIGHT_JOB_STATUSES } from "@workspace/db";
import type { AsyncJobStatus, NcmecReport, NcmecSubmissionStatus } from "@workspace/db";
import { NCMEC_FINAL_STATUSES } from "@workspace/db";

import type { NcmecEnvironment } from "./ncmecClient.js";

// ─── The authoritative configuration tuple ──────────────────────────────────

/** The configuration both functions judge a row against. */
export interface NcmecEligibilityConfig {
  /** `ncmec_submission_enabled` — the master switch. */
  submissionEnabled: boolean;
  /** `ncmec_ispws_environment` — `test` reaches exttest, where nothing is really filed. */
  environment: NcmecEnvironment;
}

// ─── isSubmittable ──────────────────────────────────────────────────────────

/**
 * Why a refusal matters, which is a different question from why it happened.
 *
 * - `reversible` — the row is **not** finalized. It keeps its place, keeps its
 *   waiting-state count, and resumes the moment the blocker clears. The worker returns
 *   success and makes no ISPWS call.
 * - `terminal` — the row is **already** in a final status. Nobody is waiting on anything
 *   and there is nothing to record.
 *
 * **A refusal never *makes* a row final, and that is the plan's known gap G5 discharged.**
 * An earlier form of this design classed the unresolved-identity refusal as terminal,
 * which contradicted invariant 8: a snapshot-less row is precisely one being parked for a
 * human, with its own count. Classed terminal, phase 5's worker would have finalized it
 * `failed` — an alert fired for a report that was never in trouble. It is reversible.
 *
 * So the two classes answer one question cleanly — *does this row still have a future?*
 * `terminal` is reserved for rows whose future is already spent, which means **phase 5's
 * worker must treat a terminal refusal as "nothing to do", never as a failure to record.**
 * Genuine failure finalization belongs to the ISPWS error paths, which are the only things
 * that should ever write `failed`.
 */
export type NcmecRefusalClass = "reversible" | "terminal";

/** Stable machine identifiers for each refusal. Callers branch on these, never on prose. */
export type NcmecRefusalCode =
  | "submission_disabled"
  | "environment_not_production"
  | "already_submitted"
  | "filed_manually"
  | "not_reportable"
  | "already_failed"
  | "identity_unresolved"
  | "manual_handling";

export interface NcmecRefusal {
  class: NcmecRefusalClass;
  code: NcmecRefusalCode;
  /** Operator-facing prose. The admin surface shows this; nothing branches on it. */
  reason: string;
}

export type NcmecSubmittability =
  | { submittable: true }
  | { submittable: false; refusal: NcmecRefusal };

function reversible(code: NcmecRefusalCode, reason: string): NcmecSubmittability {
  return { submittable: false, refusal: { class: "reversible", code, reason } };
}

type NcmecFinalStatus = (typeof NCMEC_FINAL_STATUSES)[number];

const FINAL_STATUSES = new Set<string>(NCMEC_FINAL_STATUSES);

function isFinalStatus(status: NcmecSubmissionStatus): status is NcmecFinalStatus {
  return FINAL_STATUSES.has(status);
}

/** The row fields eligibility is decided from. A real `NcmecReport` satisfies this. */
export type NcmecEligibilityRow = Pick<
  NcmecReport,
  "submissionStatus" | "reporterSnapshot" | "userId"
> & {
  /**
   * Set when an operator took the case out of automatic handling to file it by
   * hand (increment 7b, A4). Optional only so the phase-3 fixtures that predate
   * it still type-check; a real row always carries it.
   */
  manualHandlingSince?: Date | null;
};

/**
 * One refusal per final status, keyed by the schema's own vocabulary so a status added
 * without a refusal is a compile error rather than a row that silently passes the gate.
 */
const FINAL_STATUS_REFUSALS: Record<
  (typeof NCMEC_FINAL_STATUSES)[number],
  { code: NcmecRefusalCode; reason: string }
> = {
  submitted: {
    code: "already_submitted",
    reason: "This report has already been filed with the CyberTipline.",
  },
  filed_manually: {
    code: "filed_manually",
    reason: "This report was filed by hand. Reopen it first if it needs to be filed again.",
  },
  not_reportable: {
    code: "not_reportable",
    reason:
      "An operator decided this row is not reportable. Reopen it first if that decision was wrong.",
  },
  failed: {
    code: "already_failed",
    reason:
      "This report is in a terminal failed state. Retrying it returns it to pending first; it is not submittable while still marked failed.",
  },
};

/**
 * Whether this row may be submitted right now, under this configuration.
 *
 * **The master switch belongs here rather than in each caller.** It does already live in
 * the reconciler's own query, which is exactly the duplication this extraction exists to
 * end — and leaving it to the callers opens a real hole during the rollout: between
 * setting the environment to `production` and re-enabling submission, a fresh hit would
 * otherwise pass, get a job, and contradict the design's claim that disabled rows have no
 * job at all.
 *
 * **No ordering here is load-bearing for safety, because no refusal finalizes a row.** The
 * order is chosen for legibility instead: it mirrors `classifyWaitingState`'s branches, so
 * a row refused as `identity_unresolved` is the same row the admin table counts under
 * `identity_unresolved`.
 *
 * A `failed` row is refused terminally, which is deliberate and constrains phase 6: the
 * admin retry endpoint must apply its reset to `pending` **before** evaluating this
 * function, inside the same transaction. Evaluating first and resetting second would make
 * retry impossible on exactly the rows it exists for. The reconciler, by contrast, relies
 * on this refusal — a `failed` row must never be re-submitted automatically; its repair
 * pass re-enqueues the *notification*, not the submission.
 */
export function isSubmittable(
  row: NcmecEligibilityRow,
  config: NcmecEligibilityConfig,
): NcmecSubmittability {
  // Already resolved — outside the waiting-state classifier's domain entirely.
  if (isFinalStatus(row.submissionStatus)) {
    const { code, reason } = FINAL_STATUS_REFUSALS[row.submissionStatus];
    return { submittable: false, refusal: { class: "terminal", code, reason } };
  }

  // The three reversible blockers, in the same order `classifyWaitingState` takes them,
  // so the refusal an operator reads on a retry and the waiting state they see in the
  // table are two views of one answer rather than two answers.
  // Taken out of automatic handling by an operator (7b, A4): the most specific
  // blocker of all, since it is a person's explicit decision about this case.
  if (row.manualHandlingSince != null) {
    return reversible(
      "manual_handling",
      "An operator took this case out of automatic handling to file it by hand. Record the filing, or resume automatic handling.",
    );
  }

  if (isIdentityUnresolved(row)) {
    return reversible(
      "identity_unresolved",
      "This row has an account attached but no uploader snapshot, which means identity capture failed at quarantine time. Fix the capture defect; file this row manually or mark it not reportable — it will not be filed automatically with the uploader silently omitted.",
    );
  }

  if (!config.submissionEnabled) {
    return reversible(
      "submission_disabled",
      "CyberTipline submission is switched off. Nothing is filed while it stays off, and this row keeps its place.",
    );
  }

  if (config.environment !== "production") {
    return reversible(
      "environment_not_production",
      "The ISPWS environment is set to test. Reports are only filed from production; this row keeps its place until the environment is switched.",
    );
  }

  return { submittable: true };
}

// ─── The shared row predicate ───────────────────────────────────────────────

/**
 * `reporter_snapshot IS NULL AND user_id IS NOT NULL` — the capture-defect guard.
 *
 * The snapshot is written once, at quarantine time, and never re-derived; a row that has
 * an account attached but no snapshot means a call site failed to capture identity when
 * it could have. Filing that row automatically would send a federal report with the
 * uploader silently omitted — visibly incomplete is recoverable, silently incomplete is
 * not — so the row parks in its own waiting-state count until an operator either files it
 * manually or marks it not reportable, and the capture bug gets fixed.
 *
 * This is deliberately **not** a legacy-row mechanism. The plan's backlog-audit ceremony
 * (cutoff-scoped legacy review, `identity_omission_approved_at` release stamps) was
 * dropped on 2026-08-07: pre-activation rows are test artifacts that the activation
 * runbook deletes, so the only way a row can reach this state is a defect in live code —
 * which is exactly when auto-filing must not proceed. The vestigial approval column is
 * not consulted; a snapshot-less row has no automatic release path by design.
 *
 * An anonymous row (`user_id IS NULL`) does not match: there is no identity to capture,
 * and honest omission is the correct filing for it.
 *
 * **Known gap G14 (tracked, not fixed here — see the module header).** `user_id` is a live
 * FK with `onDelete: "set null"`, so an unrelated admin action (account hard-delete)
 * cascades a parked row's `user_id` to `null` and this predicate can no longer tell "never
 * had an uploader" from "had one, now erased" — the row would then read as honestly
 * anonymous and become submittable. Inert today: nothing calls this function in
 * production. Needs an immutable snapshot-time fact that survives the cascade; phase 4
 * (provenance capture) is the natural place to add it.
 */
export function isIdentityUnresolved(
  row: Pick<NcmecEligibilityRow, "reporterSnapshot" | "userId">,
): boolean {
  return row.reporterSnapshot === null && row.userId !== null;
}

// ─── classifyWaitingState ───────────────────────────────────────────────────

/**
 * The branches of one ordered classifier, in evaluation order.
 *
 * Branches 1–5 are things awaiting a person. Branch 6 is a short-lived transitional state
 * the reconciler drains. Branch 7 is not waiting on anybody at all — it is active work,
 * and `/admin/safety` renders it as such.
 */
export const NCMEC_WAITING_STATES = [
  "manual_handling",
  "identity_unresolved",
  "test_attempt_uncertain",
  "submission_disabled",
  "test_mode_not_submitted",
  "test_mode_submitted",
  "awaiting_reconciliation",
  "in_flight",
] as const;

export type NcmecWaitingState = (typeof NCMEC_WAITING_STATES)[number];

/** The states in which the row is not progressing without somebody doing something. */
export const NCMEC_WAITING_ON_A_PERSON = [
  "manual_handling",
  "identity_unresolved",
  "test_attempt_uncertain",
  "submission_disabled",
  "test_mode_not_submitted",
  "test_mode_submitted",
] as const satisfies readonly NcmecWaitingState[];

/** Async-job statuses from which a job may still run. Anything else has stopped. */
const NON_TERMINAL_JOB_STATUSES = new Set<AsyncJobStatus>(IN_FLIGHT_JOB_STATUSES);

/** The single field of the row's `ncmec_submit` job that the classification depends on. */
export interface NcmecSubmitJobState {
  status: AsyncJobStatus;
}

export type NcmecWaitingStateRow = NcmecEligibilityRow &
  Pick<NcmecReport, "testSubmissionStartedAt" | "testReportId" | "testSubmittedAt">;

/**
 * Which one thing a non-final report row is waiting on.
 *
 * **One function, returning exactly one label, taking the first matching branch.** A row
 * genuinely satisfies several conditions at once — a disabled deployment sits in the
 * default `test` environment, so every waiting row matches both "submission disabled" and
 * a test-mode branch. Evaluating the conditions independently and counting each would
 * double-count rows and make "every non-final row appears in exactly one count"
 * unsatisfiable. Three implementations of overlapping predicates would drift, and the
 * drift would be invisible: the counts would still add up to something.
 *
 * **The order runs from the most specific blocker the operator must personally resolve to
 * the most general state of the deployment.** The per-row blocker outranks the global
 * switches because turning submission on does not release it — telling an operator a row
 * is "waiting on activation" when it is really waiting on a capture defect being dealt
 * with is the specific misdirection this ordering prevents. Branch 2 sits above both
 * test-mode branches for the same reason: a crashed `send-to-test` is waiting on portal
 * inspection, not on another `send-to-test`, and reporting it as the latter invites
 * exactly the blind re-submission the admin surface must not encourage.
 *
 * **`job` is a parameter because the row alone cannot distinguish branches 6 and 7.** The
 * tempting simplification — an `in_flight` fallback computed from the row — is total but
 * factually wrong: an eligible row whose job is missing (just released by a config change
 * and not yet swept, or stranded by queue loss) would be reported as queued or running,
 * which is precisely the condition the reconciler exists to detect, displayed as though
 * the system were already working on it. Pass the row's non-terminal `ncmec_submit` job,
 * or `null` if it has none; a terminal job is treated as no job.
 *
 * @throws if `row` is in a final status. Final rows are resolved and nobody is waiting on
 * anything, so they have no waiting state — the caller's query is expected to have
 * excluded them. Silently returning a sentinel would let a final row vanish from counts
 * that are supposed to be exhaustive, which is the failure mode that looks like success
 * from every surface.
 */
export function classifyWaitingState(
  row: NcmecWaitingStateRow,
  job: NcmecSubmitJobState | null,
  config: NcmecEligibilityConfig,
): NcmecWaitingState {
  if (isFinalStatus(row.submissionStatus)) {
    throw new Error(
      `classifyWaitingState received a final row (submissionStatus=${row.submissionStatus}); ` +
        "only pending and in_progress rows have a waiting state",
    );
  }

  // 0. Waiting on an operator filing it by hand (7b, A4).
  if (row.manualHandlingSince != null) return "manual_handling";

  // 1. Waiting on an operator dealing with a row whose identity capture failed.
  if (isIdentityUnresolved(row)) return "identity_unresolved";

  // 2. Waiting on portal inspection: exttest may hold a submission whose id was lost.
  //    Only once the attempt has stopped: while its job runs, the id may still arrive.
  const jobIsLive = job !== null && NON_TERMINAL_JOB_STATUSES.has(job.status);
  if (row.testSubmissionStartedAt !== null && row.testReportId === null && !jobIsLive) {
    return "test_attempt_uncertain";
  }

  // 3. Waiting on the operator turning submission on.
  if (!config.submissionEnabled) return "submission_disabled";

  // 4/5. Waiting on the production transition — a test submission is not a filing.
  if (config.environment !== "production") {
    return row.testSubmittedAt === null ? "test_mode_not_submitted" : "test_mode_submitted";
  }

  // 6/7. Eligible. Either the reconciler owes it a job, or one already exists.
  //
  // Reaching here means every branch above declined, which is exactly the complement of
  // `isSubmittable`'s refusals over a non-final row — so an eligible row can never be
  // reported as waiting on a person, and a row waiting on a person can never be counted as
  // active work. That correspondence is a property of this ordering, not a coincidence,
  // and the tests assert it rather than restating the branches.
  return jobIsLive ? "in_flight" : "awaiting_reconciliation";
}

// ─── The ISPWS sequence deadline (known gap G11) ────────────────────────────

/**
 * How long the whole `/submit` → `/upload` → `/fileinfo` → `/finish` sequence may run
 * inside one job execution before the worker aborts it.
 *
 * **This is not derived from the queue's reclaim cutoff, and it must not be.** Three
 * minutes is an ISPWS-facing timeout, chosen for how long NCMEC's endpoints may reasonably
 * take; the queue's `RECOVER_STUCK_CUTOFF_MIN` is an unrelated backstop that happens to
 * bound it. Computing one from the other would make an NCMEC timeout move whenever the
 * queue is retuned, which is a worse coupling than the one G11 is about.
 *
 * What G11 requires is that the *inequality* stop being an unwritten assumption. The
 * deadline is only safe while it stays **strictly below** the reclaim cutoff: if the queue
 * could reclaim a row mid-sequence, two workers could run the same sequence and file the
 * same report twice. That cutoff has already moved once (10 → 30 by PR #283) and is slated
 * to stop being load-bearing when async-queue Phase 3a lands fenced finalizes, so a future
 * *lowering* is entirely plausible and nothing today would notice.
 *
 * `moderation.ncmecWorker.test.ts` therefore asserts the inequality against the imported
 * constant. Lowering `RECOVER_STUCK_CUTOFF_MIN` below this deadline fails CI with the
 * reason attached, which is what G11 asks for and what a comment alone could not do.
 *
 * **This inequality is necessary but not sufficient — known gap G15 (tracked, not fixed
 * here — see the module header).** `asyncJobsTick` stamps a whole claimed batch (up to 10
 * rows) `processing` before `mapWithConcurrency` dispatches any of them at
 * `ASYNC_JOBS_MAX_CONCURRENCY` (default 3) and a row claimed late in the batch can queue
 * for real minutes before its own sequence starts — time this constant does not account
 * for. Today's defaults keep the total comfortably inside `RECOVER_STUCK_CUTOFF_MIN`, but
 * nothing enforces that margin. Phase 5's worker must bound elapsed time since *claim*, not
 * since *handler start*.
 */
export const NCMEC_SEQUENCE_DEADLINE_MS = 3 * 60_000;
