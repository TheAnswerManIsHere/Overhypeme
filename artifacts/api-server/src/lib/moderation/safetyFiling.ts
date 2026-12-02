/**
 * @purpose The Safety screen's automated-filing actions (launch Phase 14, increment 7b.2; plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md): each case's filing state in words, retry, send to NCMEC's test system, the connectivity check, the guarded filing switches with David's acknowledgement of the test filing (A8), taking a case into manual handling and back (A4), and settling a report NCMEC may already hold (July G6–G9). Every change is audited with the acting admin; nothing here returns evidence or a storage path.
 * @subsystem legal-safety
 */
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import { adminConfigTable, asyncJobsTable, ncmecReportsTable, ncmecSafetyAuditLogTable } from "@workspace/db/schema";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { bustConfigCache } from "../adminConfig";
import { IN_FLIGHT_JOB_STATUSES } from "@workspace/db";
import { NCMEC_RESPONSE_CODES, readNcmecCredentials, type NcmecEnvironment } from "./ncmecClient";
import { NCMEC_SUBMIT_QUEUE, readSubmissionConfig, submitDedupeKey } from "./ncmecJobs";
import { clientFor, enqueueSubmission, finaliseFiled, ProductionRefusedError, productionRefusal, readReportingIdentity } from "./ncmecSubmission";
import { classifyWaitingState, type NcmecWaitingState } from "./ncmecWorker";
import { audit, automationHold, iso, readSafetyCases, REPORT_ID_RE, SafetyCaseError, safetySummary, type CaseRow, type SafetyActor, type SafetyCase, type SafetySummary, type Tx } from "./safetyCases";
import type { NcmecEligibilityConfig } from "./ncmecWorker";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

// ─── Each case's filing state (7b.2) ────────────────────────────────────────

/** One case's automated-filing state, as the Safety screen shows it. */
export interface CaseAutomation {
  /** The one state, in the classifier's words or a final status. */
  state: NcmecWaitingState | "filed" | "failed" | "not_reportable";
  /** A filing job is queued or running for it. */
  liveJob: "queued" | "running" | null;
  /** What that job sends to: NCMEC for real, or its test system. */
  liveJobMode: "production" | "test" | null;
  /** Its last attempt failed and another is due (A13: visible from the first failure). */
  retrying: boolean;
  attempts: number;
  lastError: string | null;
  lastErrorAt: string | null;
  /** NCMEC report id an automatic attempt opened, now stopped, and nobody has settled: it blocks a filing by hand (F1). Null while a job holds the case, whose own attempt may still finish it. */
  heldReportId: string | null;
  manualHandlingSince: string | null;
  /** `uncertain`: a stopped test send never reported back; `startedAt` names that attempt when settling it (G6). */
  test: { reportId: string | null; submittedAt: string | null; startedAt: string | null; uncertain: boolean; lastSend: TestSendOutcome | null };
}

/**
 * How the case's latest stopped test send ended (A14: never in the production
 * fields). `completed` only when its completion was recorded on the case;
 * `not_sent` when the worker stopped before calling NCMEC (its reason);
 * `failed` with the job's error; `not_completed` once the job record has been
 * purged and the case shows a send that never completed.
 */
export interface TestSendOutcome {
  outcome: "completed" | "failed" | "not_sent" | "not_completed";
  reason: string | null;
  at: string | null;
}

/** States a live job does not replace: final ones, and those waiting on a person. */
const NOT_OVERRIDDEN_BY_A_JOB = new Set<CaseAutomation["state"]>(["filed", "failed", "not_reportable", "manual_handling", "identity_unresolved"]);

type LiveJob = { status: "queued" | "running"; mode: "production" | "test" };

/** A reason of at least a sentence, trimmed; `ask` is what the screen says when it is missing. */
function minReason(reason: string, ask: string): string {
  const why = reason.trim();
  if (why.length < 10) throw new SafetyCaseError(400, ask);
  return why;
}

/** The live filing job of each case, by case id. */
async function liveJobs(caseIds: number[], ex: Executor): Promise<Map<number, LiveJob>> {
  const out = new Map<number, LiveJob>();
  if (caseIds.length === 0) return out;
  const rows = await ex
    .select({ key: asyncJobsTable.dedupeKey, status: asyncJobsTable.status, mode: sql<string | null>`${asyncJobsTable.payload}->>'mode'` })
    .from(asyncJobsTable)
    .where(and(
      eq(asyncJobsTable.queue, NCMEC_SUBMIT_QUEUE),
      inArray(asyncJobsTable.dedupeKey, caseIds.map(submitDedupeKey)),
      inArray(asyncJobsTable.status, [...IN_FLIGHT_JOB_STATUSES]),
    ));
  for (const r of rows) {
    const id = Number(String(r.key).split(":").pop());
    out.set(id, { status: r.status === "processing" ? "running" : "queued", mode: r.mode === "test" ? "test" : "production" });
  }
  return out;
}

type StoppedTestJob = { status: string; lastError: string | null; skipped: string | null; at: Date };

/** The latest stopped test send of each case, by case id (its job row, while the queue keeps it). */
async function lastTestJobs(caseIds: number[], ex: Executor): Promise<Map<number, StoppedTestJob>> {
  const out = new Map<number, StoppedTestJob>();
  if (caseIds.length === 0) return out;
  const rows = await ex.execute<{ key: string; status: string; last_error: string | null; skipped: string | null; at: Date }>(sql`
    SELECT DISTINCT ON (dedupe_key) dedupe_key AS key, status, last_error, result->>'skipped' AS skipped, updated_at AS at
      FROM async_jobs
     WHERE queue = ${NCMEC_SUBMIT_QUEUE}
       AND dedupe_key IN (${sql.join(caseIds.map((id) => sql`${submitDedupeKey(id)}`), sql`, `)})
       AND payload->>'mode' = 'test'
       AND status IN ('done', 'failed')
     ORDER BY dedupe_key, id DESC`);
  for (const r of rows.rows) {
    out.set(Number(String(r.key).split(":").pop()), { status: r.status, lastError: r.last_error, skipped: r.skipped, at: new Date(r.at) });
  }
  return out;
}

function testSendOutcome(r: CaseRow, job: StoppedTestJob | undefined): TestSendOutcome | null {
  if (job) {
    if (job.status === "failed") return { outcome: "failed", reason: job.lastError, at: iso(job.at) };
    if (job.skipped) return { outcome: "not_sent", reason: job.skipped, at: iso(job.at) };
    if (r.testSubmittedAt) return { outcome: "completed", reason: null, at: iso(r.testSubmittedAt) };
    return { outcome: "not_completed", reason: null, at: iso(job.at) };
  }
  if (r.testSubmittedAt) return { outcome: "completed", reason: null, at: iso(r.testSubmittedAt) };
  if (r.testReportId || r.testSubmissionStartedAt) return { outcome: "not_completed", reason: null, at: iso(r.testSubmissionStartedAt) };
  return null;
}

/**
 * The Safety screen's whole answer, from one database snapshot: the switches,
 * the case rows (read once), their jobs, the counts and the panel. A read-only
 * repeatable-read transaction, because an ordinary one gives each statement its
 * own snapshot, and a filing completing between two of them would otherwise be
 * shown half done — a screen that polls until quiet could then come to rest on
 * that mixture (PR #1450 round 4's recorded gap, closed before the switch).
 */
let pauseAfterCaseRowsForTests: (() => Promise<void>) | null = null;
/** Tests only: run `fn` inside `safetyScreen`'s snapshot, after the case rows are read, so a concurrent write can land between its reads. */
export function _pauseSafetyScreenForTests(fn: (() => Promise<void>) | null): void {
  pauseAfterCaseRowsForTests = fn;
}

export async function safetyScreen(env: NodeJS.ProcessEnv = process.env): Promise<{ cases: (SafetyCase & { automation: CaseAutomation | null })[]; summary: SafetySummary; filing: FilingPanel }> {
  return db.transaction(async (tx) => {
    const config = await readSubmissionConfig(tx);
    const { cases, rows } = await readSafetyCases(tx);
    await pauseAfterCaseRowsForTests?.();
    const summary = await safetySummary(tx);
    const filing = await filingPanel(env, config, tx);
    const automation = await caseAutomation(rows, config, tx);
    return { cases: cases.map((c) => ({ ...c, automation: automation.get(c.id) ?? null })), summary, filing };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** Each case's filing state, for the cases the screen lists. */
export async function caseAutomation(rows: CaseRow[], config?: NcmecEligibilityConfig, ex: Executor = db): Promise<Map<number, CaseAutomation>> {
  const ids = rows.map((r) => r.id);
  const [cfg, jobs, testJobs] = await Promise.all([config ?? readSubmissionConfig(ex), liveJobs(ids, ex), lastTestJobs(ids, ex)]);
  const out = new Map<number, CaseAutomation>();
  for (const r of rows) {
    const live = jobs.get(r.id) ?? null;
    const state: CaseAutomation["state"] =
      r.submissionStatus === "submitted" || r.submissionStatus === "filed_manually" || r.manuallyFiledAt ? "filed"
      : r.submissionStatus === "failed" ? "failed"
      : r.submissionStatus === "not_reportable" ? "not_reportable"
      : classifyWaitingState(r, live ? { status: live.status === "running" ? "processing" : "pending" } : null, cfg);
    // An attempt's intermediate fields (a persisted report id, a test send's
    // start) mean "may need settling" only once its job has stopped.
    const stopped = live == null;
    out.set(r.id, {
      // A live job on a waiting case is its state, whatever the switches now
      // say: it is being sent. A person's own waits still show as theirs.
      state: live && !NOT_OVERRIDDEN_BY_A_JOB.has(state) ? "in_flight" : state,
      liveJob: live?.status ?? null,
      liveJobMode: live?.mode ?? null,
      retrying: live != null && r.lastAttemptFailedAt != null,
      attempts: r.attemptCount,
      lastError: r.lastError,
      lastErrorAt: iso(r.lastAttemptFailedAt),
      heldReportId: stopped && r.reportId && r.submissionStatus !== "submitted" ? r.reportId : null,
      manualHandlingSince: iso(r.manualHandlingSince),
      test: { reportId: r.testReportId, submittedAt: iso(r.testSubmittedAt), startedAt: iso(r.testSubmissionStartedAt), uncertain: stopped && r.testSubmissionStartedAt != null && r.testReportId == null, lastSend: testSendOutcome(r, testJobs.get(r.id)) },
    });
  }
  return out;
}

// ─── The switch panel ───────────────────────────────────────────────────────

export interface TestAcknowledgement {
  testReportId: string;
  at: string;
  by: string;
}

export interface FilingPanel {
  submissionEnabled: boolean;
  environment: NcmecEnvironment;
  /** This process is the published app; only it can file for real (A17). */
  publishedApp: boolean;
  credentialsConfigured: boolean;
  /** The reporting contact (A15) is in this deployment's secrets. */
  reportingContactConfigured: boolean;
  /** David's acknowledgement of a complete test filing (A8), the latest one. */
  testAcknowledged: TestAcknowledgement | null;
  /** Filings that may still complete if filing is switched off now: live production jobs and outstanding /finish calls (July G9: test sends excluded). */
  inFlight: number;
  /** Why switching production filing on would be refused now, or empty when it would not (the live connectivity check runs at the switch itself). */
  productionBlockers: string[];
}

async function latestTestAcknowledgement(ex: Executor = db): Promise<TestAcknowledgement | null> {
  const [row] = await ex
    .select({ afterState: ncmecSafetyAuditLogTable.afterState, at: ncmecSafetyAuditLogTable.createdAt, by: ncmecSafetyAuditLogTable.actorLabel })
    .from(ncmecSafetyAuditLogTable)
    .where(eq(ncmecSafetyAuditLogTable.action, "acknowledge_test_filing"))
    .orderBy(desc(ncmecSafetyAuditLogTable.id))
    .limit(1);
  const id = (row?.afterState as { testReportId?: unknown } | null)?.testReportId;
  return row && typeof id === "string" ? { testReportId: id, at: row.at.toISOString(), by: row.by } : null;
}

/** Production filings that may still complete (G9). */
async function inFlightProduction(ex: Executor): Promise<number> {
  const [r] = await ex.execute<{ n: number }>(sql`
    SELECT count(DISTINCT r.id)::int AS n
      FROM ncmec_reports r
     WHERE r.finish_started_at IS NOT NULL
        OR EXISTS (SELECT 1 FROM async_jobs j
                    WHERE j.queue = ${NCMEC_SUBMIT_QUEUE}
                      AND j.dedupe_key = 'ncmec:submit:' || r.id::text
                      AND j.status = 'processing'
                      AND j.payload->>'mode' = 'production')`).then((x) => x.rows);
  return Number(r?.n ?? 0);
}

function staticBlockers(env: NodeJS.ProcessEnv, ack: TestAcknowledgement | null): string[] {
  const out: string[] = [];
  const refusal = productionRefusal(env);
  if (refusal) out.push(refusal);
  if (!readNcmecCredentials()) out.push("NCMEC's credentials are not in this deployment's secrets.");
  if (!readReportingIdentity(env)) out.push("The reporting contact (NCMEC_REPORTING_CONTACT_EMAIL) is not in this deployment's secrets.");
  if (!ack) out.push("No complete test filing has been acknowledged here yet.");
  return out;
}

export async function filingPanel(env: NodeJS.ProcessEnv = process.env, config?: NcmecEligibilityConfig, ex: Executor = db): Promise<FilingPanel> {
  const [cfg, ack, inFlight] = await Promise.all([config ?? readSubmissionConfig(ex), latestTestAcknowledgement(ex), inFlightProduction(ex)]);
  return {
    submissionEnabled: cfg.submissionEnabled,
    environment: cfg.environment,
    publishedApp: productionRefusal(env) == null,
    credentialsConfigured: readNcmecCredentials() != null,
    reportingContactConfigured: readReportingIdentity(env) != null,
    testAcknowledged: ack,
    inFlight,
    productionBlockers: staticBlockers(env, ack),
  };
}

export interface ConnectivityResult {
  environment: NcmecEnvironment;
  reachable: boolean;
  responseCode: number | null;
  message: string;
  checkedAt: string;
}

/** NCMEC's own connectivity check for one host (GET /status). Production only from the published app (A17). */
export async function checkConnectivity(environment: NcmecEnvironment): Promise<ConnectivityResult> {
  const checkedAt = new Date().toISOString();
  try {
    const r = await clientFor(environment).checkStatus();
    if (r.status === "ok") return { environment, reachable: r.data.responseCode === 0, responseCode: r.data.responseCode, message: r.data.description ?? "Connected", checkedAt };
    return { environment, reachable: false, responseCode: r.responseCode, message: r.message, checkedAt };
  } catch (err) {
    if (err instanceof ProductionRefusedError) return { environment, reachable: false, responseCode: null, message: err.message, checkedAt };
    throw err;
  }
}

/**
 * The filing switches (A8). Each change is audited with what it was and what
 * it became. Turning production filing on is refused unless this is the
 * published app, the credentials and reporting contact are set, a complete
 * test filing was acknowledged here, and NCMEC's production host answers its
 * connectivity check now. Turning anything off is never refused; it reports
 * how many filings may still complete.
 */
export async function setFilingSwitches(
  next: { submissionEnabled: boolean; environment: NcmecEnvironment },
  reason: string,
  actor: SafetyActor,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ panel: FilingPanel }> {
  const why = minReason(reason, "Say why, in a sentence.");
  const before = await readSubmissionConfig();
  if (next.submissionEnabled && next.environment === "production") {
    const blockers = staticBlockers(env, await latestTestAcknowledgement());
    if (blockers.length === 0) {
      const check = await checkConnectivity("production");
      if (!check.reachable) blockers.push(`NCMEC's production host did not pass its connectivity check: ${check.message}`);
    }
    if (blockers.length > 0) throw new SafetyCaseError(409, `Real filing was not switched on. ${blockers.join(" ")}`);
  }
  await db.transaction(async (tx) => {
    const write = (key: string, value: string) =>
      tx.update(adminConfigTable).set({ value, updatedAt: new Date() }).where(eq(adminConfigTable.key, key));
    await write("ncmec_submission_enabled", String(next.submissionEnabled));
    await write("ncmec_ispws_environment", next.environment);
    await tx.insert(ncmecSafetyAuditLogTable).values({
      reportId: null, actorUserId: actor.userId, actorLabel: actor.label, action: "config_write", reason: why,
      beforeState: before, afterState: next,
    });
  });
  bustConfigCache();
  return { panel: await filingPanel(env, next) };
}

/**
 * David's acknowledgement, on this deployment, of a complete filing he saw
 * in NCMEC's test system (A8): production cannot read the dev database where
 * that filing happened, so the acknowledgement names its test report id.
 */
export async function acknowledgeTestFiling(testReportId: string, reason: string, actor: SafetyActor): Promise<void> {
  const id = testReportId.trim();
  if (!REPORT_ID_RE.test(id)) throw new SafetyCaseError(400, "Enter the test report number NCMEC's test system gave (letters, digits and dashes).");
  const why = minReason(reason, "Say what you saw, in a sentence.");
  await db.insert(ncmecSafetyAuditLogTable).values({
    reportId: null, actorUserId: actor.userId, actorLabel: actor.label, action: "acknowledge_test_filing", reason: why,
    afterState: { testReportId: id },
  });
}

// ─── Per-case actions ───────────────────────────────────────────────────────

async function lockCase(tx: Tx, id: number): Promise<CaseRow> {
  const [row] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, id)).for("update");
  if (!row) throw new SafetyCaseError(404, "No such case.");
  return row;
}

/**
 * Send a case to NCMEC again (A13). A failed case returns to waiting, its
 * attempts and alert stamp reset, and a fresh filing job is queued — the
 * worker itself refuses it while filing is off, in test, or outside the
 * published app, so a retry never files by itself what the switches forbid.
 * Refused while automation holds the case, in manual handling, or final.
 */
export async function retryCase(id: number, reason: string, actor: SafetyActor): Promise<{ enqueued: boolean; jobId: number }> {
  const why = minReason(reason, "Say why it should be sent again, in a sentence.");
  return db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    if (!["failed", "pending", "in_progress"].includes(before.submissionStatus) || before.manuallyFiledAt) throw new SafetyCaseError(409, "This case is already filed or closed.");
    if (before.manualHandlingSince) throw new SafetyCaseError(409, "This case is in manual handling. Resume automatic handling first.");
    const hold = await automationHold(tx, before);
    if (hold) throw new SafetyCaseError(409, hold);
    const job = await enqueueSubmission(id, "production", tx);
    if (job.inserted) {
      await tx.update(ncmecReportsTable)
        .set({ submissionStatus: "pending", attemptCount: 0, alertNotifiedAt: null, finishStartedAt: null })
        .where(eq(ncmecReportsTable.id, id));
      await audit(tx, id, actor, "retry", why,
        { submissionStatus: before.submissionStatus, attemptCount: before.attemptCount, alertNotifiedAt: iso(before.alertNotifiedAt) },
        { submissionStatus: "pending", attemptCount: 0, alertNotifiedAt: null, jobId: job.jobId });
    }
    return { enqueued: job.inserted, jobId: job.jobId };
  });
}

/**
 * Send a case to NCMEC's test system (A14, July §7): the real sequence, test
 * fields only, never a filing. Only while the environment is test. Two audit
 * rows share an attempt id: this one, and the worker's when NCMEC answers
 * (July G8).
 */
export async function sendToTest(id: number, reason: string, actor: SafetyActor): Promise<{ enqueued: boolean; jobId: number }> {
  const why = minReason(reason, "Say why it is being sent to the test system, in a sentence.");
  const config = await readSubmissionConfig();
  if (config.environment !== "test") throw new SafetyCaseError(409, "The filing environment is production. Test sends are only made while it is set to test.");
  return db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    if (before.submissionStatus !== "pending" && before.submissionStatus !== "in_progress") throw new SafetyCaseError(409, "This case is already final.");
    if (before.manualHandlingSince) throw new SafetyCaseError(409, "This case is in manual handling.");
    if (before.evidenceDeletedAt) throw new SafetyCaseError(409, "This case's evidence was deleted.");
    const hold = await automationHold(tx, before);
    if (hold) throw new SafetyCaseError(409, hold);
    const attemptId = randomUUID();
    const job = await enqueueSubmission(id, "test", tx, { attemptId, actorUserId: actor.userId, actorLabel: actor.label });
    if (job.inserted) {
      await tx.insert(ncmecSafetyAuditLogTable).values({
        reportId: id, actorUserId: actor.userId, actorLabel: actor.label, action: "send_to_test_started", reason: why, attemptId,
        beforeState: { testReportId: before.testReportId, testSubmittedAt: iso(before.testSubmittedAt) }, afterState: { jobId: job.jobId },
      });
    }
    return { enqueued: job.inserted, jobId: job.jobId };
  });
}

/**
 * Settle a report an automatic attempt opened with NCMEC and nobody settled
 * (July `resolve-automated-id`; G6). Asks NCMEC by retracting it: already
 * finished means it is filed (recorded, retention from now, Q36); retracted
 * or gone means nothing was filed under it, and the case may be filed again
 * or by hand. Compare-and-set on the id the operator saw; refused while a job
 * or a /finish holds the case. NCMEC unreachable: the portal form below.
 */
export async function resolveHeldReport(id: number, observedReportId: string, reason: string, actor: SafetyActor): Promise<{ outcome: "already_filed" | "cleared" }> {
  const why = minReason(reason, "Say why, in a sentence.");
  // Checked and released before the call to NCMEC; re-checked by the writes after it.
  await db.transaction(async (tx) => assertHeld(tx, await lockCase(tx, id), observedReportId));
  let answer: number | null;
  try {
    const r = await clientFor("production").retractReport(observedReportId);
    answer = r.status === "ok" ? NCMEC_RESPONSE_CODES.SUCCESS : r.responseCode;
  } catch (err) {
    if (err instanceof ProductionRefusedError) throw new SafetyCaseError(409, err.message);
    throw err;
  }
  if (answer === NCMEC_RESPONSE_CODES.REPORT_ALREADY_FINISHED) {
    await settleHeld(id, observedReportId, "already_filed", why, actor, "NCMEC answered that the report was already finished");
    return { outcome: "already_filed" };
  }
  if (answer === NCMEC_RESPONSE_CODES.SUCCESS || answer === NCMEC_RESPONSE_CODES.REPORT_ALREADY_RETRACTED || answer === NCMEC_RESPONSE_CODES.REPORT_DOES_NOT_EXIST) {
    await settleHeld(id, observedReportId, "cleared", why, actor, `NCMEC answered ${answer}: nothing is filed under it`);
    return { outcome: "cleared" };
  }
  throw new SafetyCaseError(409, `NCMEC did not settle it (${answer ?? "no answer"}). Try again, or settle it from what NCMEC's portal shows.`);
}

/**
 * The same settlement from what David saw in NCMEC's own portal, for when its
 * service cannot answer (July `resolve-automated-id/portal`). A human
 * determination, audited as such.
 */
export async function resolveHeldReportByPortal(id: number, observedReportId: string, outcome: "already_filed" | "not_filed", reason: string, actor: SafetyActor): Promise<void> {
  const why = minReason(reason, "Say what NCMEC's portal shows, in a sentence.");
  await settleHeld(id, observedReportId, outcome === "already_filed" ? "already_filed" : "cleared", why, actor, `determined from NCMEC's portal: ${outcome}`);
}

async function assertHeld(tx: Tx, row: CaseRow, observedReportId: string): Promise<void> {
  if (!row.reportId || row.submissionStatus === "submitted") throw new SafetyCaseError(409, "This case holds no unsettled NCMEC report.");
  if (row.reportId !== observedReportId) throw new SafetyCaseError(409, "The case changed since you looked: it now holds a different report. Reload and look again.");
  await refuseWhileJobLive(tx, row.id);
}

/** Refused while a filing job (either mode) holds the case: its attempt may still change what an operator would settle. */
async function refuseWhileJobLive(tx: Tx, caseId: number): Promise<void> {
  const [live] = await tx.select({ id: asyncJobsTable.id }).from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, NCMEC_SUBMIT_QUEUE), eq(asyncJobsTable.dedupeKey, submitDedupeKey(caseId)), inArray(asyncJobsTable.status, [...IN_FLIGHT_JOB_STATUSES])))
    .limit(1);
  if (live) throw new SafetyCaseError(409, "A filing job holds this case right now. Wait for it to finish.");
}

async function settleHeld(id: number, reportId: string, outcome: "already_filed" | "cleared", why: string, actor: SafetyActor, how: string): Promise<void> {
  if (outcome === "already_filed") {
    // One transaction: the held check, the finalisation and the operator's
    // determination commit together or not at all.
    await db.transaction(async (tx) => {
      await assertHeld(tx, await lockCase(tx, id), reportId);
      if (!(await finaliseFiled(id, reportId, "confirmed", actor.label, tx))) throw new SafetyCaseError(409, "The case changed since you looked. Reload and look again.");
      await tx.insert(ncmecSafetyAuditLogTable).values({
        reportId: id, actorUserId: actor.userId, actorLabel: actor.label, action: "resolve_automated_id", reason: why,
        beforeState: { reportId }, afterState: { outcome, how },
      });
    });
    return;
  }
  await db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    await assertHeld(tx, before, reportId);
    await tx.update(ncmecReportsTable)
      .set({ reportId: null, uploadedFiles: null, finishStartedAt: null, retractedAt: sql`now()` })
      .where(eq(ncmecReportsTable.id, id));
    await audit(tx, id, actor, "resolve_automated_id", why, { reportId, submissionStatus: before.submissionStatus }, { reportId: null, outcome, how });
  });
}

/**
 * Settle a test send whose answer never came back (July
 * `resolve-test-attempt`; G6): found in NCMEC's test portal under an id, or
 * not there. Only in that state.
 */
export async function resolveTestAttempt(id: number, outcome: "found" | "not_found", testReportId: string | undefined, observedStartedAt: string, reason: string, actor: SafetyActor): Promise<void> {
  const why = minReason(reason, "Say what NCMEC's test portal shows, in a sentence.");
  const found = outcome === "found" ? testReportId?.trim() : undefined;
  if (outcome === "found" && !(found && REPORT_ID_RE.test(found))) throw new SafetyCaseError(400, "Enter the test report number the portal shows.");
  await db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    if (!(before.testSubmissionStartedAt && !before.testReportId)) throw new SafetyCaseError(409, "This case has no unsettled test send.");
    // The attempt the operator saw, and only once it has stopped (G6).
    if (iso(before.testSubmissionStartedAt) !== observedStartedAt) throw new SafetyCaseError(409, "The case changed since you looked: it now holds a different test send. Reload and look again.");
    await refuseWhileJobLive(tx, id);
    // "Found" recovers the number only: a send that never reported back never
    // persisted its number, so it never uploaded or finished, and what the
    // portal holds is at most an unfinished draft. The next test send retracts
    // it, or learns NCMEC finished it (5102), through its open-report recovery.
    const set = found ? { testReportId: found } : { testSubmissionStartedAt: null };
    await tx.update(ncmecReportsTable).set(set).where(eq(ncmecReportsTable.id, id));
    await audit(tx, id, actor, "resolve_test_attempt", why, { testSubmissionStartedAt: iso(before.testSubmissionStartedAt), testReportId: null }, { outcome, testReportId: found ?? null });
  });
}

// ─── Not reportable, and back (A8) ──────────────────────────────────────────

/**
 * The activation review's third outcome (A8): a case that is not a real case
 * is closed with a reason. Allowed from waiting, failed or manual handling;
 * refused on a filed case and whenever automation could still change it
 * (a live job, an outstanding /finish, a report NCMEC may hold, a test send
 * that did not report back). Evidence, holds and retention are untouched:
 * this is neither a filing nor leave to delete.
 */
export async function markNotReportable(id: number, reason: string, actor: SafetyActor): Promise<void> {
  const why = minReason(reason, "Say why this is not a real case, in a sentence.");
  await db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    if (before.manuallyFiledAt || before.submissionStatus === "submitted" || before.submissionStatus === "filed_manually") throw new SafetyCaseError(409, "This case is already filed.");
    if (before.submissionStatus === "not_reportable") throw new SafetyCaseError(409, "This case is already recorded as not reportable.");
    const hold = await automationHold(tx, before);
    if (hold) throw new SafetyCaseError(409, hold);
    await tx.update(ncmecReportsTable).set({ submissionStatus: "not_reportable", manualHandlingSince: null }).where(eq(ncmecReportsTable.id, id));
    await audit(tx, id, actor, "mark_not_reportable", why,
      { submissionStatus: before.submissionStatus, manualHandlingSince: iso(before.manualHandlingSince) },
      { submissionStatus: "not_reportable" });
  });
}

/**
 * Undo "not reportable". The case lands in manual handling, so a mistaken
 * reopen can never file by itself: a person files it by hand or resumes
 * automatic filing.
 */
export async function reopenCase(id: number, reason: string, actor: SafetyActor): Promise<void> {
  const why = minReason(reason, "Say why it is being reopened, in a sentence.");
  await db.transaction(async (tx) => {
    const before = await lockCase(tx, id);
    if (before.submissionStatus !== "not_reportable") throw new SafetyCaseError(409, "Only a case recorded as not reportable can be reopened.");
    await tx.update(ncmecReportsTable).set({ submissionStatus: "pending", manualHandlingSince: sql`now()`, alertNotifiedAt: null }).where(eq(ncmecReportsTable.id, id));
    await audit(tx, id, actor, "reopen", why, { submissionStatus: "not_reportable" }, { submissionStatus: "pending", manualHandling: true });
  });
}
