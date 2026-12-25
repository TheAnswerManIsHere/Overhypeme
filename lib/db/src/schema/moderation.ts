import {
  bigint,
  foreignKey,
  bigserial,
  boolean,
  check,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  integer,
} from "drizzle-orm/pg-core";
import { isNull, sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { overhypesTable } from "./overhypes";

/** Which version of the reported picture a file is; `record`: nothing says which (a case from before versions were recorded). */
export type EvidenceVersionKind = "maxed" | "page" | "record";

/**
 * One file of a child-safety case (0249, Issue #2029). Entries are appended or
 * marked, never removed or reordered: a file's number on the Safety screen is
 * its place in the list. Neither path ever leaves the server.
 */
export interface EvidenceVersion {
  version: EvidenceVersionKind;
  /** The recorded picture it is a copy of: what decides whether a case already has a version. Null when unknown. */
  source: string | null;
  /** Its restricted file; null while that version is gone. */
  path: string | null;
  /** The report whose confirmation found it gone for good; kept if it is filled in later. */
  goneReportId?: number;
  /** When it joined a case that already existed, by which report, and whether that case was already filed then. */
  added?: { at: string; reportId: number; afterFiling: boolean };
  deletedAt?: string;
}

/**
 * Quarantine ledger. Separated from `overhypes` so we can record holds that
 * happen *before* an Overhype row exists (failed Arachnid scan on upload, fal
 * safety trip during generation, classifier reject). Rows are soft-deleted
 * only — preservation rules are enforced via {@link ncmecReportsTable}.
 */
export const quarantinedOverhypesTable = pgTable("quarantined_overhypes", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  overhypeId: integer("overhype_id").references(() => overhypesTable.id, { onDelete: "set null" }),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  /** Object-storage path under the `restricted/quarantine/...` prefix. Never publicly served. */
  evidenceObjectPath: text("evidence_object_path").notNull(),
  /** Which check produced the hit. */
  source: varchar("source", { length: 20 }).notNull(),
  /** Match precision when `source = 'arachnid'`. */
  matchType: varchar("match_type", { length: 10 }),
  /** Vendor classification label when applicable. */
  classification: varchar("classification", { length: 40 }),
  classifierScore: numeric("classifier_score", { precision: 6, scale: 4 }),
  classifierModel: text("classifier_model"),
  /** Full vendor payload for audit. */
  rawResponse: jsonb("raw_response"),
  /**
   * Where the imagery came from, frozen at quarantine time. Nullable — null
   * means genuinely unknown, and the report omits the annotation rather than
   * guessing. Keep in lockstep with the CHECK constraint in 0097.
   */
  contentOrigin: varchar("content_origin", { length: 16 }).$type<ContentOrigin>(),
  /**
   * "A report is owed for this case": the reportability decision as of
   * quarantine time, frozen, written with the evidence before the report row
   * is attempted (launch Phase 14, increment 7). The daily recovery creates a
   * missing report row from this row alone.
   *
   * 0185 backfilled every existing row. Null can still arrive from a release
   * older than increment 7 during a rollout; it is read by `source`
   * (`isReportOwedSql`), as the code that wrote it would have decided.
   */
  reportIntent: boolean("report_intent"),
  /** Uploader identity as of quarantine time. Frozen here first, then copied to the report. */
  reporterSnapshot: jsonb("reporter_snapshot"),
  /** Request context captured at quarantine time, so a report can be rebuilt from this row alone. */
  requestMetadata: jsonb("request_metadata"),
  /**
   * Every file of a case made from a member's report, when its picture had
   * recorded versions (0249). Null means the case is the one file
   * `evidenceObjectPath` names; read either through `caseFiles`. The CHECK
   * keeps a list off every other source, so automatic filing, which never
   * takes `human_report`, never meets a case with more than one file.
   */
  evidenceVersions: jsonb("evidence_versions").$type<EvidenceVersion[]>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Soft-delete tombstone. Live rows have NULL. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [
  index("IDX_quarantined_user_created").on(t.userId, t.createdAt.desc()),
  index("IDX_quarantined_source_created").on(t.source, t.createdAt.desc()),
  index("IDX_quarantined_live").on(t.id).where(isNull(t.deletedAt)),
  // Mirrors 0097's raw CHECK — see the note on `ncmecReportsTable`'s indexes for
  // why an object that exists only in a numbered migration is not safe here.
  check(
    "quarantined_overhypes_content_origin_check",
    sql`${t.contentOrigin} IS NULL OR ${t.contentOrigin} IN ('generated','user_upload','stock','template','identity')`,
  ),
  // Mirrors 0249's.
  check(
    "quarantined_overhypes_evidence_versions_check",
    sql`${t.evidenceVersions} IS NULL OR (${t.source} = 'human_report' AND jsonb_typeof(${t.evidenceVersions}) = 'array' AND ${t.evidenceVersions} <> '[]'::jsonb)`,
  ),
]);

export type QuarantinedOverhype = typeof quarantinedOverhypesTable.$inferSelect;
export type InsertQuarantinedOverhype = typeof quarantinedOverhypesTable.$inferInsert;

/**
 * NCMEC CyberTipline report ledger. Real submission is out-of-band (operator
 * task); this table stubs the interface so the future submission worker is
 * a drop-in. Rows hold the evidence path that legal preservation (US 18 USC
 * § 2258A) requires us to keep for ≥90 days.
 */
export const ncmecReportsTable = pgTable("ncmec_reports", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** Tipline report id once real submission lands. NULL while `pending`. */
  reportId: varchar("report_id", { length: 64 }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  /** Which signal triggered the report. `arachnid` matches are always reported; `classifier` reports are gated by config. */
  matchSource: varchar("match_source", { length: 16 }).notNull(),
  /** Path to preserved evidence in the restricted prefix. Must NOT be publicly readable. */
  evidenceUri: text("evidence_uri").notNull(),
  /**
   * Earliest moment the evidence may be deleted. Empty until the case is filed;
   * then the filing date plus the retention period (0185; Q8: one year and 30
   * days, `EVIDENCE_RETENTION_AFTER_FILING`). Nothing deletes evidence for a
   * row where it is empty.
   */
  evidenceRetentionUntil: timestamp("evidence_retention_until", { withTimezone: true }),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  requestMetadata: jsonb("request_metadata"),
  submissionStatus: varchar("submission_status", { length: 16 })
    .notNull()
    .default("pending")
    .$type<NcmecSubmissionStatus>(),

  // ─── Submission lifecycle (0097) ──────────────────────────────────────────

  /** When `/finish` returned 0. */
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  /**
   * Stamped immediately BEFORE the `/finish` call and cleared once its outcome
   * is known. A `/finish` can outlive the lease that authorized it, so this is
   * what makes the in-flight count an issued filing rather than only an
   * unexpired lease.
   */
  finishStartedAt: timestamp("finish_started_at", { withTimezone: true }),
  /**
   * Submission attempts against NCMEC. Incremented in a fenced update
   * immediately before `/submit` — not at lease acquisition, which happens
   * before the retract-first resolution and would count attempts in which
   * nothing was ever submitted.
   */
  attemptCount: integer("attempt_count").notNull().default(0),
  lastError: text("last_error"),
  /** ISPWS response code. Classify by code, never by parsing `lastError`. */
  lastErrorCode: integer("last_error_code"),
  /** Which host received it: `test` or `production`. */
  submissionEnvironment: varchar("submission_environment", { length: 16 }),
  /** `[{ fileId, md5 }]` from `/upload`. */
  uploadedFiles: jsonb("uploaded_files"),
  retractedAt: timestamp("retracted_at", { withTimezone: true }),
  /** Fencing token for the submission window. Per-invocation, NOT a worker id. */
  submissionLeaseOwner: text("submission_lease_owner"),
  submissionLeaseUntil: timestamp("submission_lease_until", { withTimezone: true }),
  /** Filed by a human through the manual form. */
  manuallyFiledAt: timestamp("manually_filed_at", { withTimezone: true }),
  /** A test-environment submission, which is **not** a filing. */
  testSubmittedAt: timestamp("test_submitted_at", { withTimezone: true }),
  /** A `send-to-test` attempt is open. Set with a null `testReportId` means `exttest` may hold a submission whose id was lost. */
  testSubmissionStartedAt: timestamp("test_submission_started_at", { withTimezone: true }),
  /** The id `exttest` assigned, kept for debugging. */
  testReportId: varchar("test_report_id", { length: 64 }),
  /** Upstream linkage, so an orphaned quarantine row is findable by query rather than by inference. */
  /**
   * Declared in the table's extra config below rather than inline, so the constraint carries
   * the SAME NAME 0097 uses. Drizzle derives its own name from a different convention, and a
   * database that has been through both a push and the migrator ends up with two foreign keys
   * on this column — which 0097's name-matched reconciliation cannot see.
   */
  quarantineId: bigint("quarantine_id", { mode: "number" }),
  /**
   * When this row entered terminal `failed`, by the database clock. Written by
   * every path that finalizes a row `failed`, in the same transaction as the
   * status write. Also the generation marker `alertNotifiedAt` is bound to.
   */
  failedAt: timestamp("failed_at", { withTimezone: true }),
  /**
   * When an attempt last failed, terminal or not. `failedAt` covers only
   * terminal rows, so without this the admin surface cannot answer "is this row
   * failing right now?" for the retrying population — which during an outage is
   * most of the table.
   */
  lastAttemptFailedAt: timestamp("last_attempt_failed_at", { withTimezone: true }),
  /**
   * When this row's failure notification actually sent. Stamped only where
   * `(id, failedAt)` still matches, so it is never written onto a row whose
   * failure generation changed underneath the send, and cleared by every
   * transition out of `failed`. `submission_status = 'failed' AND
   * alert_notified_at IS NULL` is the durable "nobody has been told" predicate.
   */
  alertNotifiedAt: timestamp("alert_notified_at", { withTimezone: true }),
  /** Provenance, copied from the quarantine row. Keep in lockstep with 0097's CHECK. */
  contentOrigin: varchar("content_origin", { length: 16 }).$type<ContentOrigin>(),
  /** Uploader identity as of quarantine time, immutable. The single authoritative representation. */
  reporterSnapshot: jsonb("reporter_snapshot"),
  /** This row has been through the pre-activation backlog audit. */
  backlogAuditedAt: timestamp("backlog_audited_at", { withTimezone: true }),
  backlogAuditNote: text("backlog_audit_note"),
  /** An operator approved filing this legacy row with `<personOrUserReported>` omitted. Write-once. */
  identityOmissionApprovedAt: timestamp("identity_omission_approved_at", { withTimezone: true }),
  /**
   * The CyberTipline id an operator **typed** for a hand-filed report.
   *
   * Deliberately not `reportId`. `reportId` means "ISPWS returned this from our
   * own `/submit`", and the duplicate-filing guard retracts against it. An
   * operator-typed id in that column would be read as our own prior attempt: a
   * reopen would `/retract` against an id we never obtained, and if that id
   * identifies someone else's finished report the guard receives 5102,
   * concludes our attempt landed, and marks this row `submitted` — a report
   * that was never filed, made permanently final by a typo.
   */
  manualReportId: varchar("manual_report_id", { length: 64 }),

  // ─── The manual path (0185, launch Phase 14 increment 7) ──────────────────

  /** A hold stops the evidence purge. On hold while placed and not released. */
  holdPlacedAt: timestamp("hold_placed_at", { withTimezone: true }),
  holdReleasedAt: timestamp("hold_released_at", { withTimezone: true }),
  holdReason: text("hold_reason"),
  /** When the evidence purge deleted this case's preserved bytes. */
  evidenceDeletedAt: timestamp("evidence_deleted_at", { withTimezone: true }),
  /** The purge's last failure for this case, cleared when it succeeds. */
  evidenceDeletionError: text("evidence_deletion_error"),
  /** When an alert about this unfiled case was last sent; the daily re-alert reads it. */
  lastAlertedAt: timestamp("last_alerted_at", { withTimezone: true }),

  // ─── Automated filing (0189, launch Phase 14 increment 7b) ────────────────

  /**
   * The case was taken out of automatic handling so an operator can file it
   * by hand (A4). Automation never submits a case while this is set; it is
   * cleared by resuming automation, and stays on a case filed by hand.
   */
  manualHandlingSince: timestamp("manual_handling_since", { withTimezone: true }),
  /**
   * For an automated filing, what `finishedAt` is (A5): `finish` when this
   * service saw `/finish` succeed, `confirmed` when a later attempt learned
   * NCMEC had already finished it and the true moment was lost (Q36: 1).
   */
  filingTimeBasis: varchar("filing_time_basis", { length: 16 }).$type<NcmecFilingTimeBasis>(),
  /**
   * Allocated before each remote call (July gap G10). The error fields are
   * written only by an attempt at least as new as the one that last wrote
   * them, so a slow, older observation never overwrites a newer one.
   */
  attemptGeneration: integer("attempt_generation").notNull().default(0),
  lastErrorGeneration: integer("last_error_generation"),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_ncmec_status_created").on(t.submissionStatus, t.createdAt),
  // The three below are declared here as well as in 0097's raw SQL, deliberately.
  // `drizzle-kit push --force` reconciles the database to THIS snapshot and
  // auto-approves data-loss statements, so an object that exists only in a
  // numbered migration can be dropped by a push — and the hash-based migrator
  // will not recreate it, because 0097 is already recorded as applied. For an
  // index that is a correctness constraint rather than a performance one, that
  // is the difference between one report per hit and two.
  index("IDX_ncmec_nonfinal")
    .on(t.submissionStatus, t.id)
    .where(sql`${t.submissionStatus} IN ('pending','in_progress')`),
  index("IDX_ncmec_failed_unalerted")
    .on(t.id)
    .where(sql`${t.submissionStatus} = 'failed' AND ${t.alertNotifiedAt} IS NULL`),
  foreignKey({
    columns: [t.quarantineId],
    foreignColumns: [quarantinedOverhypesTable.id],
    name: "ncmec_reports_quarantine_id_fk",
  }).onDelete("set null"),
  uniqueIndex("UQ_ncmec_reports_quarantine")
    .on(t.quarantineId)
    .where(sql`${t.quarantineId} IS NOT NULL`),
  check(
    "ncmec_reports_submission_status_check",
    sql`${t.submissionStatus} IN ('pending','in_progress','submitted','filed_manually','failed','not_reportable')`,
  ),
  check(
    "ncmec_reports_filed_has_retention_check",
    sql`${t.manuallyFiledAt} IS NULL OR ${t.evidenceRetentionUntil} IS NOT NULL`,
  ),
  check(
    "ncmec_reports_filing_time_basis_check",
    sql`${t.filingTimeBasis} IS NULL OR ${t.filingTimeBasis} IN ('finish','confirmed')`,
  ),
  // 0189: a case finally submitted to NCMEC is a complete filing (A5, A12).
  check(
    "ncmec_reports_submitted_is_filed_check",
    sql`${t.submissionStatus} <> 'submitted' OR (${t.reportId} IS NOT NULL AND ${t.finishedAt} IS NOT NULL AND ${t.filingTimeBasis} IS NOT NULL AND ${t.evidenceRetentionUntil} IS NOT NULL)`,
  ),
  check(
    "ncmec_reports_content_origin_check",
    sql`${t.contentOrigin} IS NULL OR ${t.contentOrigin} IN ('generated','user_upload','stock','template','identity')`,
  ),
]);

export const NCMEC_FILING_TIME_BASES = ["finish", "confirmed"] as const;
export type NcmecFilingTimeBasis = typeof NCMEC_FILING_TIME_BASES[number];

export type NcmecReport = typeof ncmecReportsTable.$inferSelect;
export type InsertNcmecReport = typeof ncmecReportsTable.$inferInsert;

/**
 * Legal moderation source values. Keep in lockstep with the SQL CHECK constraint
 * (0043; widened by 0202). `human_report`: David confirmed a member's
 * "involves a minor" report (launch Phase 9, increment 2; Q12: 1).
 */
export const QUARANTINE_SOURCES = ["arachnid", "fal_safety", "classifier", "manual", "human_report"] as const;
export type QuarantineSource = typeof QUARANTINE_SOURCES[number];

/**
 * `human_report` cases are filed by hand only: they enter manual handling at
 * creation and the automated submitter refuses them (agreed with Phase 14 on
 * Issue #1030, 2026-12-03).
 */
export const NCMEC_MATCH_SOURCES = ["arachnid", "classifier", "human_report"] as const;
export type NcmecMatchSource = typeof NCMEC_MATCH_SOURCES[number];

/**
 * NCMEC report lifecycle. Keep in lockstep with the SQL CHECK constraint in
 * 0097 — `migrations.0097.test.ts` asserts the two agree, so the lockstep is
 * enforced rather than remembered.
 *
 * There is deliberately no `retracted` status: retraction is a step within an
 * attempt, not a place a report rests, and a status would create a non-final
 * state a crash could strand a row in, outside every reconciler repair.
 */
export const NCMEC_SUBMISSION_STATUSES = [
  "pending",
  "in_progress",
  "submitted",
  "filed_manually",
  "failed",
  "not_reportable",
] as const;
export type NcmecSubmissionStatus = typeof NCMEC_SUBMISSION_STATUSES[number];

/**
 * Statuses from which a report can never be enqueued again. A row in one of
 * these is resolved and nobody is waiting on anything.
 */
export const NCMEC_FINAL_STATUSES = [
  "submitted",
  "filed_manually",
  "failed",
  "not_reportable",
] as const satisfies readonly NcmecSubmissionStatus[];

/** The complement of {@link NCMEC_FINAL_STATUSES} — a human or a retry is still owed. */
export const NCMEC_NONFINAL_STATUSES = [
  "pending",
  "in_progress",
] as const satisfies readonly NcmecSubmissionStatus[];

/**
 * Where quarantined imagery came from. Drives the report's `<generativeAi>`
 * annotation, which is computed from this (`content_origin === 'generated'`)
 * rather than stored separately — two representations of one fact would be two
 * things that can disagree. Keep in lockstep with the CHECK constraints in 0097.
 *
 * `stock` and `template` have had no producer since launch Phase 4 deleted
 * stock photos and the gradient templates (removals 5 and 6). They stay
 * allowed on purpose: a quarantine or report row recorded before then must
 * stay valid, and narrowing a legal-evidence constraint is not a prune
 * (removal 11 kept them).
 */
export const CONTENT_ORIGINS = ["generated", "user_upload", "stock", "template", "identity"] as const;
export type ContentOrigin = typeof CONTENT_ORIGINS[number];

/**
 * Actions recordable on the safety admin surface. Every one of them alters
 * state with legal consequence, which is why the vocabulary is closed.
 */
export const NCMEC_AUDIT_ACTIONS = [
  "retry",
  "send_to_test_started",
  "send_to_test_completed",
  "backlog_audit",
  "approve_identity_omission",
  "mark_manually_filed",
  "correct_manual_filing",
  "reopen",
  "config_write",
  // 0185
  "place_hold",
  "release_hold",
  "evidence_deleted",
  "evidence_transfer_started",
  "evidence_transferred",
  // 0189
  "take_manual_handling",
  "resume_automatic",
  "acknowledge_test_filing",
  "resolve_automated_id",
  "resolve_test_attempt",
  "submission_finished",
  "submission_failed",
  // 0191
  "mark_not_reportable",
  // 0249
  "evidence_added",
] as const;
export type NcmecAuditAction = typeof NCMEC_AUDIT_ACTIONS[number];

/**
 * Append-only ledger of every mutation made through `/admin/safety`.
 *
 * Append-only is enforced by database triggers created in 0097, not by this
 * module declining to export a delete helper — a helper's absence constrains
 * nothing about a future route, migration, script, or raw Drizzle call, and
 * this table is the sole control over destructive admin actions.
 */
export const ncmecSafetyAuditLogTable = pgTable("ncmec_safety_audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /**
   * Null for config writes, which are not row-scoped.
   *
   * `restrict`, not `set null`: SET NULL is an UPDATE of this table, which the always-enabled
   * append-only trigger either rejects (making an unrelated delete fail) or — under the
   * maintenance role — permits, silently rewriting a legal record's history. A ledger a foreign
   * key can mutate is not append-only. Refusing to delete a report whose handling was logged
   * here is also correct on its own terms.
   */
  reportId: bigint("report_id", { mode: "number" }),
  /**
   * Deliberately carries no foreign key. A FK would make the ledger's contents
   * depend on the users table — ON DELETE SET NULL would erase the
   * machine-readable half of the attribution when an account is deleted, and
   * any other action would block the delete or cascade into this table.
   */
  actorUserId: varchar("actor_user_id"),
  /**
   * Human-readable actor identity as of the action. NOT NULL is load-bearing:
   * `users.email` is nullable, an admin can clear it, and the soft-delete
   * lifecycle nulls it outright, so a nullable email snapshot would leave the
   * suppression of a federal report attributed only to a user id that becomes
   * an orphaned opaque string once the account is deleted. Built at write time
   * from the first available of email, display name, or `admin:<user_id>`; if
   * even that cannot be resolved the mutation is refused rather than recorded
   * anonymously.
   */
  actorLabel: text("actor_label").notNull(),
  action: varchar("action", { length: 40 }).notNull().$type<NcmecAuditAction>(),
  /** Operator-supplied. Required for the destructive actions. */
  reason: text("reason"),
  beforeState: jsonb("before_state"),
  afterState: jsonb("after_state"),
  /** Pairs the two events of one `send-to-test` attempt. */
  attemptId: uuid("attempt_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  foreignKey({
    columns: [t.reportId],
    foreignColumns: [ncmecReportsTable.id],
    name: "ncmec_safety_audit_log_report_id_fk",
  }).onDelete("restrict"),
  index("IDX_ncmec_audit_report_created").on(t.reportId, t.createdAt.desc()),
  index("IDX_ncmec_audit_created").on(t.createdAt.desc()),
  // Declared here, not only in 0097, for the same reason the two ncmec_reports checks are:
  // `drizzle-kit push --force` reconciles the live database against THIS definition, so a
  // constraint that exists only in the migration is a data-loss statement a forced push will
  // auto-approve — dropped, and never recreated once 0097's hash is already recorded.
  // Keep the value list in lockstep with NCMEC_AUDIT_ACTIONS above and with the newest migration that rebuilds it (0249).
  check(
    "ncmec_safety_audit_log_action_check",
    sql`${t.action} IN ('retry','send_to_test_started','send_to_test_completed','backlog_audit','approve_identity_omission','mark_manually_filed','correct_manual_filing','reopen','config_write','place_hold','release_hold','evidence_deleted','evidence_transfer_started','evidence_transferred','take_manual_handling','resume_automatic','acknowledge_test_filing','resolve_automated_id','resolve_test_attempt','submission_finished','submission_failed','mark_not_reportable','evidence_added')`,
  ),
]);

export type NcmecSafetyAuditEntry = typeof ncmecSafetyAuditLogTable.$inferSelect;
export type InsertNcmecSafetyAuditEntry = typeof ncmecSafetyAuditLogTable.$inferInsert;

/** Overhype moderation lifecycle. Mirrors the CHECK constraint in 0043. */
export const OVERHYPE_STATUSES = ["live", "quarantined", "rejected"] as const;
export type OverhypeStatus = typeof OVERHYPE_STATUSES[number];

/**
 * One row per daily maintenance run (launch Phase 14, increment 6b's run
 * record, built with increment 7; 0185). The Safety screen shows the last
 * successful run; Phase 16 alerts on a missing one. Each run deletes rows
 * older than 90 days as it records itself (api-server lib/maintenanceRuns.ts).
 */
export const maintenanceRunsTable = pgTable("maintenance_runs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
  ok: boolean("ok").notNull(),
  /** Each job's outcome: name, ok, duration, its error when it failed. */
  jobs: jsonb("jobs").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_maintenance_runs_ok_finished").on(t.ok, t.finishedAt.desc()),
]);

export type MaintenanceRunRow = typeof maintenanceRunsTable.$inferSelect;
