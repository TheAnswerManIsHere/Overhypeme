-- The member audit trail (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md,
-- approved by David 2026-12-05; increment 1, "History recording"). EXPAND
-- only: one nullable column, its foreign key and one index. No backfill: no
-- earlier admin change to a member is fabricated.
--
-- admin_actions.subject_member_id: the member an admin action was taken on,
-- written in the same transaction as the change it records. Set null when the
-- member row is deleted; the deletion engine's purge also clears it, with the
-- row's personal values, before that (lib/accountDeletion.ts).
--
-- Row states:
--   - every row today (fact and review actions): gets null; reads unaffected.
--   - a re-run, or Replit's publish already added it: IF NOT EXISTS and the
--     pg_constraint check make it a no-op.
--   - new member actions: carry the member's id.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release, which neither reads nor writes the column. The rows are recorded
-- history and are kept.

ALTER TABLE "admin_actions" ADD COLUMN IF NOT EXISTS "subject_member_id" varchar;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_actions_subject_member_id_users_id_fk' AND conrelid = 'admin_actions'::regclass) THEN
    ALTER TABLE "admin_actions" ADD CONSTRAINT "admin_actions_subject_member_id_users_id_fk"
      FOREIGN KEY ("subject_member_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "admin_actions_subject_member_idx" ON "admin_actions" ("subject_member_id", "created_at");
