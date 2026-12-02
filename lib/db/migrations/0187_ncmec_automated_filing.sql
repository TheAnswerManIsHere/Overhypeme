-- Automated NCMEC filing, increment 7b.1 (launch Phase 14; plan
-- docs/plans/PLAN_PHASE14_7B_NCMEC_API.md, "Data Model and Migration Impact",
-- approved by David 2026-12-02, Issue #1030). EXPAND only: no drop, no rename,
-- no NOT NULL without a default. The previous release keeps working on this
-- schema: it writes none of the new columns, never writes 'submitted', and
-- writes only audit actions that stay in the vocabulary.
--
-- 1. ncmec_reports gains:
--    - manual_handling_since (A4): the case was taken out of automatic
--      handling so an operator can file it by hand; automation never touches
--      it while set.
--    - filing_time_basis (A5): for an automated filing, whether finished_at
--      is the moment this service saw /finish succeed ('finish') or the
--      moment a later attempt confirmed NCMEC had finished it ('confirmed',
--      Q36: 1). Retention runs from finished_at either way.
--    - attempt_generation / last_error_generation (July gap G10): a
--      generation allocated before each remote call, so a late, older
--      observation of an error never overwrites a newer one.
-- 2. A CHECK: a case finally submitted to NCMEC has its NCMEC report id,
--    its filing time, the basis of that time and a retention date (A5, A12),
--    the automated twin of 0185's manual-filing CHECK. Added NOT VALID and
--    validated only when no row violates it; none is expected, since nothing
--    has ever written 'submitted'. A violating row is reported, not changed.
-- 3. The audit vocabulary gains: take_manual_handling, resume_automatic,
--    acknowledge_test_filing, resolve_automated_id, resolve_test_attempt
--    (July G7), submission_finished and submission_failed (the worker's own
--    record of a filing and of a case failing), rebuilt with 0097's
--    owner-tolerant pattern.
--
-- Row states the code handles, beyond 0185's: queued / sending / id persisted
-- awaiting finish / finished / failed unalerted / failed alerted /
-- test-submitted / test-uncertain / in manual handling. No backfill. Every
-- step finds its own work done and skips it.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

-- ─── 1. Columns ─────────────────────────────────────────────────────────────
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "manual_handling_since" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "filing_time_basis" varchar(16);
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "attempt_generation" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD COLUMN IF NOT EXISTS "last_error_generation" integer;
--> statement-breakpoint
ALTER TABLE "ncmec_reports" DROP CONSTRAINT IF EXISTS "ncmec_reports_filing_time_basis_check";
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD CONSTRAINT "ncmec_reports_filing_time_basis_check"
  CHECK (filing_time_basis IS NULL OR ((filing_time_basis)::text = ANY (ARRAY[('finish'::character varying)::text, ('confirmed'::character varying)::text])));
--> statement-breakpoint

-- ─── 2. A submitted case is a complete filing ──────────────────────────────
ALTER TABLE "ncmec_reports" DROP CONSTRAINT IF EXISTS "ncmec_reports_submitted_is_filed_check";
--> statement-breakpoint
ALTER TABLE "ncmec_reports" ADD CONSTRAINT "ncmec_reports_submitted_is_filed_check"
  CHECK (((submission_status)::text <> 'submitted'::text) OR ((report_id IS NOT NULL) AND (finished_at IS NOT NULL) AND (filing_time_basis IS NOT NULL) AND (evidence_retention_until IS NOT NULL))) NOT VALID;
--> statement-breakpoint
DO $$
DECLARE
  v_bad int;
BEGIN
  SELECT count(*) INTO v_bad FROM ncmec_reports
   WHERE submission_status = 'submitted'
     AND (report_id IS NULL OR finished_at IS NULL OR filing_time_basis IS NULL OR evidence_retention_until IS NULL);
  IF v_bad = 0 THEN
    ALTER TABLE "ncmec_reports" VALIDATE CONSTRAINT "ncmec_reports_submitted_is_filed_check";
    RAISE NOTICE '0187: submitted-is-filed check validated';
  ELSE
    RAISE WARNING '0187: % submitted row(s) lack a complete filing; the check stays NOT VALID (new writes are still checked). Resolve them, then VALIDATE.', v_bad;
  END IF;
END $$;
--> statement-breakpoint

-- ─── 3. The audit vocabulary ───────────────────────────────────────────────
-- Same shape and the same reasons as 0185's block: an unconditional rebuild
-- (every existing row is in the old vocabulary, a subset of this one), and a
-- warning naming the statement to run when this role does not own the table.
-- >>> ncmec-0187 action check block (start)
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
  CHECK (((action)::text = ANY (ARRAY[('retry'::character varying)::text, ('send_to_test_started'::character varying)::text, ('send_to_test_completed'::character varying)::text, ('backlog_audit'::character varying)::text, ('approve_identity_omission'::character varying)::text, ('mark_manually_filed'::character varying)::text, ('correct_manual_filing'::character varying)::text, ('reopen'::character varying)::text, ('config_write'::character varying)::text, ('place_hold'::character varying)::text, ('release_hold'::character varying)::text, ('evidence_deleted'::character varying)::text, ('evidence_transfer_started'::character varying)::text, ('evidence_transferred'::character varying)::text, ('take_manual_handling'::character varying)::text, ('resume_automatic'::character varying)::text, ('acknowledge_test_filing'::character varying)::text, ('resolve_automated_id'::character varying)::text, ('resolve_test_attempt'::character varying)::text, ('submission_finished'::character varying)::text, ('submission_failed'::character varying)::text])))$stmt$;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING '%', format(
      '0187: could not rebuild ncmec_safety_audit_log_action_check — this role does not own %I.%I. Run, as the table''s owner: ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS "ncmec_safety_audit_log_action_check"; ALTER TABLE %I.%I ADD CONSTRAINT "ncmec_safety_audit_log_action_check" CHECK ("action" IN (%s));',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      (SELECT string_agg(quote_literal(v), ',' ORDER BY v)
         FROM unnest(ARRAY['retry','send_to_test_started','send_to_test_completed','backlog_audit','approve_identity_omission','mark_manually_filed','correct_manual_filing','reopen','config_write','place_hold','release_hold','evidence_deleted','evidence_transfer_started','evidence_transferred','take_manual_handling','resume_automatic','acknowledge_test_filing','resolve_automated_id','resolve_test_attempt','submission_finished','submission_failed']) AS v)
    );
  END;
END $$;
-- <<< ncmec-0187 action check block (end)
