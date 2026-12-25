/**
 * @purpose The manual child-safety path (launch Phase 14, increment 7): the case alert to a fixed safety address and the reachable admins, the daily recovery and re-alert, recording a filing, placing and releasing a hold, and the evidence purge — the only code that deletes restricted evidence. Nothing here contacts NCMEC or reads evidence bytes.
 * @subsystem legal-safety
 *
 * A "case" is an `ncmec_reports` row. Its preserved bytes are referenced by the
 * row and by its `quarantined_overhypes` row; neither path is ever returned to a
 * caller outside this module and the transfer script.
 *
 * Retention (Q8, David 2026-11-17): evidence is kept until the case is filed,
 * then for one year and 30 days after the filing (18 U.S.C. § 2258A(h) asks
 * for one year), and for as long as a hold is placed.
 */
import { db, usersTable } from "@workspace/db";
import {
  ncmecReportsTable,
  ncmecSafetyAuditLogTable,
  quarantinedOverhypesTable,
  type EvidenceVersion,
  type NcmecAuditAction,
} from "@workspace/db/schema";
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { adminNotificationEmails } from "../adminNotify";
import { sendEmail } from "../email";
import { escapeHtml } from "../htmlEscape";
import { lastMaintenanceRuns } from "../maintenanceRuns";
import { logger } from "../logger";
import { getSiteBaseUrl } from "../siteUrl";
import { hasLiveSubmitJobSql, isFiled, isFiledSql, isUnfiledSql as unfiledSql, readSubmissionConfig } from "./ncmecJobs";
import { classifyWaitingState, NCMEC_WAITING_ON_A_PERSON, type NcmecWaitingState } from "./ncmecWorker";
import { CODE_SETTINGS } from "../codeSettings";
import { caseFiles, shownFiles, type CaseEvidence, type ShownFile } from "./caseFiles";

/** The retention period after filing, as a Postgres interval (Q8: one year and 30 days). */
export const EVIDENCE_RETENTION_AFTER_FILING = "1 year 30 days";

/** Distinct cases in any 90 days above which automated filing is built (Q2). */
export const AUTOMATION_TRIGGER_CASES = 5;

/** How long after an alert the daily run alerts again about a still-unfiled case. */
const RE_ALERT_AFTER = "20 hours";

/**
 * The fixed safety address, so a recipient always exists whatever the admin
 * accounts' notification settings or the admin config hold. `legal@` forwards
 * to the operator's mailbox (Q9).
 */
export const SAFETY_ALERT_ADDRESS = "legal@overhype.me";

/**
 * Everyone a case alert goes to: the fixed address, the `ncmec_safety_alert_email`
 * setting when it holds an address (0097 seeds it empty; it is editable on the
 * Configuration screen), and every reachable admin with notifications on.
 */
export async function caseAlertRecipients(): Promise<string[]> {
  const configured = CODE_SETTINGS.ncmecSafetyAlertEmail.trim();
  const all = [SAFETY_ALERT_ADDRESS, ...(/^[^\s@]+@[^\s@]+$/.test(configured) ? [configured] : []), ...(await adminNotificationEmails())];
  return [...new Set(all.map((e) => e.toLowerCase()))];
}

/**
 * "A report is owed for this quarantined case." `report_intent` is written at
 * preservation; a null can only come from a release older than increment 7
 * during a rollout, and is read the way that release decided.
 */
export function isReportOwedSql(): SQL {
  return sql`(${quarantinedOverhypesTable.reportIntent} IS TRUE OR (${quarantinedOverhypesTable.reportIntent} IS NULL AND ${quarantinedOverhypesTable.source} = 'arachnid'))`;
}

/** A case nobody has filed yet, and which is still to be filed (7b, A12: either method). */
const isUnfiledSql = unfiledSql();

/**
 * An unfiled case the daily re-alert names (7b, A6): one waiting on a person,
 * failed, or retrying after a failed attempt (A13). A case queued or being
 * sent with nothing gone wrong yet is not alerted about.
 */
const isAlertableSql = sql`(${isUnfiledSql} AND NOT (${hasLiveSubmitJobSql()} AND ${ncmecReportsTable.lastAttemptFailedAt} IS NULL))`;

/** A hold is in place: the TypeScript form of `isOnHoldSql`. */
const isOnHold = (r: { holdPlacedAt: Date | null; holdReleasedAt: Date | null }) => r.holdPlacedAt != null && r.holdReleasedAt == null;

/** A hold is in place. */
const isOnHoldSql = sql`(${ncmecReportsTable.holdPlacedAt} IS NOT NULL AND ${ncmecReportsTable.holdReleasedAt} IS NULL)`;

// ─── Alerts ─────────────────────────────────────────────────────────────────

/** The Safety screen, as an alert links it. */
export function safetyScreenUrl(): string {
  return `${getSiteBaseUrl()}/admin/safety`;
}

/**
 * Every child-safety alert's envelope: one plain-text message (in a <pre>
 * for HTML) to each case-alert recipient. Given a transaction, the email jobs
 * are enqueued in it, so they commit with what they report; without one,
 * they are enqueued at once. Throws when an enqueue fails.
 */
export async function sendSafetyEmails(
  message: { subject: string; text: string; ref?: string },
  opts: { tx?: Tx; recipients?: string[] } = {},
): Promise<void> {
  const recipients = opts.recipients ?? await caseAlertRecipients();
  const payload = (to: string) => ({ to, kind: "admin_ncmec_alert" as const, subject: message.subject, text: message.text, html: `<pre>${escapeHtml(message.text)}</pre>`, ...(message.ref ? { ref: message.ref } : {}) });
  if (opts.tx) {
    // Under a test key too when referenced: a referenced alert is read back
    // from the queue, so its jobs must exist wherever its sender reads them.
    for (const to of recipients) await sendEmail(payload(to), opts.tx, { insertUnderTestKey: message.ref != null });
  } else {
    await Promise.all(recipients.map((to) => sendEmail(payload(to))));
  }
}

/**
 * Emails the safety address and every reachable admin with notifications on
 * about these cases, then stamps them alerted. The message names case numbers
 * and their age and links the Safety screen; it never carries an evidence
 * address or the uploader's details. Throws when a send fails, leaving the
 * cases unstamped, so the next daily run sends again.
 */
export async function sendCaseAlert(reportIds: number[]): Promise<void> {
  if (reportIds.length === 0) return;
  const cases = await db
    .select({ id: ncmecReportsTable.id, createdAt: ncmecReportsTable.createdAt })
    .from(ncmecReportsTable)
    .where(inArray(ncmecReportsTable.id, reportIds))
    .orderBy(ncmecReportsTable.createdAt);
  if (cases.length === 0) return;

  const now = Date.now();
  const lines = cases.map((c) => `  Case ${c.id} — waiting ${Math.floor((now - c.createdAt.getTime()) / 86_400_000)} day(s)`);
  const screen = safetyScreenUrl();
  const text =
    `${cases.length} child-safety case(s) are not yet filed with NCMEC's CyberTipline.\n\n` +
    `${lines.join("\n")}\n\n` +
    `Open the Safety screen to see where each stands and what it needs:\n${screen}\n\n` +
    `This alert repeats daily until each case is filed. The procedure: docs/engineering/child-safety-procedure.md.\n`;
  await sendSafetyEmails({ subject: `[Child safety] ${cases.length} case(s) to file`, text });

  await db
    .update(ncmecReportsTable)
    .set({ lastAlertedAt: new Date() })
    .where(inArray(ncmecReportsTable.id, cases.map((c) => c.id)));
}

// ─── The daily recovery ─────────────────────────────────────────────────────

export interface RecoveryResult {
  /** Report rows created for preserved cases that had none. */
  recovered: number;
  /** Cases still to be filed after recovery. */
  unfiled: number;
  /** Cases alerted on this run. */
  alerted: number;
}

/**
 * Creates any missing report row from its preserved case, then alerts about
 * every unfiled case waiting on a person, failed or retrying (A6) and not
 * alerted in the last day. Idempotent: the unique index
 * on `quarantine_id` makes a second run, or two at once, create nothing more.
 * Works after the uploader's account is deleted, because the case carries the
 * snapshot and the request context.
 */
export async function recoverChildSafetyCases(): Promise<RecoveryResult> {
  const recovered = await recoverMissingCaseRows();

  const unfiled = await db
    .select({
      id: ncmecReportsTable.id,
      alertable: sql<boolean>`${isAlertableSql}`,
      due: sql<boolean>`(${ncmecReportsTable.lastAlertedAt} IS NULL OR ${ncmecReportsTable.lastAlertedAt} < now() - ${RE_ALERT_AFTER}::interval)`,
    })
    .from(ncmecReportsTable)
    .where(isUnfiledSql);
  const due = unfiled.filter((c) => c.alertable && c.due).map((c) => c.id);

  await sendCaseAlert(due);
  return { recovered, unfiled: unfiled.length, alerted: due.length };
}

/**
 * Creates any missing report row from its preserved case. Idempotent: the
 * unique index on `quarantine_id` makes a second run, or two at once, create
 * nothing more. Returns how many it created. The reconciler runs it too, and
 * a report joining an existing case for that one case, in its transaction.
 */
export async function recoverMissingCaseRows(ex: Executor = db, quarantineId?: number): Promise<number> {
  const inserted = await ex.execute(sql`
    INSERT INTO ncmec_reports (match_source, evidence_uri, user_id, request_metadata, reporter_snapshot, content_origin, quarantine_id, submission_status, created_at, manual_handling_since)
    -- A human-confirmed case keeps its source and is recovered into manual
    -- handling, so recovery never makes it one automated filing would try
    -- (agreed with Phase 14 on Issue #1030, 2026-12-03).
    SELECT CASE quarantined_overhypes.source WHEN 'arachnid' THEN 'arachnid' WHEN 'human_report' THEN 'human_report' ELSE 'classifier' END,
           quarantined_overhypes.evidence_object_path, quarantined_overhypes.user_id, quarantined_overhypes.request_metadata,
           quarantined_overhypes.reporter_snapshot, quarantined_overhypes.content_origin, quarantined_overhypes.id, 'pending',
           -- The case's time is the upload's, not the recovery's: the incident
           -- time NCMEC is given, the age the screen shows and the 90-day count.
           quarantined_overhypes.created_at,
           CASE WHEN quarantined_overhypes.source = 'human_report' THEN quarantined_overhypes.created_at END
      FROM quarantined_overhypes
     WHERE ${isReportOwedSql()} ${quarantineId === undefined ? sql`` : sql`AND quarantined_overhypes.id = ${quarantineId}`}
       AND NOT EXISTS (SELECT 1 FROM ncmec_reports r WHERE r.quarantine_id = quarantined_overhypes.id)
    ON CONFLICT (quarantine_id) WHERE quarantine_id IS NOT NULL DO NOTHING
    RETURNING id`);
  const recovered = inserted.rows.length;
  if (recovered > 0) logger.warn({ recovered }, "[child-safety] recovered case(s) that had no report row");
  return recovered;
}

// ─── The evidence purge ─────────────────────────────────────────────────────

export interface PurgeResult {
  selected: number;
  deleted: number;
  /** Re-checked at the moment of deletion and no longer due (a hold or correction won). */
  skipped: number;
  failed: number;
}

/**
 * A case's files as they are now. Read it after taking the lock on its report
 * row, which everything that changes the list holds: a read that began before
 * the lock was granted could miss a file added meanwhile.
 */
export async function readCaseEvidence(ex: Executor, row: Pick<CaseRow, "quarantineId" | "evidenceUri" | "evidenceDeletedAt">): Promise<CaseEvidence> {
  const [q] = row.quarantineId == null ? [] : await ex.select({ versions: quarantinedOverhypesTable.evidenceVersions })
    .from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.id, row.quarantineId));
  return { versions: q?.versions ?? null, primaryPath: row.evidenceUri, deletedAt: row.evidenceDeletedAt };
}

/** Deletes one object from storage. Replaced in tests. */
export type EvidenceDeleter = (evidenceUri: string) => Promise<void>;

async function defaultDeleter(evidenceUri: string): Promise<void> {
  const { ObjectStorageService } = await import("../objectStorage");
  // The only `force: true` on restricted evidence in the codebase.
  await new ObjectStorageService().deleteObject(evidenceUri, { force: true });
}

/** A case whose evidence may be deleted now: filed (either method, A12), past its date, no hold, not yet deleted. */
const isPurgeDueSql = sql`(${isFiledSql()}
  AND ${ncmecReportsTable.evidenceRetentionUntil} IS NOT NULL
  AND ${ncmecReportsTable.evidenceRetentionUntil} < now()
  AND ${ncmecReportsTable.evidenceDeletedAt} IS NULL
  AND NOT ${isOnHoldSql})`;

/**
 * Deletes the preserved evidence of every case that is due, one case and one
 * file at a time. Each file has its own transaction: the case is locked and
 * re-checked, its list is read under that lock, the bytes are deleted, and the
 * file is marked. So a hold, a filing correction or a file added after
 * selection wins, between two files of one case too. The case is marked
 * deleted, with its audit entry, only with its last file: disposal of the
 * item's original and copies rests on that mark (`childSafetyDisposal.ts`).
 */
export async function purgeChildSafetyEvidence(deleter: EvidenceDeleter = defaultDeleter): Promise<PurgeResult> {
  const candidates = await db.select({ id: ncmecReportsTable.id }).from(ncmecReportsTable).where(isPurgeDueSql).orderBy(ncmecReportsTable.id);
  const out: PurgeResult = { selected: candidates.length, deleted: 0, skipped: 0, failed: 0 };
  for (const { id } of candidates) {
    try {
      let outcome: "more" | "deleted" | "skipped";
      do outcome = await purgeNextFile(id, deleter); while (outcome === "more");
      out[outcome] += 1;
    } catch (err) {
      out.failed += 1;
      const message = err instanceof Error ? err.message.slice(0, 300) : String(err);
      logger.error({ err, reportId: id }, "[child-safety] evidence purge failed for a case");
      await db.update(ncmecReportsTable).set({ evidenceDeletionError: message }).where(eq(ncmecReportsTable.id, id)).catch(() => {});
    }
  }
  return out;
}

/**
 * Joins the queue for a case, before its row is locked: asked for by
 * everything that decides on a case or its evidence. A row lock alone is not a
 * queue. When it is let go, one asked for that moment can be granted before
 * one that has been waiting, so a hold placed while the first of two files was
 * being deleted could lose the second (Issue #2266). This is granted in the
 * order asked, and ends with the transaction.
 */
export async function queueForCase(tx: Tx, id: number): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`child-safety-case:${id}`}))`);
}

/** Deletes one file of a due case: `more` when others are still held, `deleted` with the last. */
async function purgeNextFile(id: number, deleter: EvidenceDeleter): Promise<"more" | "deleted" | "skipped"> {
  return db.transaction(async (tx) => {
    await queueForCase(tx, id);
    const [row] = await tx.select().from(ncmecReportsTable).where(and(eq(ncmecReportsTable.id, id), isPurgeDueSql)).for("update");
    if (!row) return "skipped";
    const evidence = await readCaseEvidence(tx, row);
    const held = caseFiles(evidence).filter((f) => f.path);
    const next = held[0];
    const now = new Date();
    if (next) {
      await deleter(next.path!);
      if (evidence.versions) {
        await tx.update(quarantinedOverhypesTable)
          .set({ evidenceVersions: evidence.versions.map((v) => (v === next.entry ? { ...v, deletedAt: now.toISOString() } : v)) })
          .where(eq(quarantinedOverhypesTable.id, row.quarantineId!));
      }
    }
    if (held.length > 1) return "more";
    await tx.update(ncmecReportsTable).set({ evidenceDeletedAt: now, evidenceDeletionError: null }).where(eq(ncmecReportsTable.id, id));
    await tx.insert(ncmecSafetyAuditLogTable).values({
      reportId: id,
      actorUserId: null,
      actorLabel: "system:evidence-purge",
      action: "evidence_deleted",
      reason: "retention period after filing has passed, no hold",
      afterState: { evidenceRetentionUntil: row.evidenceRetentionUntil?.toISOString() ?? null, files: evidence.versions?.length ?? 1 },
    });
    return "deleted";
  });
}

// ─── The Safety screen's reads ──────────────────────────────────────────────

export type FilingStatus = "needs_filing" | "filed" | "not_reportable";

/** One case as the Safety screen shows it. Deliberately no evidence path. */
export interface SafetyCase {
  id: number;
  createdAt: string;
  filingStatus: FilingStatus;
  filedAt: string | null;
  ncmecReportId: string | null;
  /** How it was filed (A12): NCMEC issued the number (`automated`) or an operator typed it (`manual`). */
  filedBy: "automated" | "manual" | null;
  onHold: boolean;
  holdReason: string | null;
  evidenceRetentionUntil: string | null;
  evidenceDeletedAt: string | null;
  /** The last attempt to delete a file failed. The storage error itself can name a path, so it stays in the log and the row. */
  evidenceDeletionFailed: boolean;
  /** Each file the case holds, held, or never could: numbered, in words. */
  files: ShownFile[];
  lastAlertedAt: string | null;
  /** What David types into NCMEC's form. */
  report: {
    incidentAt: string;
    matchSource: string;
    uploaderEmail: string | null;
    uploaderDisplayName: string | null;
    uploaderAccountId: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    /** True when the account was deleted before the case was filed; the details above are as of the upload. */
    accountDeleted: boolean;
  };
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function listSafetyCases(): Promise<SafetyCase[]> {
  return (await readSafetyCases()).cases;
}

/**
 * The case rows, read once: each case's display, and the full row its filing
 * state is derived from (`caseAutomation`). One read, so the two never come
 * from different moments (PR #1450 round 4's recorded gap).
 */
export async function readSafetyCases(ex: Executor = db): Promise<{ cases: SafetyCase[]; rows: CaseRow[] }> {
  const read = await ex
    .select({
      row: ncmecReportsTable,
      quarantineSnapshot: quarantinedOverhypesTable.reporterSnapshot,
      quarantineMetadata: quarantinedOverhypesTable.requestMetadata,
      evidenceVersions: quarantinedOverhypesTable.evidenceVersions,
    })
    .from(ncmecReportsTable)
    .leftJoin(quarantinedOverhypesTable, eq(quarantinedOverhypesTable.id, ncmecReportsTable.quarantineId))
    .orderBy(desc(ncmecReportsTable.createdAt));
  const rows = read.map((x) => ({ ...x.row, quarantineSnapshot: x.quarantineSnapshot, quarantineMetadata: x.quarantineMetadata, evidenceVersions: x.evidenceVersions }));
  return { cases: rows.map(toSafetyCase), rows: read.map((x) => x.row) };
}

function toSafetyCase(r: CaseRow & { quarantineSnapshot: unknown; quarantineMetadata: unknown; evidenceVersions: EvidenceVersion[] | null }): SafetyCase {
  const snap = (r.reporterSnapshot ?? r.quarantineSnapshot ?? {}) as Record<string, unknown>;
  const meta = (r.requestMetadata ?? r.quarantineMetadata ?? {}) as Record<string, unknown>;
  // Mirrors `isUnfiledSql` (A12): unfiled is "needs_filing".
  const filingStatus: FilingStatus = r.submissionStatus === "not_reportable"
    ? "not_reportable"
    : isFiled(r) ? "filed" : "needs_filing";
  // Filed by hand wins over an automated id (a typed id is the operator's statement).
  const automated = !r.manuallyFiledAt && r.submissionStatus === "submitted";
  const onHold = isOnHold(r);
  const accountId = str(snap.espIdentifier) ?? r.userId;
  return {
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    filingStatus,
    filedAt: iso(r.manuallyFiledAt ?? (automated ? r.finishedAt : null)),
    ncmecReportId: r.manualReportId ?? (automated ? r.reportId : null),
    filedBy: filingStatus !== "filed" ? null : automated ? "automated" : "manual",
    onHold,
    holdReason: onHold ? r.holdReason : null,
    evidenceRetentionUntil: iso(r.evidenceRetentionUntil),
    evidenceDeletedAt: iso(r.evidenceDeletedAt),
    evidenceDeletionFailed: r.evidenceDeletionError != null,
    files: shownFiles({ versions: r.evidenceVersions, primaryPath: r.evidenceUri, deletedAt: r.evidenceDeletedAt }),
    lastAlertedAt: iso(r.lastAlertedAt),
    report: {
      incidentAt: r.createdAt.toISOString(),
      matchSource: r.matchSource,
      uploaderEmail: str(snap.email),
      uploaderDisplayName: str(snap.displayName),
      uploaderAccountId: accountId,
      ipAddress: str(meta.ip),
      userAgent: str(meta.userAgent),
      accountDeleted: accountId != null && r.userId == null,
    },
  };
}

export interface SafetySummary {
  needsFiling: number;
  /** Distinct cases created in the last 90 days, the automation trigger's count. */
  casesLast90Days: number;
  automationTrigger: number;
  automationTriggerPassed: boolean;
  lastSuccessfulRunAt: string | null;
  lastRunAt: string | null;
  lastRunOk: boolean | null;
  safetyAlertAddress: string;
}

export async function safetySummary(ex: Executor = db): Promise<SafetySummary> {
  const [[counts], runs] = await Promise.all([
    ex
      .select({
        needsFiling: sql<number>`(count(*) FILTER (WHERE ${isUnfiledSql}))::int`,
        recent: sql<number>`(count(*) FILTER (WHERE ${ncmecReportsTable.createdAt} > now() - interval '90 days' AND ${ncmecReportsTable.submissionStatus} <> 'not_reportable'))::int`,
      })
      .from(ncmecReportsTable),
    lastMaintenanceRuns(ex),
  ]);
  return {
    needsFiling: counts!.needsFiling,
    casesLast90Days: counts!.recent,
    automationTrigger: AUTOMATION_TRIGGER_CASES,
    automationTriggerPassed: counts!.recent > AUTOMATION_TRIGGER_CASES,
    lastSuccessfulRunAt: iso(runs.lastSuccessfulRunAt),
    lastRunAt: iso(runs.lastRunAt),
    lastRunOk: runs.lastRunOk,
    safetyAlertAddress: SAFETY_ALERT_ADDRESS,
  };
}

// ─── The Safety screen's writes ─────────────────────────────────────────────

export interface SafetyActor {
  userId: string;
  label: string;
}

export class SafetyCaseError extends Error {
  constructor(public readonly status: 400 | 404 | 409, message: string) {
    super(message);
  }
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

export async function audit(
  tx: Tx,
  reportId: number,
  actor: SafetyActor,
  action: NcmecAuditAction,
  reason: string | null,
  beforeState: unknown,
  afterState: unknown,
) {
  await tx.insert(ncmecSafetyAuditLogTable).values({ reportId, actorUserId: actor.userId, actorLabel: actor.label, action, reason, beforeState, afterState });
}

/** A CyberTipline report id: what NCMEC issues is numeric; allow letters and dashes, nothing else. */
export const REPORT_ID_RE = /^[A-Za-z0-9-]{3,64}$/;

/**
 * Records a filing: the NCMEC report id (typed twice, compared here) and the
 * day it was filed. Sets the retention date to the filing plus the retention
 * period and writes the audit log, in one transaction. Recording over an
 * existing filing is a correction and needs a reason; it is a second audited
 * entry, never an overwrite without trace.
 */
export async function recordFiling(
  reportId: number,
  input: { ncmecReportId: string; ncmecReportIdConfirm: string; filedOn?: string; reason?: string },
  actor: SafetyActor,
): Promise<void> {
  const ncmecId = input.ncmecReportId.trim();
  if (!REPORT_ID_RE.test(ncmecId)) throw new SafetyCaseError(400, "Enter the report number NCMEC gave you (letters, digits and dashes only).");
  if (ncmecId !== input.ncmecReportIdConfirm.trim()) throw new SafetyCaseError(400, "The two report numbers don't match. Nothing was saved.");
  let filedAt = new Date();
  if (input.filedOn) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.filedOn)) throw new SafetyCaseError(400, "Enter the filing date as YYYY-MM-DD.");
    filedAt = new Date(`${input.filedOn}T12:00:00Z`);
    if (Number.isNaN(filedAt.getTime()) || filedAt.getTime() > Date.now() + 86_400_000) throw new SafetyCaseError(400, "The filing date can't be in the future.");
  }

  await db.transaction(async (tx) => {
    await queueForCase(tx, reportId);
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    if (before.submissionStatus === "not_reportable") throw new SafetyCaseError(409, "This case was recorded as not reportable.");
    await refuseWhileAutomationHolds(tx, before);
    // By calendar day: a case is filed on or after the day it was found. The
    // admin's day can be a day behind UTC, so a day's grace.
    const earliest = new Date(before.createdAt.getTime() - 86_400_000).toISOString().slice(0, 10);
    if (input.filedOn && input.filedOn < earliest) throw new SafetyCaseError(400, "The filing date is before the case existed.");
    const isCorrection = before.manuallyFiledAt != null;
    const reason = input.reason?.trim() || null;
    if (isCorrection && !reason) throw new SafetyCaseError(400, "This case is already filed. Say why you're correcting it.");
    const [after] = await tx
      .update(ncmecReportsTable)
      .set({
        manuallyFiledAt: filedAt,
        manualReportId: ncmecId,
        submissionStatus: "filed_manually",
        // Out of `failed` (July N3): the alert stamp described that failure.
        alertNotifiedAt: null,
        evidenceRetentionUntil: sql`${filedAt.toISOString()}::timestamptz + ${EVIDENCE_RETENTION_AFTER_FILING}::interval`,
      })
      .where(eq(ncmecReportsTable.id, reportId))
      .returning({ manuallyFiledAt: ncmecReportsTable.manuallyFiledAt, manualReportId: ncmecReportsTable.manualReportId, evidenceRetentionUntil: ncmecReportsTable.evidenceRetentionUntil });
    await audit(
      tx, reportId, actor, isCorrection ? "correct_manual_filing" : "mark_manually_filed", reason,
      { manuallyFiledAt: iso(before.manuallyFiledAt), manualReportId: before.manualReportId, evidenceRetentionUntil: iso(before.evidenceRetentionUntil), submissionStatus: before.submissionStatus },
      { manuallyFiledAt: iso(after!.manuallyFiledAt), manualReportId: after!.manualReportId, evidenceRetentionUntil: iso(after!.evidenceRetentionUntil), submissionStatus: "filed_manually" },
    );
  });
}

// ─── Manual handling (7b, A4) ───────────────────────────────────────────────

export type CaseRow = typeof ncmecReportsTable.$inferSelect;

/**
 * Why automatic filing still holds this case, or null when it does not: a
 * filing job is queued or running, a `/finish` is outstanding, a report is
 * open with NCMEC under the case, or a test send's outcome is unknown. An
 * operator filing by hand while any of these stands could file the case twice.
 */
export async function automationHold(tx: Tx, row: CaseRow): Promise<string | null> {
  if (row.finishStartedAt) return "NCMEC may be finishing this case's report right now. Wait for it to finish.";
  const [live] = await tx
    .select({ live: sql<boolean>`${hasLiveSubmitJobSql()}` })
    .from(ncmecReportsTable)
    .where(eq(ncmecReportsTable.id, row.id));
  if (live?.live) return "This case is queued or being sent to NCMEC. Wait for it to finish.";
  // Whatever the case's status, failed included: an automatic attempt opened
  // this report with NCMEC and its outcome was never settled, so NCMEC may
  // already hold it as filed (July §5.8: a non-null report id not resolved).
  if (row.reportId && row.submissionStatus !== "submitted") {
    return `NCMEC holds report ${row.reportId} for this case from an automatic attempt that was never settled; it may already be filed. It has to be resolved with NCMEC before the case is filed by hand.`;
  }
  if (row.testSubmissionStartedAt && !row.testReportId) return "A test send of this case did not report back. Wait for it to be resolved.";
  return null;
}

/**
 * "Record a filing" on a case automation could still file (A4): allowed when
 * the case is in manual handling, failed, or otherwise waiting on a person,
 * and never while automation holds it. A case NCMEC already holds as filed
 * automatically is refused outright.
 */
async function refuseWhileAutomationHolds(tx: Tx, row: CaseRow): Promise<void> {
  if (row.submissionStatus === "submitted") throw new SafetyCaseError(409, `This case was already filed with NCMEC automatically (report ${row.reportId}).`);
  if (row.manuallyFiledAt || row.submissionStatus === "filed_manually" || row.submissionStatus === "failed" || row.manualHandlingSince) {
    const hold = await automationHold(tx, row);
    if (hold) throw new SafetyCaseError(409, hold);
    return;
  }
  const hold = await automationHold(tx, row);
  if (hold) throw new SafetyCaseError(409, hold);
  const state: NcmecWaitingState = classifyWaitingState(row, null, await readSubmissionConfig());
  if (!(NCMEC_WAITING_ON_A_PERSON as readonly NcmecWaitingState[]).includes(state)) {
    throw new SafetyCaseError(409, "This case is due to be filed automatically. Take it into manual handling first if you are filing it by hand.");
  }
}

/** The statuses a case can be taken into manual handling from, and resumed in: not yet filed, or failed. */
const MANUAL_HANDLING_STATUSES = new Set<string>(["pending", "in_progress", "failed"]);

/**
 * Take a case out of automatic handling so an operator can file it by hand
 * (A4). Refused on a final case, and while automation still holds it; audited.
 */
export async function takeManualHandling(reportId: number, reason: string, actor: SafetyActor): Promise<void> {
  const why = reason.trim();
  if (!why) throw new SafetyCaseError(400, "Say why this case is being filed by hand.");
  await db.transaction(async (tx) => {
    await queueForCase(tx, reportId);
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    if (!MANUAL_HANDLING_STATUSES.has(before.submissionStatus)) {
      throw new SafetyCaseError(409, "This case is already final.");
    }
    if (before.manualHandlingSince) throw new SafetyCaseError(409, "This case is already in manual handling.");
    const hold = await automationHold(tx, before);
    if (hold) throw new SafetyCaseError(409, hold);
    const now = new Date();
    await tx.update(ncmecReportsTable).set({ manualHandlingSince: now }).where(eq(ncmecReportsTable.id, reportId));
    await audit(tx, reportId, actor, "take_manual_handling", why, { manualHandlingSince: null, submissionStatus: before.submissionStatus }, { manualHandlingSince: now.toISOString() });
  });
}

/** Hand a case in manual handling back to automatic filing (A4); audited. Not once it is filed. */
export async function resumeAutomatic(reportId: number, reason: string, actor: SafetyActor): Promise<void> {
  const why = reason.trim();
  if (!why) throw new SafetyCaseError(400, "Say why automatic filing should resume.");
  await db.transaction(async (tx) => {
    await queueForCase(tx, reportId);
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    if (!before.manualHandlingSince) throw new SafetyCaseError(409, "This case is not in manual handling.");
    if (before.matchSource === "human_report") throw new SafetyCaseError(409, "A case confirmed from a member's report is filed by hand; it cannot go to automatic filing.");
    // The statuses taking it accepts, so a case can always come back the way
    // it went in. A failed case returns to failed: sending it again is Retry's
    // job (A13), never a side effect of undoing manual handling.
    if (before.manuallyFiledAt || !MANUAL_HANDLING_STATUSES.has(before.submissionStatus)) {
      throw new SafetyCaseError(409, "This case is already filed or closed; there is nothing to resume.");
    }
    await tx.update(ncmecReportsTable).set({ manualHandlingSince: null }).where(eq(ncmecReportsTable.id, reportId));
    await audit(tx, reportId, actor, "resume_automatic", why, { manualHandlingSince: iso(before.manualHandlingSince) }, { manualHandlingSince: null });
  });
}

/** Places a hold (with a reason) or releases one. A held case's evidence is never purged. */
export async function setHold(reportId: number, place: boolean, reason: string, actor: SafetyActor): Promise<void> {
  const why = reason.trim();
  if (!why) throw new SafetyCaseError(400, place ? "Say why the evidence must be held." : "Say why the hold is being released.");
  await db.transaction(async (tx) => {
    await queueForCase(tx, reportId);
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    const onHold = isOnHold(before);
    if (place && onHold) throw new SafetyCaseError(409, "This case is already on hold.");
    if (!place && !onHold) throw new SafetyCaseError(409, "This case has no hold to release.");
    if (place && before.evidenceDeletedAt) throw new SafetyCaseError(409, "This case's evidence was already deleted; there is nothing to hold.");
    const now = new Date();
    const set = place ? { holdPlacedAt: now, holdReleasedAt: null, holdReason: why } : { holdReleasedAt: now };
    await tx.update(ncmecReportsTable).set(set).where(eq(ncmecReportsTable.id, reportId));
    await audit(
      tx, reportId, actor, place ? "place_hold" : "release_hold", why,
      { holdPlacedAt: iso(before.holdPlacedAt), holdReleasedAt: iso(before.holdReleasedAt), holdReason: before.holdReason },
      place ? { holdPlacedAt: now.toISOString(), holdReleasedAt: null, holdReason: why } : { holdPlacedAt: iso(before.holdPlacedAt), holdReleasedAt: now.toISOString(), holdReason: before.holdReason },
    );
  });
}

/** The audit label for an admin: email, else display name, else `admin:<id>`. Null when the account cannot be found. */
export async function resolveSafetyActor(userId: string): Promise<SafetyActor | null> {
  const [u] = await db.select({ email: usersTable.email, displayName: usersTable.displayName }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!u) return null;
  return { userId, label: u.email || u.displayName || `admin:${userId}` };
}
