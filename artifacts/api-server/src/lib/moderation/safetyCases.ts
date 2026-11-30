/**
 * @purpose The manual child-safety path (launch Phase 14, increment 7): the case alert to a fixed safety address and the reachable admins, the daily recovery and re-alert, recording a filing, placing and releasing a hold, and the evidence purge — the only code that deletes restricted evidence. Nothing here contacts NCMEC or reads evidence bytes.
 * @subsystem legal-safety
 *
 * A "case" is an `ncmec_reports` row. Its preserved bytes are referenced by the
 * row and by its `quarantined_memes` row; neither path is ever returned to a
 * caller outside this module and the transfer script.
 *
 * Retention (Q8, David 2026-11-17): evidence is kept until the case is filed,
 * then for one year and 30 days after the filing (18 U.S.C. § 2258A(h) asks
 * for one year), and for as long as a hold is placed.
 */
import { db, usersTable } from "@workspace/db";
import {
  maintenanceRunsTable,
  ncmecReportsTable,
  ncmecSafetyAuditLogTable,
  quarantinedMemesTable,
  type NcmecAuditAction,
} from "@workspace/db/schema";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { isReachableAdminSql } from "../adminIdentity";
import { sendEmail } from "../email";
import { logger } from "../logger";
import { getSiteBaseUrl } from "../siteUrl";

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
  const { getConfigString } = await import("../adminConfig");
  const configured = (await getConfigString("ncmec_safety_alert_email", "")).trim();
  const admins = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(and(isReachableAdminSql(), eq(usersTable.adminNotifications, true)));
  const all = [SAFETY_ALERT_ADDRESS, ...(/^[^\s@]+@[^\s@]+$/.test(configured) ? [configured] : []), ...admins.map((a) => a.email).filter((e): e is string => !!e)];
  return [...new Set(all.map((e) => e.toLowerCase()))];
}

/**
 * "A report is owed for this quarantined case." `report_intent` is written at
 * preservation; a null can only come from a release older than increment 7
 * during a rollout, and is read the way that release decided.
 */
export function isReportOwedSql(): SQL {
  return sql`(${quarantinedMemesTable.reportIntent} IS TRUE OR (${quarantinedMemesTable.reportIntent} IS NULL AND ${quarantinedMemesTable.source} = 'arachnid'))`;
}

/** A case nobody has filed yet, and which is still to be filed. */
const isUnfiledSql = sql`(${ncmecReportsTable.manuallyFiledAt} IS NULL AND ${ncmecReportsTable.submissionStatus} NOT IN ('submitted','filed_manually','not_reportable'))`;

/** A hold is in place. */
const isOnHoldSql = sql`(${ncmecReportsTable.holdPlacedAt} IS NOT NULL AND ${ncmecReportsTable.holdReleasedAt} IS NULL)`;

// ─── Alerts ─────────────────────────────────────────────────────────────────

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
    .where(sql`${ncmecReportsTable.id} = ANY(${sql.raw(`ARRAY[${reportIds.map((n) => Math.trunc(n)).join(",")}]::bigint[]`)})`)
    .orderBy(ncmecReportsTable.createdAt);
  if (cases.length === 0) return;

  const recipients = await caseAlertRecipients();

  const now = Date.now();
  const lines = cases.map((c) => `  Case ${c.id} — waiting ${Math.floor((now - c.createdAt.getTime()) / 86_400_000)} day(s)`);
  const screen = `${getSiteBaseUrl()}/admin/safety`;
  const text =
    `${cases.length} child-safety case(s) need a CyberTipline report.\n\n` +
    `${lines.join("\n")}\n\n` +
    `Open the Safety screen to see what to type into NCMEC's form and to record the filing:\n${screen}\n\n` +
    `This alert repeats daily until each case is filed. The procedure: docs/engineering/child-safety-procedure.md.\n`;
  const subject = `[Child safety] ${cases.length} case(s) to file`;
  await Promise.all(recipients.map((to) => sendEmail({ to, kind: "admin_ncmec_alert", subject, text, html: `<pre>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>` })));

  await db
    .update(ncmecReportsTable)
    .set({ lastAlertedAt: new Date() })
    .where(sql`${ncmecReportsTable.id} = ANY(${sql.raw(`ARRAY[${cases.map((c) => c.id).join(",")}]::bigint[]`)})`);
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
 * every unfiled case not alerted in the last day. Idempotent: the unique index
 * on `quarantine_id` makes a second run, or two at once, create nothing more.
 * Works after the uploader's account is deleted, because the case carries the
 * snapshot and the request context.
 */
export async function recoverChildSafetyCases(): Promise<RecoveryResult> {
  const inserted = await db.execute(sql`
    INSERT INTO ncmec_reports (match_source, evidence_uri, user_id, request_metadata, reporter_snapshot, content_origin, quarantine_id, submission_status)
    SELECT CASE WHEN quarantined_memes.source = 'arachnid' THEN 'arachnid' ELSE 'classifier' END,
           quarantined_memes.evidence_object_path, quarantined_memes.user_id, quarantined_memes.request_metadata,
           quarantined_memes.reporter_snapshot, quarantined_memes.content_origin, quarantined_memes.id, 'pending'
      FROM quarantined_memes
     WHERE ${isReportOwedSql()}
       AND quarantined_memes.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM ncmec_reports r WHERE r.quarantine_id = quarantined_memes.id)
    ON CONFLICT (quarantine_id) WHERE quarantine_id IS NOT NULL DO NOTHING
    RETURNING id`);
  const recovered = inserted.rows.length;
  if (recovered > 0) logger.warn({ recovered }, "[child-safety] recovered case(s) that had no report row");

  const due = await db
    .select({ id: ncmecReportsTable.id })
    .from(ncmecReportsTable)
    .where(and(isUnfiledSql, sql`(${ncmecReportsTable.lastAlertedAt} IS NULL OR ${ncmecReportsTable.lastAlertedAt} < now() - ${RE_ALERT_AFTER}::interval)`));
  const [{ unfiled }] = await db.select({ unfiled: sql<number>`count(*)::int` }).from(ncmecReportsTable).where(isUnfiledSql);

  await sendCaseAlert(due.map((d) => d.id));
  return { recovered, unfiled, alerted: due.length };
}

// ─── The evidence purge ─────────────────────────────────────────────────────

export interface PurgeResult {
  selected: number;
  deleted: number;
  /** Re-checked at the moment of deletion and no longer due (a hold or correction won). */
  skipped: number;
  failed: number;
}

/** Deletes one object from storage. Replaced in tests. */
export type EvidenceDeleter = (evidenceUri: string) => Promise<void>;

async function defaultDeleter(evidenceUri: string): Promise<void> {
  const { ObjectStorageService } = await import("../objectStorage");
  // The only `force: true` on restricted evidence in the codebase.
  await new ObjectStorageService().deleteObject(evidenceUri, { force: true });
}

/** A case whose evidence may be deleted now: filed, past its date, no hold, not yet deleted. */
const isPurgeDueSql = sql`(${ncmecReportsTable.manuallyFiledAt} IS NOT NULL
  AND ${ncmecReportsTable.evidenceRetentionUntil} IS NOT NULL
  AND ${ncmecReportsTable.evidenceRetentionUntil} < now()
  AND ${ncmecReportsTable.evidenceDeletedAt} IS NULL
  AND NOT ${isOnHoldSql})`;

/**
 * Deletes the preserved evidence of every case that is due, one at a time.
 * Each case is locked and re-checked inside its own transaction before the
 * bytes are deleted, so a hold or a filing correction placed after selection
 * wins. The outcome is recorded on the case and in the audit log.
 */
export async function purgeChildSafetyEvidence(deleter: EvidenceDeleter = defaultDeleter): Promise<PurgeResult> {
  const candidates = await db.select({ id: ncmecReportsTable.id }).from(ncmecReportsTable).where(isPurgeDueSql).orderBy(ncmecReportsTable.id);
  const out: PurgeResult = { selected: candidates.length, deleted: 0, skipped: 0, failed: 0 };
  for (const { id } of candidates) {
    try {
      const outcome = await db.transaction(async (tx) => {
        const [row] = await tx
          .select({ id: ncmecReportsTable.id, evidenceUri: ncmecReportsTable.evidenceUri, evidenceRetentionUntil: ncmecReportsTable.evidenceRetentionUntil })
          .from(ncmecReportsTable)
          .where(and(eq(ncmecReportsTable.id, id), isPurgeDueSql))
          .for("update");
        if (!row) return "skipped" as const;
        await deleter(row.evidenceUri);
        await tx.update(ncmecReportsTable).set({ evidenceDeletedAt: new Date(), evidenceDeletionError: null }).where(eq(ncmecReportsTable.id, id));
        await tx.insert(ncmecSafetyAuditLogTable).values({
          reportId: id,
          actorUserId: null,
          actorLabel: "system:evidence-purge",
          action: "evidence_deleted",
          reason: "retention period after filing has passed, no hold",
          afterState: { evidenceRetentionUntil: row.evidenceRetentionUntil?.toISOString() ?? null },
        });
        return "deleted" as const;
      });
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

// ─── The Safety screen's reads ──────────────────────────────────────────────

export type FilingStatus = "needs_filing" | "filed" | "not_reportable";

/** One case as the Safety screen shows it. Deliberately no evidence path. */
export interface SafetyCase {
  id: number;
  createdAt: string;
  filingStatus: FilingStatus;
  filedAt: string | null;
  ncmecReportId: string | null;
  onHold: boolean;
  holdReason: string | null;
  evidenceRetentionUntil: string | null;
  evidenceDeletedAt: string | null;
  evidenceDeletionError: string | null;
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

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function listSafetyCases(): Promise<SafetyCase[]> {
  const rows = await db
    .select({
      id: ncmecReportsTable.id,
      createdAt: ncmecReportsTable.createdAt,
      submissionStatus: ncmecReportsTable.submissionStatus,
      manuallyFiledAt: ncmecReportsTable.manuallyFiledAt,
      manualReportId: ncmecReportsTable.manualReportId,
      holdPlacedAt: ncmecReportsTable.holdPlacedAt,
      holdReleasedAt: ncmecReportsTable.holdReleasedAt,
      holdReason: ncmecReportsTable.holdReason,
      evidenceRetentionUntil: ncmecReportsTable.evidenceRetentionUntil,
      evidenceDeletedAt: ncmecReportsTable.evidenceDeletedAt,
      evidenceDeletionError: ncmecReportsTable.evidenceDeletionError,
      lastAlertedAt: ncmecReportsTable.lastAlertedAt,
      matchSource: ncmecReportsTable.matchSource,
      userId: ncmecReportsTable.userId,
      reporterSnapshot: ncmecReportsTable.reporterSnapshot,
      requestMetadata: ncmecReportsTable.requestMetadata,
      quarantineSnapshot: quarantinedMemesTable.reporterSnapshot,
      quarantineMetadata: quarantinedMemesTable.requestMetadata,
    })
    .from(ncmecReportsTable)
    .leftJoin(quarantinedMemesTable, eq(quarantinedMemesTable.id, ncmecReportsTable.quarantineId))
    .orderBy(desc(ncmecReportsTable.createdAt));

  return rows.map((r) => {
    const snap = (r.reporterSnapshot ?? r.quarantineSnapshot ?? {}) as Record<string, unknown>;
    const meta = (r.requestMetadata ?? r.quarantineMetadata ?? {}) as Record<string, unknown>;
    const filingStatus: FilingStatus = r.submissionStatus === "not_reportable"
      ? "not_reportable"
      : r.manuallyFiledAt || r.submissionStatus === "submitted" || r.submissionStatus === "filed_manually" ? "filed" : "needs_filing";
    const accountId = str(snap.espIdentifier) ?? r.userId;
    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      filingStatus,
      filedAt: iso(r.manuallyFiledAt),
      ncmecReportId: r.manualReportId,
      onHold: r.holdPlacedAt != null && r.holdReleasedAt == null,
      holdReason: r.holdPlacedAt != null && r.holdReleasedAt == null ? r.holdReason : null,
      evidenceRetentionUntil: iso(r.evidenceRetentionUntil),
      evidenceDeletedAt: iso(r.evidenceDeletedAt),
      evidenceDeletionError: r.evidenceDeletionError,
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
  });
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

export async function safetySummary(): Promise<SafetySummary> {
  const [{ needsFiling }] = await db.select({ needsFiling: sql<number>`count(*)::int` }).from(ncmecReportsTable).where(isUnfiledSql);
  const [{ recent }] = await db
    .select({ recent: sql<number>`count(*)::int` })
    .from(ncmecReportsTable)
    .where(sql`${ncmecReportsTable.createdAt} > now() - interval '90 days' AND ${ncmecReportsTable.submissionStatus} <> 'not_reportable'`);
  const [lastOk] = await db.select({ at: maintenanceRunsTable.finishedAt }).from(maintenanceRunsTable).where(eq(maintenanceRunsTable.ok, true)).orderBy(desc(maintenanceRunsTable.finishedAt)).limit(1);
  const [last] = await db.select({ at: maintenanceRunsTable.finishedAt, ok: maintenanceRunsTable.ok }).from(maintenanceRunsTable).orderBy(desc(maintenanceRunsTable.finishedAt)).limit(1);
  return {
    needsFiling,
    casesLast90Days: recent,
    automationTrigger: AUTOMATION_TRIGGER_CASES,
    automationTriggerPassed: recent > AUTOMATION_TRIGGER_CASES,
    lastSuccessfulRunAt: iso(lastOk?.at ?? null),
    lastRunAt: iso(last?.at ?? null),
    lastRunOk: last?.ok ?? null,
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

async function audit(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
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
const REPORT_ID_RE = /^[A-Za-z0-9-]{3,64}$/;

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
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    if (before.submissionStatus === "not_reportable") throw new SafetyCaseError(409, "This case was recorded as not reportable.");
    // By calendar day (UTC): a case is filed on or after the day it was found.
    if (input.filedOn && input.filedOn < before.createdAt.toISOString().slice(0, 10)) throw new SafetyCaseError(400, "The filing date is before the case existed.");
    const isCorrection = before.manuallyFiledAt != null;
    const reason = input.reason?.trim() || null;
    if (isCorrection && !reason) throw new SafetyCaseError(400, "This case is already filed. Say why you're correcting it.");
    const [after] = await tx
      .update(ncmecReportsTable)
      .set({
        manuallyFiledAt: filedAt,
        manualReportId: ncmecId,
        submissionStatus: "filed_manually",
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

/** Places a hold (with a reason) or releases one. A held case's evidence is never purged. */
export async function setHold(reportId: number, place: boolean, reason: string, actor: SafetyActor): Promise<void> {
  const why = reason.trim();
  if (!why) throw new SafetyCaseError(400, place ? "Say why the evidence must be held." : "Say why the hold is being released.");
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, reportId)).for("update");
    if (!before) throw new SafetyCaseError(404, "No such case.");
    const onHold = before.holdPlacedAt != null && before.holdReleasedAt == null;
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

/** Records a maintenance run, for the Safety screen and Phase 16's alert. */
export async function recordMaintenanceRun(run: { startedAt: string; finishedAt: string; ok: boolean; jobs: unknown }): Promise<void> {
  await db.insert(maintenanceRunsTable).values({ startedAt: new Date(run.startedAt), finishedAt: new Date(run.finishedAt), ok: run.ok, jobs: run.jobs });
}

