-- Retire the AI's triage suggestion, part 1 of 2: drop its stored fields
-- (plan docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md, Issue #1607, approved by
-- David 2026-12-05: Q2: 1 remove it all; Q1: 1 delete the stored suggestions).
-- Contract: removes what 0206 added. The release that ships this migration
-- stops reading and writing these fields; before Seed a contract may ship in
-- the same release as the code that stops using it
-- (docs/engineering/migrations-and-backfills.md, *When it binds*).
--
-- Columns first, queue second (0213), each in its own transaction: an old
-- release's producer writes these columns and queues its job in one
-- transaction, so once this drop has committed no old producer can queue a
-- job, and every job queued before it is visible to 0213's delete.
--
-- Row-state matrix (the count of reviews holding a suggestion is RAISEd):
--   review with a stored suggestion -> loses the seven fields; nothing else
--                                       on the row changes
--   review without one              -> unchanged apart from the columns
--   rows the previous release writes during the rollout
--                                   -> its write to these columns fails and
--                                      its transaction rolls back (accepted
--                                      before Seed: the plan, *Running work
--                                      at cutover*)
-- No field dropped here is a human decision: the suggestion was advice only
-- and nothing acted on it.
-- Destructive: the suggestion text is not recoverable.
-- Rollback: revert the code AND re-add the seven nullable columns (0206's own
-- ADD COLUMN IF NOT EXISTS statements; nothing to backfill). A code-only
-- revert fails, because the previous release still declares these columns.
-- Idempotent: every statement is IF EXISTS or guarded; a re-run drops nothing.
DO $$
DECLARE
  v_with bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'pending_reviews' AND column_name = 'ai_suggestion_status') THEN
    EXECUTE 'SELECT count(*) FROM pending_reviews WHERE ai_suggestion_status IS NOT NULL' INTO v_with;
    RAISE NOTICE '[0212] reviews holding a triage suggestion (any status), dropped: %', v_with;
  ELSE
    RAISE NOTICE '[0212] triage suggestion columns already gone: none';
  END IF;
END $$;

-- One statement, so the table's lock is requested once.
ALTER TABLE "pending_reviews"
  DROP CONSTRAINT IF EXISTS "pending_reviews_ai_suggestion_check",
  DROP CONSTRAINT IF EXISTS "pending_reviews_ai_suggestion_status_check",
  DROP COLUMN IF EXISTS "ai_suggestion",
  DROP COLUMN IF EXISTS "ai_suggestion_reason",
  DROP COLUMN IF EXISTS "ai_suggestion_model",
  DROP COLUMN IF EXISTS "ai_suggestion_status",
  DROP COLUMN IF EXISTS "ai_suggestion_note",
  DROP COLUMN IF EXISTS "ai_suggestion_input",
  DROP COLUMN IF EXISTS "ai_suggested_at";
