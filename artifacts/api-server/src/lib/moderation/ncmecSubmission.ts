/**
 * @purpose Automated filing with NCMEC's CyberTipline (launch Phase 14, increment 7b.1; plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md): the `ncmec_submit` worker that runs one case's whole submit, upload, file-details, finish sequence; the one finalisation of a filed case; the failure record and its alert; and the reconciler that keeps every case moving. Switched off until David turns it on (`ncmec_submission_enabled`, seeded false), and real filing only from the published app.
 * @subsystem legal-safety
 *
 * The design is the July plan's (PLAN_NCMEC_CYBERTIPLINE_SUBMISSION.md, at
 * commit ca19717), finished and amended by the 7b plan. Its invariants (A0):
 *
 * - **Exactly one production report per case.** One live job per case (the
 *   queue's dedupe key, `ncmecJobs.submitDedupeKey`), fenced by the queue's own
 *   renewable lease (`jobFence.ts`). NCMEC's report id is persisted before
 *   anything is uploaded; the next attempt retracts an open report before
 *   opening another (A13), and a report NCMEC says is already finished (5102)
 *   is recorded as filed, never filed again.
 * - **One job runs a case's whole sequence**: NCMEC deletes an unfinished
 *   report and has no report-status lookup.
 * - **A failure is notified once per failure**: the failed status, its audit
 *   row, the alert emails and the alert stamp commit in one transaction, and
 *   the reconciler alerts any failed case left unstamped.
 * - **Nothing is filed as a side effect of landing code**: automatic filing
 *   needs the switch on, the production environment, and the published app.
 *
 * Two departures from the July plan's shape, same behaviour (decisions taken
 * on my recommendation, recorded on the PR):
 *
 * - The failure alert is enqueued as email jobs inside the failure's own
 *   transaction (the email queue is durable and retries), instead of a
 *   separate `ncmec_notify_failed` queue whose only job was to enqueue them.
 * - The reconciler runs on its own in-process timer and in the daily run,
 *   instead of as an `ncmec_reconcile` queue in the fast lane: it is pure SQL,
 *   and a timer outside every lane cannot be starved by any lane (July N8's
 *   purpose).
 */
import { createHash, randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import {
  asyncJobsTable,
  ncmecReportsTable,
  ncmecSafetyAuditLogTable,
  type NcmecReport,
} from "@workspace/db/schema";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  asyncJobsTick,
  countClaimableJobs,
  enqueueJob,
  registerJobHandler,
  terminalFailure,
  type ClaimedJobRow,
  type HandlerResult,
} from "../asyncJobs";
import { isPublishedDeployment } from "../env";
import { assertJobOwnership, fencedTransaction, JobOwnershipLostError } from "../jobFence";
import { logger } from "../logger";
import { scheduleRecurringTask } from "../taskScheduler";
import { NCMEC_RESPONSE_CODES, NcmecClient, ncmecBaseUrlFor, type NcmecCallErr, type NcmecEnvironment } from "./ncmecClient";
import {
  NCMEC_SUBMIT_MAX_ATTEMPTS,
  NCMEC_SUBMIT_QUEUE,
  NCMEC_SUBMIT_RETRY_DELAYS_MS,
  hasLiveSubmitJobSql,
  readSubmissionConfig,
  submissionTestContext,
  submitDedupeKey,
} from "./ncmecJobs";
import { openFromStorage } from "./evidenceTransfer";
import { buildFileDetailsXml, buildReportXml, NcmecMappingError, type NcmecEspIdentity, type NcmecReporterSnapshot } from "./ncmecXml";
import { isIdentityUnresolved, isSubmittable, type NcmecEligibilityConfig } from "./ncmecWorker";
import { caseAlertRecipients, EVIDENCE_RETENTION_AFTER_FILING, recoverMissingCaseRows, safetyScreenUrl, sendSafetyEmails } from "./safetyCases";

// ─── Configuration ──────────────────────────────────────────────────────────

/** The registered reporting entity (the operator, Q4). Public: it is on the legal pages. */
export const NCMEC_REPORTING_ORGANIZATION = "Availeron Consulting, Inc.";

/**
 * Who is reporting (A15). The contact is the person David registered with
 * NCMEC; their details are read from the deployment's secrets beside the ISPWS
 * credentials and never committed. Null when the contact's email is not set,
 * which the report builder refuses (`reporter-contact-missing`).
 */
export function readReportingIdentity(env: NodeJS.ProcessEnv = process.env): NcmecEspIdentity | null {
  const email = env["NCMEC_REPORTING_CONTACT_EMAIL"]?.trim();
  if (!email) return null;
  return {
    organizationName: NCMEC_REPORTING_ORGANIZATION,
    contactEmail: email,
    contactFirstName: env["NCMEC_REPORTING_CONTACT_FIRST_NAME"]?.trim() || null,
    contactLastName: env["NCMEC_REPORTING_CONTACT_LAST_NAME"]?.trim() || null,
  };
}

/** Why this process may not talk to NCMEC's production host, or null when it may (A17). */
export function productionRefusal(env: NodeJS.ProcessEnv = process.env): string | null {
  return isPublishedDeployment(env) ? null : "Real filing runs only in the published app; this process is not it.";
}

// ─── Seams (replaced in tests) ──────────────────────────────────────────────

export interface EvidenceBytes {
  bytes: Buffer;
  contentType: string;
}

export interface SubmissionDeps {
  /** A client for one NCMEC host. Production is refused here when `productionRefusal` says so. */
  client(environment: NcmecEnvironment): NcmecClient;
  /** Reads a case's preserved evidence, in-process. Never a URL. */
  readEvidence(evidenceUri: string): Promise<EvidenceBytes>;
  /** The deployment's environment, for A15 and A17. */
  env: NodeJS.ProcessEnv;
}

/** The case's preserved bytes, through the same opener as the operator's transfer. */
async function readEvidenceFromStorage(evidenceUri: string): Promise<EvidenceBytes> {
  const { stream, contentType } = await openFromStorage(evidenceUri);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return { bytes: Buffer.concat(chunks), contentType: contentType ?? "application/octet-stream" };
}

const DEFAULT_DEPS: SubmissionDeps = {
  client: (environment) => new NcmecClient({ baseUrl: ncmecBaseUrlFor(environment) }),
  readEvidence: readEvidenceFromStorage,
  env: process.env,
};

/** The seams in force: a test context's own, else the real ones. */
function deps(): SubmissionDeps {
  return (submissionTestContext()?.deps as SubmissionDeps | undefined) ?? DEFAULT_DEPS;
}

/** Replace the seams within the current test context (`runInSubmissionTestContext`); no argument restores them. */
export function _setSubmissionDepsForTests(override?: Partial<SubmissionDeps>): void {
  const ctx = submissionTestContext();
  if (!ctx) throw new Error("_setSubmissionDepsForTests outside runInSubmissionTestContext");
  ctx.deps = override ? { ...DEFAULT_DEPS, ...override } : undefined;
}

/**
 * The one place a client is made. A production client is refused unless this
 * process is the published app (A17), whatever the configuration or the
 * credentials say.
 */
export function clientFor(environment: NcmecEnvironment): NcmecClient {
  if (environment === "production") {
    const refusal = productionRefusal(deps().env);
    if (refusal) throw new ProductionRefusedError(refusal);
  }
  return deps().client(environment);
}

export class ProductionRefusedError extends Error {}

// ─── Enqueue ────────────────────────────────────────────────────────────────

export type SubmissionMode = "production" | "test";

export interface NcmecSubmitPayload {
  caseId: number;
  mode: SubmissionMode;
  /** A test send's attempt and who asked for it (7b.2, July G8): its `send_to_test_started` and `_completed` audit rows share the attempt id. */
  testSend?: TestSendAudit;
}

export interface TestSendAudit {
  attemptId: string;
  actorUserId: string | null;
  actorLabel: string;
}

/**
 * Queue a case's submission. Deduplicated per case across both modes, so it
 * returns the live job when one exists (A13). A test send gets one attempt:
 * an operator asked for it and sees its outcome; a production filing gets the
 * full retry budget.
 */
export async function enqueueSubmission(caseId: number, mode: SubmissionMode, tx?: Parameters<typeof enqueueJob>[1], testSend?: TestSendAudit) {
  return enqueueJob(
    {
      queue: NCMEC_SUBMIT_QUEUE,
      payload: { caseId, mode, ...(testSend ? { testSend } : {}) } satisfies NcmecSubmitPayload as unknown as Record<string, unknown>,
      dedupeKey: submitDedupeKey(caseId),
      maxAttempts: mode === "production" ? NCMEC_SUBMIT_MAX_ATTEMPTS : 1,
    },
    tx,
  );
}

// ─── Row predicates ─────────────────────────────────────────────────────────

const NONFINAL = ["pending", "in_progress"] as const;
const isNonFinal = inArray(ncmecReportsTable.submissionStatus, [...NONFINAL]);
const isNonFinalOrFailed = inArray(ncmecReportsTable.submissionStatus, [...NONFINAL, "failed"]);
const notInManualHandling = isNull(ncmecReportsTable.manualHandlingSince);
const SYSTEM_ACTOR = "system:ncmec-submit";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// ─── Finalisation (A5) ──────────────────────────────────────────────────────

/**
 * The one finalisation of a case NCMEC holds as finished (A5): status, NCMEC's
 * report id, the filing time and what that time is, and the retention date
 * (filing + one year and 30 days, Q8), together, with its audit row.
 *
 * `basis` is `finish` when this process saw `/finish` succeed, so now is the
 * filing time; `confirmed` when a later attempt learned NCMEC had already
 * finished it (5102) and the true moment was lost, so now is the confirmation
 * time and retention runs from it (Q36: 1).
 *
 * Deliberately not fenced by the job's lease: it records a fact NCMEC already
 * holds, so a run that lost its claim after `/finish` succeeded still writes
 * the true filing time. It is guarded by the row instead (non-final or
 * failed, same NCMEC id), so a second writer finds nothing to do. Returns
 * whether it wrote. `outer` is an operator settlement's own transaction, so
 * its determination commits with the finalisation or not at all (7b.2).
 */
export async function finaliseFiled(caseId: number, ncmecReportId: string, basis: "finish" | "confirmed", actorLabel = SYSTEM_ACTOR, outer?: Tx): Promise<boolean> {
  const run = (fn: (tx: Tx) => Promise<boolean>) => (outer ? fn(outer) : db.transaction(fn));
  return run(async (tx) => {
    const [row] = await tx
      .update(ncmecReportsTable)
      .set({
        submissionStatus: "submitted",
        reportId: ncmecReportId,
        submittedAt: sql`now()`,
        finishedAt: sql`now()`,
        filingTimeBasis: basis,
        evidenceRetentionUntil: sql`now() + ${EVIDENCE_RETENTION_AFTER_FILING}::interval`,
        finishStartedAt: null,
        submissionEnvironment: "production",
      })
      // A failed case holding this same id too: its attempts stopped with the
      // report's outcome unsettled, and this is that outcome settled (F1).
      .where(and(eq(ncmecReportsTable.id, caseId), isNonFinalOrFailed, eq(ncmecReportsTable.reportId, ncmecReportId)))
      .returning({ finishedAt: ncmecReportsTable.finishedAt, evidenceRetentionUntil: ncmecReportsTable.evidenceRetentionUntil });
    if (!row) return false;
    await tx.insert(ncmecSafetyAuditLogTable).values({
      reportId: caseId,
      actorUserId: null,
      actorLabel,
      action: "submission_finished",
      reason: basis === "finish" ? "NCMEC accepted the finished report" : "a later attempt found NCMEC had already finished the report",
      afterState: { ncmecReportId, filingTimeBasis: basis, finishedAt: row.finishedAt?.toISOString() ?? null, evidenceRetentionUntil: row.evidenceRetentionUntil?.toISOString() ?? null },
    });
    return true;
  });
}

// ─── Failure (A13) and its alert (A6) ───────────────────────────────────────

/** What a failure alert's emails carry, to read their delivery back (F3): the case and the failure it reports. */
function alertRef(caseId: number, failedAt: Date): string {
  return `ncmec-failure:${caseId}:${failedAt.getTime()}`;
}

/** The failure is still the case's current one, and nobody has been told: by the millisecond (a Date carries no microseconds). */
function isCurrentUnalertedFailure(caseId: number, failedAt: Date) {
  return and(
    eq(ncmecReportsTable.id, caseId),
    eq(ncmecReportsTable.submissionStatus, "failed"),
    isNull(ncmecReportsTable.alertNotifiedAt),
    sql`date_trunc('milliseconds', ${ncmecReportsTable.failedAt}) = ${failedAt.toISOString()}::timestamptz`,
  );
}

/** Enqueue the failure alert's emails, in the caller's transaction, referenced to the failure. */
async function enqueueFailureAlert(tx: Tx, caseId: number, failedAt: Date, reason: string, recipients?: string[]): Promise<void> {
  await sendSafetyEmails({
    subject: `[Child safety] Case ${caseId} could not be filed automatically`,
    text:
      `Child-safety case ${caseId} could not be filed with NCMEC automatically.\n\n` +
      `Why: ${reason}\n\n` +
      `Open the Safety screen to see what it needs. Do not file it by hand while it shows a report NCMEC may already hold:\n${safetyScreenUrl()}\n\n` +
      `The procedure: docs/engineering/child-safety-procedure.md.\n`,
    ref: alertRef(caseId, failedAt),
  }, { tx, recipients });
  await tx.update(ncmecReportsTable).set({ lastAlertedAt: sql`now()` }).where(eq(ncmecReportsTable.id, caseId));
}

export type AlertCoverage = "alerted" | "scheduled" | "waiting" | "moved_on";

/**
 * Bring one failed case's alert to "sent" (A0: marked sent only when it was;
 * July N2), under the case's row lock so two passes at once do one thing:
 *
 * - none of its emails exist: enqueue them (a failure whose alert was never
 *   scheduled, or whose scheduling rolled back);
 * - every recipient's email is delivered (the email queue finished it): stamp
 *   the case alerted;
 * - a recipient whose email failed for good, with none still in flight: send
 *   that recipient's again (at least once, never silently dropped);
 * - otherwise delivery is still under way: wait.
 *
 * A case retried or failed again since has moved on, and nothing is done.
 */
export async function coverFailureAlert(caseId: number, failedAt: Date, reason: string, recipients?: () => Promise<string[]>): Promise<AlertCoverage> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: ncmecReportsTable.id }).from(ncmecReportsTable).where(isCurrentUnalertedFailure(caseId, failedAt)).for("update");
    if (!locked) return "moved_on";
    const jobs = await tx
      .select({ to: sql<string>`${asyncJobsTable.payload}->>'to'`, status: asyncJobsTable.status })
      .from(asyncJobsTable)
      .where(and(eq(asyncJobsTable.queue, "email"), sql`${asyncJobsTable.payload}->>'ref' = ${alertRef(caseId, failedAt)}`));
    if (jobs.length === 0) {
      await enqueueFailureAlert(tx, caseId, failedAt, reason, recipients ? await recipients() : undefined);
      return "scheduled";
    }
    const byRecipient = new Map<string, { done: boolean; live: boolean }>();
    for (const j of jobs) {
      const r = byRecipient.get(j.to) ?? { done: false, live: false };
      if (j.status === "done") r.done = true;
      else if (j.status !== "failed") r.live = true;
      byRecipient.set(j.to, r);
    }
    const resend = [...byRecipient].filter(([, r]) => !r.done && !r.live).map(([to]) => to);
    if (resend.length > 0) {
      await enqueueFailureAlert(tx, caseId, failedAt, reason, resend);
      return "scheduled";
    }
    if ([...byRecipient.values()].every((r) => r.done)) {
      await tx.update(ncmecReportsTable).set({ alertNotifiedAt: sql`now()` }).where(isCurrentUnalertedFailure(caseId, failedAt));
      return "alerted";
    }
    return "waiting";
  });
}

/**
 * Make a case `failed`, with the reason, its audit row and its alert's
 * emails, in one transaction (July N2). The NCMEC report id stays: an attempt
 * that stopped with its report's outcome unsettled leaves the case held
 * against a filing by hand until that is resolved (F1). The reconciler's
 * third pass marks the alert sent once its emails are delivered.
 * Fenced by the job's lease when called from a job. Returns whether it wrote.
 */
export async function finaliseFailed(caseId: number, code: number | null, message: string, actorLabel = SYSTEM_ACTOR, recipients?: string[]): Promise<boolean> {
  return fencedTransaction(db, async (tx) => {
    const [row] = await tx
      .update(ncmecReportsTable)
      .set({
        submissionStatus: "failed",
        failedAt: sql`now()`,
        lastError: message.slice(0, 2000),
        lastErrorCode: code ?? -1,
        lastAttemptFailedAt: sql`now()`,
        alertNotifiedAt: null,
        finishStartedAt: null,
      })
      .where(and(eq(ncmecReportsTable.id, caseId), isNonFinal))
      .returning({ failedAt: ncmecReportsTable.failedAt });
    if (!row?.failedAt) return false;
    await tx.insert(ncmecSafetyAuditLogTable).values({
      reportId: caseId, actorUserId: null, actorLabel, action: "submission_failed", reason: message.slice(0, 2000), afterState: { code: code ?? -1 },
    });
    // Scheduled with the failure; marked sent only once delivered (`coverFailureAlert`).
    await enqueueFailureAlert(tx, caseId, row.failedAt, message, recipients);
    return true;
  });
}

/**
 * Record what an attempt saw (July §5.2, G10): the error, its code and when,
 * on a case still to be filed. Not fenced by the lease — it is an observation,
 * and losing it would erase why the case is failing — but ordered by the
 * generation allocated before the remote call, so an older, slower attempt
 * never overwrites a newer one.
 */
async function recordObservation(caseId: number, generation: number, err: { responseCode: number | null; message: string }): Promise<void> {
  await db
    .update(ncmecReportsTable)
    .set({
      lastError: err.message.slice(0, 2000),
      lastErrorCode: err.responseCode,
      lastAttemptFailedAt: sql`now()`,
      lastErrorGeneration: generation,
    })
    .where(and(
      eq(ncmecReportsTable.id, caseId),
      isNonFinal,
      sql`(${ncmecReportsTable.lastErrorGeneration} IS NULL OR ${ncmecReportsTable.lastErrorGeneration} <= ${generation})`,
    ));
}

// ─── The worker ─────────────────────────────────────────────────────────────

type Step =
  | { kind: "done"; result?: unknown }
  /** Try again later: the queue's retry schedule applies. */
  | { kind: "retry"; code: number | null; message: string }
  /** This case cannot be filed automatically: it becomes failed and alerts. */
  | { kind: "fail"; code: number | null; message: string };

const retry = (err: { responseCode: number | null; message: string }): Step => ({ kind: "retry", code: err.responseCode, message: err.message });
const fail = (code: number | null, message: string): Step => ({ kind: "fail", code, message });

/**
 * A call error: retry when the client says a retry is safe, otherwise fail.
 * An ambiguous answer (no answer to /submit or /upload) is a retry too: the
 * client will not repeat the call alone, but the next attempt starts over,
 * retracting whatever it can name first (A13).
 */
function onCallError(err: NcmecCallErr): Step {
  return err.retryable || err.kind === "ambiguous" ? retry(err) : fail(err.responseCode, err.message);
}

/** A test send NCMEC finished (A14): the test fields only, never a filing. */
async function markTestSubmitted(caseId: number, testReportId: string): Promise<void> {
  await db.update(ncmecReportsTable).set({ testSubmittedAt: sql`now()` })
    .where(and(eq(ncmecReportsTable.id, caseId), eq(ncmecReportsTable.testReportId, testReportId)));
}

/** NCMEC holds this report as finished: a filing in production, a test send otherwise. */
async function recordFinished(caseId: number, mode: SubmissionMode, ncmecReportId: string, basis: "finish" | "confirmed"): Promise<void> {
  if (mode === "production") await finaliseFiled(caseId, ncmecReportId, basis);
  else await markTestSubmitted(caseId, ncmecReportId);
}

function isTestSendAudit(t: unknown): t is TestSendAudit {
  const a = t as Partial<TestSendAudit> | null | undefined;
  return !!a && typeof a.attemptId === "string" && typeof a.actorLabel === "string" && (a.actorUserId === null || typeof a.actorUserId === "string");
}

function parsePayload(payload: unknown): NcmecSubmitPayload | null {
  const p = payload as Partial<NcmecSubmitPayload> | null;
  if (!p || typeof p.caseId !== "number" || !Number.isInteger(p.caseId) || (p.mode !== "production" && p.mode !== "test")) return null;
  return {
    caseId: p.caseId,
    mode: p.mode,
    ...(isTestSendAudit(p.testSend) ? { testSend: p.testSend } : {}),
  };
}

async function loadCase(caseId: number): Promise<NcmecReport | null> {
  const [row] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, caseId)).limit(1);
  return row ?? null;
}

/**
 * Whether this case may be sent in this mode right now, and why not. A
 * refusal leaves the case as it is and its job done: the reconciler (or an
 * operator) picks it up again once the blocker clears.
 */
function refusal(row: NcmecReport, mode: SubmissionMode, config: NcmecEligibilityConfig, env: NodeJS.ProcessEnv): string | null {
  // Agreed with Phase 14 on Issue #1030 (2026-12-03): a case David confirmed
  // from a member's report is filed by hand, never sent by this worker.
  if (row.matchSource === "human_report") return "a case confirmed from a member's report is filed by hand";
  if (row.evidenceDeletedAt) return "the case's evidence was deleted";
  if (mode === "production") {
    const s = isSubmittable(row, config);
    if (!s.submittable) return s.refusal.reason;
    return productionRefusal(env);
  }
  // A test send (A14): never a final case, never one in manual handling, and
  // never one whose uploader details failed to be captured.
  if (row.submissionStatus !== "pending" && row.submissionStatus !== "in_progress") return "the case is already final";
  if (row.manualHandlingSince) return "the case is in manual handling";
  if (isIdentityUnresolved(row)) return "the uploader's details were not captured";
  return null;
}

/**
 * Allocate this attempt's generation (G10) and confirm, under the lease, that
 * the case may still be sent. Null when it may not.
 */
async function startAttempt(caseId: number): Promise<NcmecReport | null> {
  return fencedTransaction(db, async (tx) => {
    const [row] = await tx
      .update(ncmecReportsTable)
      .set({ attemptGeneration: sql`${ncmecReportsTable.attemptGeneration} + 1` })
      .where(and(eq(ncmecReportsTable.id, caseId), isNonFinal, notInManualHandling, ne(ncmecReportsTable.matchSource, "human_report")))
      .returning();
    return row ?? null;
  });
}

/** The fields an open NCMEC report occupies, per mode. */
function openReportId(row: NcmecReport, mode: SubmissionMode): string | null {
  if (mode === "production") return row.reportId;
  return row.testReportId && !row.testSubmittedAt ? row.testReportId : null;
}

/**
 * Resolve a report a previous attempt left open, before opening another
 * (July §5.2.1, A13). Retracted, already retracted (5101: a retract whose
 * answer was lost) or gone (5001): clear it and carry on. Already finished
 * (5102): the previous attempt filed it, so record that and stop.
 */
async function resolveOpenReport(row: NcmecReport, mode: SubmissionMode, openId: string, client: NcmecClient): Promise<Step | "cleared"> {
  const r = await client.retractReport(openId);
  const code = r.status === "ok" ? NCMEC_RESPONSE_CODES.SUCCESS : r.responseCode;
  if (code === NCMEC_RESPONSE_CODES.REPORT_ALREADY_FINISHED) {
    await recordFinished(row.id, mode, openId, "confirmed");
    return { kind: "done", result: { recovered: "already_finished", ncmecReportId: openId } };
  }
  if (
    code === NCMEC_RESPONSE_CODES.SUCCESS
    || code === NCMEC_RESPONSE_CODES.REPORT_ALREADY_RETRACTED
    || code === NCMEC_RESPONSE_CODES.REPORT_DOES_NOT_EXIST
  ) {
    await fencedTransaction(db, (tx) =>
      tx.update(ncmecReportsTable)
        .set(mode === "production"
          ? { reportId: null, uploadedFiles: null, finishStartedAt: null, retractedAt: sql`now()` }
          : { testReportId: null })
        .where(and(eq(ncmecReportsTable.id, row.id), isNonFinal, mode === "production" ? eq(ncmecReportsTable.reportId, openId) : eq(ncmecReportsTable.testReportId, openId))));
    return "cleared";
  }
  return onCallError(r as NcmecCallErr);
}

/**
 * A16: the evidence leaves only with an audit row committed first (under the
 * lease, so only the case's owner can send it), and its outcome paired with
 * it. If the first write fails nothing is read or sent; an attempt with no
 * outcome row is an unresolved transfer.
 */
async function uploadEvidence(row: NcmecReport, mode: SubmissionMode, ncmecReportId: string, client: NcmecClient): Promise<{ fileId: string } | Step> {
  const attemptId = randomUUID();
  const common = { recipient: "NCMEC", environment: mode, ncmecReportId };
  const auditRow = (action: "evidence_transfer_started" | "evidence_transferred", afterState: Record<string, unknown>) => ({
    reportId: row.id, actorUserId: null, actorLabel: SYSTEM_ACTOR, action, reason: `automatic filing with NCMEC (${mode})`, attemptId, afterState,
  });
  await fencedTransaction(db, (tx) => tx.insert(ncmecSafetyAuditLogTable).values(auditRow("evidence_transfer_started", common)));

  let evidence: EvidenceBytes;
  try {
    evidence = await deps().readEvidence(row.evidenceUri);
  } catch (err) {
    const failure = err instanceof Error ? (err as { code?: string }).code ?? err.name : "error";
    await db.insert(ncmecSafetyAuditLogTable).values(auditRow("evidence_transferred", { ...common, outcome: "not_sent", bytes: 0, failure }));
    return { kind: "retry", code: null, message: `the evidence could not be read (${failure})` };
  }
  const sha256 = createHash("sha256").update(evidence.bytes).digest("hex");
  const md5 = createHash("md5").update(evidence.bytes).digest("hex");
  await assertJobOwnership();
  const r = await client.uploadFile(ncmecReportId, evidence.bytes, evidence.contentType);
  const base = { ...common, bytes: evidence.bytes.length, sha256, md5 };
  if (r.status === "ok") {
    const matches = r.data.hash.toLowerCase() === md5;
    await db.insert(ncmecSafetyAuditLogTable).values(auditRow("evidence_transferred", { ...base, outcome: matches ? "delivered" : "uncertain", ncmecFileId: r.data.fileId, ncmecHash: r.data.hash }));
    if (!matches) {
      // NCMEC received something other than what we sent. The report is open
      // under a persisted id, so the next attempt retracts it and rebuilds.
      return { kind: "retry", code: null, message: "NCMEC's copy of the evidence did not match what was sent; the report will be retracted and sent again" };
    }
    return { fileId: r.data.fileId };
  }
  // NCMEC answered with an error: refused. No answer at all: it may have
  // arrived, so uncertain; the next attempt retracts and rebuilds (A13).
  await db.insert(ncmecSafetyAuditLogTable).values(auditRow("evidence_transferred", { ...base, outcome: r.responseCode == null ? "uncertain" : "refused", responseCode: r.responseCode, failure: r.kind }));
  return onCallError(r);
}

/** The report's request context, as NCMEC's `<ipCaptureEvent>` takes it. */
function ipCapture(row: NcmecReport): { ipAddress: string; eventName: string; capturedAt: Date } | null {
  const meta = (row.requestMetadata ?? {}) as Record<string, unknown>;
  const ip = typeof meta.ip === "string" && meta.ip ? meta.ip : null;
  return ip ? { ipAddress: ip, eventName: "Upload", capturedAt: row.createdAt } : null;
}

/**
 * One case, the whole sequence. Exported for tests; the queue calls
 * `ncmecSubmitHandler`. Every production attempt that ends other than done,
 * returned or thrown, is recorded on the case here, once (A13: a failure
 * while retrying is visible): ordered by the attempt's generation (G10),
 * outside the lease, and nothing for a lost claim or a test send.
 */
export async function submitCase(p: NcmecSubmitPayload): Promise<Step> {
  const attempt: { generation: number | null } = { generation: null };
  let step: Step;
  try {
    step = await runAttempt(p, attempt);
  } catch (err) {
    if (err instanceof JobOwnershipLostError || attempt.generation == null) throw err;
    step = { kind: "retry", code: null, message: err instanceof Error ? err.message : String(err) };
  }
  if (p.mode === "production" && attempt.generation != null && step.kind !== "done") {
    await recordObservation(p.caseId, attempt.generation, { responseCode: step.code, message: step.message });
  }
  return step;
}

async function runAttempt(p: NcmecSubmitPayload, attempt: { generation: number | null }): Promise<Step> {
  const config = await readSubmissionConfig();
  const found = await loadCase(p.caseId);
  if (!found) return fail(null, `no case ${p.caseId}`);
  const blocked = refusal(found, p.mode, config, deps().env);
  if (blocked) return { kind: "done", result: { skipped: blocked } };

  const row = await startAttempt(found.id);
  if (!row) return { kind: "done", result: { skipped: "the case changed before the attempt started" } };
  attempt.generation = row.attemptGeneration;

  let client: NcmecClient;
  try {
    client = clientFor(p.mode);
  } catch (err) {
    if (err instanceof ProductionRefusedError) return { kind: "done", result: { skipped: err.message } };
    throw err;
  }

  // 1. Resolve anything a previous attempt left open (A13).
  const openId = openReportId(row, p.mode);
  if (openId) {
    await assertJobOwnership();
    const resolved = await resolveOpenReport(row, p.mode, openId, client);
    if (resolved !== "cleared") return resolved;
  }

  // 2. Build the documents before opening anything.
  const esp = readReportingIdentity(deps().env);
  let reportXml: string;
  try {
    reportXml = buildReportXml({
      matchSource: row.matchSource as "arachnid" | "classifier",
      incidentAt: row.createdAt,
      platform: { name: "Overhype.me", url: null },
      esp: esp ?? { organizationName: NCMEC_REPORTING_ORGANIZATION, contactEmail: "" },
      reportedPerson: (row.reporterSnapshot ?? null) as NcmecReporterSnapshot | null,
    });
  } catch (err) {
    if (err instanceof NcmecMappingError) return fail(null, `the report cannot be built: ${err.message}`);
    throw err;
  }

  // 3. Open the report. The attempt is counted and the case marked in
  // progress under the lease first, so an operator sees it and cannot take
  // it into manual handling mid-flight (A4).
  const opened = await fencedTransaction(db, async (tx) => {
    const [r] = await tx
      .update(ncmecReportsTable)
      .set(p.mode === "production"
        ? { attemptCount: sql`${ncmecReportsTable.attemptCount} + 1`, submissionStatus: "in_progress", submissionEnvironment: "production" }
        : { testSubmissionStartedAt: sql`now()`, testReportId: null, testSubmittedAt: null })
      .where(and(
        eq(ncmecReportsTable.id, row.id), isNonFinal, notInManualHandling,
        p.mode === "production" ? isNull(ncmecReportsTable.reportId) : sql`true`,
      ))
      .returning({ id: ncmecReportsTable.id });
    return r != null;
  });
  if (!opened) return { kind: "done", result: { skipped: "the case changed before the report was opened" } };

  await assertJobOwnership();
  const submitted = await client.submitReport(reportXml);
  if (submitted.status !== "ok") {
    // No answer to /submit: NCMEC may hold an unfinished draft we have no id
    // for. It is abandoned (NCMEC deletes it), and the next attempt opens a
    // new one (A13) — never a reason to stop for a person.
    // NCMEC's own refusal (a non-zero response code) opened nothing: a test
    // send it refused is not left waiting on a portal check (7b.3). A code-0
    // answer the client rejected (no reportId, wrong root) said it succeeded,
    // so NCMEC may hold a draft: the marker stays for the portal check.
    if (p.mode === "test" && submitted.responseCode !== null && submitted.responseCode !== NCMEC_RESPONSE_CODES.SUCCESS) {
      await fencedTransaction(db, (tx) => tx.update(ncmecReportsTable).set({ testSubmissionStartedAt: null })
        .where(and(eq(ncmecReportsTable.id, row.id), isNull(ncmecReportsTable.testReportId))));
    }
    return onCallError(submitted);
  }
  const ncmecReportId = submitted.data.reportId;

  // 4. Persist NCMEC's id before anything else. An attempt that cannot
  // never uploads to that draft or finishes it (A13).
  const persisted = await fencedTransaction(db, async (tx) => {
    const [r] = await tx
      .update(ncmecReportsTable)
      .set(p.mode === "production" ? { reportId: ncmecReportId } : { testReportId: ncmecReportId })
      .where(and(
        eq(ncmecReportsTable.id, row.id), isNonFinal, notInManualHandling,
        p.mode === "production" ? isNull(ncmecReportsTable.reportId) : isNull(ncmecReportsTable.testReportId),
      ))
      .returning({ id: ncmecReportsTable.id });
    return r != null;
  });
  if (!persisted) return { kind: "retry", code: null, message: "NCMEC's report id could not be recorded; the draft is abandoned and the next attempt starts again" };

  // 5. The evidence (A16).
  const uploaded = await uploadEvidence(row, p.mode, ncmecReportId, client);
  if ("kind" in uploaded) return uploaded;
  if (p.mode === "production") {
    await fencedTransaction(db, (tx) =>
      tx.update(ncmecReportsTable).set({ uploadedFiles: [{ fileId: uploaded.fileId }] })
        .where(and(eq(ncmecReportsTable.id, row.id), isNonFinal, eq(ncmecReportsTable.reportId, ncmecReportId))));
  }

  // 6. The file's details.
  const fileDetails = buildFileDetailsXml({
    reportId: ncmecReportId,
    fileId: uploaded.fileId,
    contentOrigin: row.contentOrigin ?? null,
    ipCapture: ipCapture(row),
  });
  await assertJobOwnership();
  const info = await client.submitFileInfo(ncmecReportId, fileDetails);
  if (info.status !== "ok") return onCallError(info);

  // 7. Finish. The marker says a /finish is outstanding until its outcome is
  // known; whatever resolves the report clears it.
  if (p.mode === "production") {
    await fencedTransaction(db, (tx) =>
      tx.update(ncmecReportsTable).set({ finishStartedAt: sql`now()` })
        .where(and(eq(ncmecReportsTable.id, row.id), isNonFinal, eq(ncmecReportsTable.reportId, ncmecReportId))));
  }
  await assertJobOwnership();
  const finished = await client.finishReport(ncmecReportId);
  if (finished.status !== "ok") {
    if (finished.responseCode === NCMEC_RESPONSE_CODES.REPORT_ALREADY_FINISHED) {
      await recordFinished(row.id, p.mode, ncmecReportId, "finish");
      return { kind: "done", result: { ncmecReportId } };
    }
    // Outcome unknown (no answer): the marker stays, and the next attempt's
    // retract settles it. A definite refusal: nothing finished, so clear it.
    if (p.mode === "production" && finished.responseCode != null) {
      await db.update(ncmecReportsTable).set({ finishStartedAt: null }).where(and(eq(ncmecReportsTable.id, row.id), eq(ncmecReportsTable.reportId, ncmecReportId)));
    }
    return onCallError(finished);
  }
  await recordFinished(row.id, p.mode, ncmecReportId, "finish");
  return { kind: "done", result: { ncmecReportId, fileId: uploaded.fileId, environment: p.mode } };
}

/**
 * The second of a test send's two audit rows (July G8: the deliberate
 * exception to one row per mutation), sharing the first's attempt id: what
 * NCMEC's test system answered. Best-effort: the case's own test fields carry
 * the outcome either way.
 */
async function recordTestSendOutcome(p: NcmecSubmitPayload, step: Step): Promise<void> {
  const t = p.testSend;
  if (!t) return;
  const [row] = await db.select({ testReportId: ncmecReportsTable.testReportId, testSubmittedAt: ncmecReportsTable.testSubmittedAt, testSubmissionStartedAt: ncmecReportsTable.testSubmissionStartedAt })
    .from(ncmecReportsTable).where(eq(ncmecReportsTable.id, p.caseId));
  await db.insert(ncmecSafetyAuditLogTable).values({
    reportId: p.caseId,
    actorUserId: t.actorUserId,
    actorLabel: t.actorLabel,
    action: "send_to_test_completed",
    reason: step.kind === "done" ? "NCMEC's test system answered" : step.message.slice(0, 2000),
    attemptId: t.attemptId,
    beforeState: { testSubmissionStartedAt: row?.testSubmissionStartedAt?.toISOString() ?? null },
    afterState: { outcome: step.kind, testReportId: row?.testReportId ?? null, testSubmittedAt: row?.testSubmittedAt?.toISOString() ?? null },
  }).catch((err: unknown) => logger.error({ err, caseId: p.caseId }, "[ncmec] could not record a test send's outcome"));
}

const LOST_CLAIM: HandlerResult = { ok: false, error: "this run lost its claim on the case; another run continues it" };

/** The queue's handler: runs the sequence and turns its step into the queue's outcome. */
export const ncmecSubmitHandler = {
  async run(payload: unknown, job: ClaimedJobRow): Promise<HandlerResult> {
    const p = parsePayload(payload);
    if (!p) return terminalFailure("bad_payload", "not an ncmec_submit payload");
    let step: Step;
    try {
      step = await submitCase(p);
    } catch (err) {
      if (err instanceof JobOwnershipLostError) return LOST_CLAIM;
      step = { kind: "retry", code: null, message: err instanceof Error ? err.message : String(err) };
    }
    if (p.mode === "test") await recordTestSendOutcome(p, step);
    if (step.kind === "done") return { ok: true, result: step.result };
    // A test send never makes a case failed (A14); its outcome is the job's.
    if (p.mode === "test") return terminalFailure(step.kind === "fail" ? "test_failed" : "test_retryable", step.message);
    const maxAttempts = job.maxAttempts > 0 ? job.maxAttempts : NCMEC_SUBMIT_MAX_ATTEMPTS;
    const lastAttempt = (job.attempts ?? 0) + 1 >= maxAttempts;
    if (step.kind === "fail" || lastAttempt) {
      const message = step.kind === "retry" ? `retries exhausted after ${maxAttempts} attempts; the last error: ${step.message}` : step.message;
      try {
        await finaliseFailed(p.caseId, step.code, message);
      } catch (err) {
        if (err instanceof JobOwnershipLostError) return LOST_CLAIM;
        // Left for the reconciler, which finalises a case whose job failed.
        logger.error({ err, caseId: p.caseId }, "[ncmec] could not record a failed case; the reconciler will");
      }
      return terminalFailure(step.kind === "fail" ? "ncmec_refused" : "retries_exhausted", message);
    }
    return { ok: false, error: step.message };
  },
};

export function registerNcmecSubmitHandler(): void {
  registerJobHandler(NCMEC_SUBMIT_QUEUE, ncmecSubmitHandler, {
    lane: "bulk",
    // Six calls of at most 30 s each, plus the evidence read, with margin.
    executionLimitMs: 10 * 60_000,
    retryDefaults: { maxAttempts: NCMEC_SUBMIT_MAX_ATTEMPTS, delaysMs: NCMEC_SUBMIT_RETRY_DELAYS_MS },
    // Deliberately no fast reclaim (moderation.ncmecWorker.test.ts, July G11
    // and G15): a stopped run's row waits the queue's full reclaim interval
    // before another run may take the case.
  });
}

// ─── The reconciler (July §5.3) ─────────────────────────────────────────────

export interface ReconcileResult {
  /** Report rows created for preserved cases that had none. */
  recovered: number;
  /** Cases queued for filing that had no live job. */
  enqueued: number;
  /** Cases whose job failed without the case being recorded failed. */
  finalisedFailed: number;
  /** Failed cases whose alert was delivered and is now marked sent. */
  alerted: number;
  /** Failed cases whose alert emails were (re)scheduled. */
  alertsScheduled: number;
}

/**
 * Keep every case moving, from its state alone (idempotent; safe twice at
 * once). Three passes, after recovering any missing case row:
 *
 * 1. A case still to be filed with no live job: if its newest production job
 *    failed, the failure was never recorded, so record it (and alert);
 *    otherwise queue it — only when automatic filing is on, in production,
 *    in the published app, and the case is submittable.
 * 2. (The missing case rows, recovered first.)
 * 3. A failed case not yet marked alerted: schedule its alert, resend a
 *    recipient's that failed, or mark it sent once every email was delivered.
 */
export async function reconcileSubmissions(): Promise<ReconcileResult> {
  const recovered = await recoverMissingCaseRows();
  const config = await readSubmissionConfig();
  const canFile = config.submissionEnabled && config.environment === "production" && productionRefusal(deps().env) == null;

  const open = await db
    .select()
    .from(ncmecReportsTable)
    .where(and(isNonFinal, notInManualHandling, sql`NOT ${hasLiveSubmitJobSql()}`))
    .orderBy(ncmecReportsTable.id);

  // Each open case's newest job, in one query.
  const newestByKey = new Map<string, { status: string; payload: unknown; lastError: string | null }>();
  if (open.length > 0) {
    const newestJobs = await db
      .selectDistinctOn([asyncJobsTable.dedupeKey], { dedupeKey: asyncJobsTable.dedupeKey, status: asyncJobsTable.status, payload: asyncJobsTable.payload, lastError: asyncJobsTable.lastError })
      .from(asyncJobsTable)
      .where(and(eq(asyncJobsTable.queue, NCMEC_SUBMIT_QUEUE), inArray(asyncJobsTable.dedupeKey, open.map((r) => submitDedupeKey(r.id)))))
      .orderBy(asyncJobsTable.dedupeKey, desc(asyncJobsTable.id));
    for (const j of newestJobs) if (j.dedupeKey) newestByKey.set(j.dedupeKey, j);
  }
  let recipients: string[] | undefined;
  const alertRecipients = async () => (recipients ??= await caseAlertRecipients());

  let enqueued = 0;
  let finalisedFailed = 0;
  for (const row of open) {
    const newest = newestByKey.get(submitDedupeKey(row.id));
    const newestMode = (newest?.payload as Partial<NcmecSubmitPayload> | undefined)?.mode;
    if (newest?.status === "failed" && newestMode === "production") {
      const message = row.lastError ?? newest.lastError ?? "the filing job failed and its reason was not recorded";
      if (await finaliseFailed(row.id, row.lastErrorCode ?? null, message, "system:ncmec-reconcile", await alertRecipients())) finalisedFailed += 1;
      continue;
    }
    if (canFile && isSubmittable(row, config).submittable) {
      const job = await enqueueSubmission(row.id, "production");
      if (job.inserted) enqueued += 1;
    }
  }

  const { alerted, scheduled: alertsScheduled } = await coverFailureAlerts(alertRecipients);
  return { recovered, enqueued, finalisedFailed, alerted, alertsScheduled };
}

/** Pass 3 (July §5.3): every failed case not yet marked alerted, brought to its next step (`coverFailureAlert`). */
async function coverFailureAlerts(recipients?: () => Promise<string[]>): Promise<{ alerted: number; scheduled: number }> {
  const unalerted = await db
    .select({ id: ncmecReportsTable.id, failedAt: ncmecReportsTable.failedAt, lastError: ncmecReportsTable.lastError })
    .from(ncmecReportsTable)
    .where(and(eq(ncmecReportsTable.submissionStatus, "failed"), isNull(ncmecReportsTable.alertNotifiedAt), sql`${ncmecReportsTable.failedAt} IS NOT NULL`));
  let alerted = 0;
  let scheduled = 0;
  for (const c of unalerted) {
    const outcome = await coverFailureAlert(c.id, c.failedAt!, c.lastError ?? "the reason was not recorded", recipients);
    if (outcome === "alerted") alerted += 1;
    if (outcome === "scheduled") scheduled += 1;
  }
  return { alerted, scheduled };
}

// ─── The daily run's step (A7) ──────────────────────────────────────────────

export interface FilingRunResult extends ReconcileResult {
  /** Worker passes made over the due filing jobs and emails. */
  passes: number;
  /** Due jobs still waiting when the run's time was up. */
  stillDue: number;
}

const DRAIN_QUEUES = [NCMEC_SUBMIT_QUEUE, "email"] as const;

/** Due work the drain's worker can claim: by the queue's own claim rule, recovering email retries included. */
function countDue(): Promise<number> {
  return countClaimableJobs(db, DRAIN_QUEUES);
}

/**
 * The deployment sleeps when the site is idle, taking the queue's timers with
 * it, so the daily maintenance call also files (A7): one reconciler pass,
 * then the due filing jobs and emails (alerts included) worked off here,
 * bounded by `budgetMs`. A case owed a filing is attempted at least once a
 * day, and a failure it produces is delivered by the same run.
 */
export async function runDailyFiling(budgetMs = 120_000): Promise<FilingRunResult> {
  registerNcmecSubmitHandler(); // idempotent; the boot registers it too
  const reconciled = await reconcileSubmissions();
  const deadline = Date.now() + budgetMs;
  let passes = 0;
  while (Date.now() < deadline && passes < 20 && (await countDue()) > 0) {
    await asyncJobsTick(db, new Date(), { queues: [...DRAIN_QUEUES], lane: "bulk" });
    passes += 1;
  }
  // The alerts this run delivered, marked sent by the same run.
  const after = await coverFailureAlerts();
  return { ...reconciled, alerted: reconciled.alerted + after.alerted, alertsScheduled: reconciled.alertsScheduled + after.scheduled, passes, stillDue: await countDue() };
}

// ─── The in-process cadence ─────────────────────────────────────────────────

/** How often the reconciler runs while the process is awake (July §5.3). */
export const RECONCILE_INTERVAL_MS = 5 * 60_000;

/**
 * Arm the reconciler on the shared task scheduler (`ncmec_reconcile` in the
 * recurring-task inventory), so the health check sees a stopped one. Outside
 * every job lane, so no lane can starve it (July N8's purpose).
 */
export function scheduleNcmecReconciler(): void {
  scheduleRecurringTask({
    cadenceMs: RECONCILE_INTERVAL_MS,
    steps: [{
      id: "ncmec_reconcile",
      run: async () => { await reconcileSubmissions(); },
      failureMessage: "[ncmec] reconcile pass failed",
    }],
  });
}
