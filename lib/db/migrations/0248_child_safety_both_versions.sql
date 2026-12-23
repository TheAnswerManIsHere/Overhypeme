-- A child-safety case holds every version of a maxed picture (Issue #2029;
-- docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md, approved by David 2026-12-23).
-- EXPAND only: one nullable column with its CHECK, and one more audit action.
--
-- quarantined_memes.evidence_versions: the case's files, in order (type
--   EvidenceVersion in lib/db/src/schema/moderation.ts). Null: the case is the
--   one file evidence_object_path names, as every case is today. Only a
--   member's report (source human_report) may carry a list, so automatic
--   filing never meets a case with more than one file.
-- ncmec_safety_audit_log: the action 'evidence_added'.
--
-- Row-state matrix: no existing row is read or changed. Existing cases keep
-- null and are read as their one file; one gains a list only when a later
-- report on the same item is confirmed. No backfill.
-- Re-run: IF NOT EXISTS, and both constraints dropped and re-added, since
-- Replit's publish may add them before this runs.
--
-- ROLLBACK: safe while no case holds two files. After that, prefer a forward
-- fix. The previous release's daily run would delete such a case's first file
-- only, call the case deleted, and let the item's original be destroyed; an
-- older filed case that gained a file can be due at once. Before an older
-- release runs that job, recover any missing report row and place a hold on
-- every case this returns (existing holds and their reasons stay):
--   SELECT n.id FROM ncmec_reports n JOIN quarantined_memes q ON q.id = n.quarantine_id
--    WHERE jsonb_array_length(q.evidence_versions) > 1 AND n.evidence_deleted_at IS NULL;
-- See docs/engineering/deploy-and-rollback.md.
ALTER TABLE "quarantined_memes" ADD COLUMN IF NOT EXISTS "evidence_versions" jsonb;
--> statement-breakpoint
ALTER TABLE "quarantined_memes" DROP CONSTRAINT IF EXISTS "quarantined_memes_evidence_versions_check";
--> statement-breakpoint
ALTER TABLE "quarantined_memes" ADD CONSTRAINT "quarantined_memes_evidence_versions_check"
  CHECK (evidence_versions IS NULL OR (source = 'human_report' AND jsonb_typeof(evidence_versions) = 'array' AND evidence_versions <> '[]'::jsonb));
--> statement-breakpoint
-- >>> ncmec-0248 action check block (start)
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
  CHECK (((action)::text = ANY (ARRAY[('retry'::character varying)::text, ('send_to_test_started'::character varying)::text, ('send_to_test_completed'::character varying)::text, ('backlog_audit'::character varying)::text, ('approve_identity_omission'::character varying)::text, ('mark_manually_filed'::character varying)::text, ('correct_manual_filing'::character varying)::text, ('reopen'::character varying)::text, ('config_write'::character varying)::text, ('place_hold'::character varying)::text, ('release_hold'::character varying)::text, ('evidence_deleted'::character varying)::text, ('evidence_transfer_started'::character varying)::text, ('evidence_transferred'::character varying)::text, ('take_manual_handling'::character varying)::text, ('resume_automatic'::character varying)::text, ('acknowledge_test_filing'::character varying)::text, ('resolve_automated_id'::character varying)::text, ('resolve_test_attempt'::character varying)::text, ('submission_finished'::character varying)::text, ('submission_failed'::character varying)::text, ('mark_not_reportable'::character varying)::text, ('evidence_added'::character varying)::text])))$stmt$;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING '%', format(
      '0248: could not rebuild ncmec_safety_audit_log_action_check — this role does not own %I.%I. Run, as the table''s owner: ALTER TABLE %I.%I DROP CONSTRAINT IF EXISTS "ncmec_safety_audit_log_action_check"; ALTER TABLE %I.%I ADD CONSTRAINT "ncmec_safety_audit_log_action_check" CHECK ("action" IN (%s));',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      ledger_schema, 'ncmec_safety_audit_log',
      (SELECT string_agg(quote_literal(v), ',' ORDER BY v)
         FROM unnest(ARRAY['retry','send_to_test_started','send_to_test_completed','backlog_audit','approve_identity_omission','mark_manually_filed','correct_manual_filing','reopen','config_write','place_hold','release_hold','evidence_deleted','evidence_transfer_started','evidence_transferred','take_manual_handling','resume_automatic','acknowledge_test_filing','resolve_automated_id','resolve_test_attempt','submission_finished','submission_failed','mark_not_reportable','evidence_added']) AS v)
    );
  END;
END $$;
-- <<< ncmec-0248 action check block (end)
