-- Launch Phase 14, increment 7b.2 (plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md,
-- A8; PR #1450 review round 3): the audit vocabulary admits
-- 'mark_not_reportable', the Safety screen's audited determination that a case
-- is not a real case. Undoing it is recorded as the existing 'reopen'.
--
-- Expand only. No row is read or changed: every existing action is in the old
-- vocabulary, a subset of this one, so the rebuilt CHECK holds on every row.
-- Idempotent: the block drops and re-adds the same constraint. Same shape and
-- reasons as 0185's and 0189's blocks, including the warning naming the
-- statement to run when this role does not own the table.
-- >>> ncmec-0191 action check block (start)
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
  CHECK (((action)::text = ANY (ARRAY[('retry'::character varying)::text, ('send_to_test_started'::character varying)::text, ('send_to_test_completed'::character varying)::text, ('backlog_audit'::character varying)::text, ('approve_identity_omission'::character varying)::text, ('mark_manually_filed'::character varying)::text, ('correct_manual_filing'::character varying)::text, ('reopen'::character varying)::text, ('config_write'::character varying)::text, ('place_hold'::character varying)::text, ('release_hold'::character varying)::text, ('evidence_deleted'::character varying)::text, ('evidence_transfer_started'::character varying)::text, ('evidence_transferred'::character varying)::text, ('take_manual_handling'::character varying)::text, ('resume_automatic'::character varying)::text, ('acknowledge_test_filing'::character varying)::text, ('resolve_automated_id'::character varying)::text, ('resolve_test_attempt'::character varying)::text, ('submission_finished'::character varying)::text, ('submission_failed'::character varying)::text, ('mark_not_reportable'::character varying)::text])))$stmt$;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING '%', format(
      '0191: could not rebuild ncmec_safety_audit_log_action_check — this role does not own %I.%I. Run, as the table''s owner: ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS "ncmec_safety_audit_log_action_check"; ALTER TABLE %I.%I ADD CONSTRAINT "ncmec_safety_audit_log_action_check" CHECK ("action" IN (%s));',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      (SELECT string_agg(quote_literal(v), ',' ORDER BY v)
         FROM unnest(ARRAY['retry','send_to_test_started','send_to_test_completed','backlog_audit','approve_identity_omission','mark_manually_filed','correct_manual_filing','reopen','config_write','place_hold','release_hold','evidence_deleted','evidence_transfer_started','evidence_transferred','take_manual_handling','resume_automatic','acknowledge_test_filing','resolve_automated_id','resolve_test_attempt','submission_finished','submission_failed','mark_not_reportable']) AS v)
    );
  END;
END $$;
-- <<< ncmec-0191 action check block (end)
