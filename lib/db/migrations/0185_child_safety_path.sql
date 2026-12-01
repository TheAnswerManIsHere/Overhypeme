-- The child-safety path (launch Phase 14, increment 7; plan
-- docs/plans/PLAN_PHASE14_COMPLIANCE.md, "Data Model and Migration Impact",
-- approved by David 2026-11-17, Issue #1030). EXPAND only: no drop, no rename,
-- no NOT NULL added. The previous release keeps working on this schema: it
-- writes none of the new columns, and the one column it writes differently
-- (evidence_retention_until, now NULL on its inserts instead of a default
-- date) is read by nothing in that release.
--
-- 1. quarantined_memes.report_intent — "a report is owed for this case" —
--    backfilled from the reporting rule the code has always applied, plus any
--    row that already has a report linked to it. The column, the reporter
--    snapshot and the request context already exist (0097); from this
--    release they are written at preservation, before the report row is
--    attempted, so a case can be recovered from this row alone.
--
-- 2. ncmec_reports.evidence_retention_until changes meaning: empty until the
--    case is filed, then the filing date plus the retention period (Q8: one
--    year and 30 days). Its default (created + 90 days) and NOT NULL are
--    dropped, and every unfiled row is set to NULL. A manually filed row gets
--    its date from its filing. Rows the unwired automatic client marked
--    'submitted' (none are expected; it has never run) keep what they have.
--
-- 3. ncmec_reports gains: a hold (placed-at, released-at, reason), the
--    evidence purge's outcome (deleted-at, last error), and when the case was
--    last alerted (the daily re-alert). A CHECK ties "filed" to "has a
--    retention date", which the purge relies on.
--
-- 4. ncmec_safety_audit_log's action vocabulary gains place_hold,
--    release_hold, evidence_deleted, evidence_transfer_started and
--    evidence_transferred (the last two paired by attempt_id), rebuilt with
--    0097's owner-tolerant pattern.
--
-- 5. maintenance_runs: one row per daily maintenance run (increment 6b's run
--    record), so the Safety screen can show the last successful run.
--
-- Row states the code handles: preserved with no report row / report row
-- unfiled / filed inside its period / filed past its period / on hold /
-- evidence deleted. Pre-activation rows are test artifacts (decisions.md,
-- 2026-08-08); nothing is deleted. Every step finds its own work done and
-- skips it.

-- ─── 1. Report owed, on the preserved case ─────────────────────────────────
DO $$
DECLARE
  v_owed int;
  v_not_owed int;
BEGIN
  UPDATE quarantined_memes q
     SET report_intent = true
   WHERE q.report_intent IS NULL
     AND (q.source = 'arachnid' OR EXISTS (SELECT 1 FROM ncmec_reports r WHERE r.quarantine_id = q.id));
  GET DIAGNOSTICS v_owed = ROW_COUNT;
  UPDATE quarantined_memes q
     SET report_intent = false
   WHERE q.report_intent IS NULL;
  GET DIAGNOSTICS v_not_owed = ROW_COUNT;
  RAISE NOTICE '0185: report_intent backfilled — owed %, not owed %', v_owed, v_not_owed;
END $$;
--> statement-breakpoint

-- ─── 2. The retention date starts at filing ────────────────────────────────
ALTER TABLE "ncmec_reports" ALTER COLUMN "evidence_retention_until" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ALTER COLUMN "evidence_retention_until" DROP NOT NULL;
--> statement-breakpoint
DO $$
DECLARE
  v_total int;
  v_unfiled_cleared int;
  v_already_null int;
  v_filed_dated int;
BEGIN
  SELECT count(*) INTO v_total FROM ncmec_reports;
  SELECT count(*) INTO v_already_null FROM ncmec_reports
   WHERE manually_filed_at IS NULL AND submission_status <> 'submitted' AND evidence_retention_until IS NULL;
  UPDATE ncmec_reports
     SET evidence_retention_until = NULL
   WHERE manually_filed_at IS NULL
     AND submission_status <> 'submitted'
     AND evidence_retention_until IS NOT NULL;
  GET DIAGNOSTICS v_unfiled_cleared = ROW_COUNT;
  UPDATE ncmec_reports
     SET evidence_retention_until = manually_filed_at + interval '1 year 30 days'
   WHERE manually_filed_at IS NOT NULL
     AND evidence_retention_until IS DISTINCT FROM manually_filed_at + interval '1 year 30 days';
  GET DIAGNOSTICS v_filed_dated = ROW_COUNT;
  RAISE NOTICE '0185: ncmec_reports — % rows; unfiled cleared %, unfiled already empty %, filed re-dated %',
    v_total, v_unfiled_cleared, v_already_null, v_filed_dated;
END $$;
--> statement-breakpoint

-- ─── 3. Hold, purge outcome, last alert ────────────────────────────────────
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "hold_placed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "hold_released_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "hold_reason" text;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "evidence_deleted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "evidence_deletion_error" text;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "last_alerted_at" timestamp with time zone;
--> statement-breakpoint
-- Every row satisfies this after step 2: a manually filed row was just dated.
ALTER TABLE "ncmec_reports" DROP CONSTRAINT IF EXISTS "ncmec_reports_filed_has_retention_check";
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD CONSTRAINT "ncmec_reports_filed_has_retention_check"
  CHECK ("manually_filed_at" IS NULL OR "evidence_retention_until" IS NOT NULL);
--> statement-breakpoint

-- ─── 4. The audit vocabulary ───────────────────────────────────────────────
-- Same shape and the same reasons as 0097's action check block: an
-- unconditional rebuild (every existing row is in the old vocabulary, a
-- subset of this one), reported rather than fatal on a ledger a DBA has
-- hardened, with the owner's command spelled out. Written in the form
-- PostgreSQL prints back (the baseline's form), not as IN (...): IN prints
-- as `(ARRAY[...])::text[]`, which a dump and restore re-prints differently,
-- so production's adoption check (productionAdopt.ts) would see the
-- constraint as changed.
-- >>> ncmec-0185 action check block (start)
DO $$
DECLARE
  ledger_schema text;
BEGIN
  SELECT n.nspname INTO ledger_schema
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
   WHERE c.oid = to_regclass('ncmec_safety_audit_log');
  BEGIN
    EXECUTE 'ALTER TABLE "ncmec_safety_audit_log" DROP CONSTRAINT IF EXISTS "ncmec_safety_audit_log_action_check"';
    EXECUTE $stmt$ALTER TABLE "ncmec_safety_audit_log" ADD CONSTRAINT "ncmec_safety_audit_log_action_check"
  CHECK (((action)::text = ANY (ARRAY[('retry'::character varying)::text, ('send_to_test_started'::character varying)::text, ('send_to_test_completed'::character varying)::text, ('backlog_audit'::character varying)::text, ('approve_identity_omission'::character varying)::text, ('mark_manually_filed'::character varying)::text, ('correct_manual_filing'::character varying)::text, ('reopen'::character varying)::text, ('config_write'::character varying)::text, ('place_hold'::character varying)::text, ('release_hold'::character varying)::text, ('evidence_deleted'::character varying)::text, ('evidence_transfer_started'::character varying)::text, ('evidence_transferred'::character varying)::text])))$stmt$;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING '%', format(
      '0185: could not rebuild ncmec_safety_audit_log_action_check — this role does not own %I.%I. Run, as the table''s owner: ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS "ncmec_safety_audit_log_action_check"; ALTER TABLE %I.%I ADD CONSTRAINT "ncmec_safety_audit_log_action_check" CHECK ("action" IN (%s));',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      (SELECT string_agg(quote_literal(v), ',' ORDER BY v)
         FROM unnest(ARRAY['retry','send_to_test_started','send_to_test_completed','backlog_audit',
                           'approve_identity_omission','mark_manually_filed','correct_manual_filing',
                           'reopen','config_write','place_hold','release_hold','evidence_deleted',
                           'evidence_transfer_started','evidence_transferred']) AS v)
    );
  END;
END $$;
-- <<< ncmec-0185 action check block (end)
--> statement-breakpoint

-- ─── 5. The daily run's record ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "maintenance_runs" (
  "id" bigserial PRIMARY KEY,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  "ok" boolean NOT NULL,
  "jobs" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_maintenance_runs_ok_finished" ON "maintenance_runs" ("ok", "finished_at" DESC);
