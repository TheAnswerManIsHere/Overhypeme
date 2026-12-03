-- Drop comments.flagged (launch Phase 9, increment 3; plan
-- docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, Data Model: "the comment
-- column drop is a separate, later migration after one publish"; Issue #1551).
-- CONTRACT. The release that stopped needing the column is increment 1
-- (PR #1501, 0197), which made `status` the comment's one lifecycle and left
-- `flagged` only mirroring it; it has been published since (Repl publishes of
-- 2026-12-03 18:19Z and 21:05Z both descend from its merge). This release's
-- code neither reads, writes nor declares the column. The published release
-- still declares it, so a rollout that applies this drop before the new code
-- boots fails comment reads for that window: accepted under the pre-Seed
-- latitude (docs/engineering/migrations-and-backfills.md, *The migration
-- policy*: until Seed a contract may ship in the same release as the code
-- that stops using it).
--
-- `flag_reason` stays: it is a rejected comment's note to its author ("a note
-- from the team"), written by the lifecycle's admin removal and read by the
-- member's submissions page.
--
-- Row-state matrix (status, flagged) -> after the drop:
--   approved, false  -> visible, as before (visibility is status = 'approved'
--                       and not restricted)
--   approved, true   -> UNREACHABLE (0197 failed on any; no live path writes
--                       it); this migration FAILS on any rather than make a
--                       hidden comment visible
--   pending, either  -> held, as before (`flagged` never made a pending
--                       comment visible)
--   rejected, either -> removed by an admin, as before
--   column already gone -> nothing to do (a re-run is a no-op)
-- The NOTICE line reports the counts before the drop.
--
-- Recovery: re-add the column as `boolean NOT NULL DEFAULT false` and set it
-- true where status = 'rejected' (what the lifecycle wrote); no visible
-- comment depends on it.

DO $$
DECLARE hidden_approved int; pending_flagged int; rejected_n int;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'comments' AND column_name = 'flagged'
  ) THEN
    RAISE NOTICE '0207: comments.flagged already dropped; nothing to do';
    RETURN;
  END IF;

  EXECUTE 'SELECT count(*) FROM comments WHERE status = ''approved'' AND flagged' INTO hidden_approved;
  IF hidden_approved > 0 THEN
    RAISE EXCEPTION '0207: % comments are approved and flagged, which dropping the column would make visible; resolve them first', hidden_approved;
  END IF;
  EXECUTE 'SELECT count(*) FROM comments WHERE status = ''pending'' AND flagged' INTO pending_flagged;
  SELECT count(*) INTO rejected_n FROM comments WHERE status = 'rejected';

  ALTER TABLE "comments" DROP COLUMN "flagged";
  RAISE NOTICE '0207: dropped comments.flagged (% pending comments were flagged and stay held; % rejected comments stay removed)', pending_flagged, rejected_n;
END $$;
