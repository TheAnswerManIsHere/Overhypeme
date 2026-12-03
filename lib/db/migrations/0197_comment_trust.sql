-- Comments rebuilt (launch Phase 9, increment 1; plan
-- docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, approved by David 2026-12-03;
-- Issue #1497). EXPAND only: new nullable columns, CHECKs, one partial index,
-- and a backfill. The previous release neither reads nor writes the columns.
--
-- Why the backfill can't trust `status = 'approved'`: until this release a
-- startup step approved every pending, unflagged comment older than an hour on
-- every boot (seed.ts, removed in the same release), so "approved" is not
-- evidence that a person looked. The only evidence of a human approval is a
-- `comment_approved` activity entry, which the admin approve route writes
-- best-effort: its presence proves an approval, its absence proves nothing.
-- David's Q11: 1 — every existing comment keeps its visibility; only evidenced
-- human approvals count toward the author's trust.
--
-- Row-state matrix (comments):
--   approved, not flagged, with a comment_approved entry -> approval 'human'
--   approved, not flagged, without one                  -> approval 'unattributed'
--   approved AND flagged (unreachable by any live path)  -> the migration FAILS
--                                                          rather than guess
--   pending                                              -> unchanged (held; no reason recorded)
--   rejected                                             -> unchanged
--   already backfilled (approval set)                    -> skipped (re-run is a no-op)
-- facts.comment_count is recomputed from the visible predicate for every fact;
-- the NOTICE lines report the counts.
--
-- Recovery: restore the previous code; it ignores the columns.

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM comments WHERE status = 'approved' AND flagged;
  IF n > 0 THEN
    RAISE EXCEPTION '0197: % comments are approved and flagged, a state no live path produces; resolve them before migrating', n;
  END IF;
END $$;

ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "approval" varchar(20);
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "approved_by" varchar REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "hold_reason" varchar(20);
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "ai_suggestion" varchar(10);
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "ai_reason" text;
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "ai_assessed_at" timestamp with time zone;

-- The CHECKs are written in the form PostgreSQL prints back, so a dump and
-- restore (production adoption, Phase 3) reproduces them byte for byte.
ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "comments_approval_chk";
ALTER TABLE "comments" ADD CONSTRAINT "comments_approval_chk"
  CHECK (((approval IS NULL) OR ((approval)::text = ANY (ARRAY[('human'::character varying)::text, ('screened'::character varying)::text, ('unattributed'::character varying)::text]))));
ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "comments_hold_reason_chk";
ALTER TABLE "comments" ADD CONSTRAINT "comments_hold_reason_chk"
  CHECK (((hold_reason IS NULL) OR ((hold_reason)::text = ANY (ARRAY[('new_member'::character varying)::text, ('screen_held'::character varying)::text, ('screen_unavailable'::character varying)::text]))));
ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "comments_ai_suggestion_chk";
ALTER TABLE "comments" ADD CONSTRAINT "comments_ai_suggestion_chk"
  CHECK (((ai_suggestion IS NULL) OR ((ai_suggestion)::text = ANY (ARRAY[('publish'::character varying)::text, ('hold'::character varying)::text]))));

CREATE INDEX IF NOT EXISTS "idx_comments_author_human" ON "comments" ("author_id") WHERE approval = 'human';
-- A member's own waiting comments on a fact, read on every signed-in first page.
CREATE INDEX IF NOT EXISTS "idx_comments_author_pending" ON "comments" ("author_id", "fact_id") WHERE status = 'pending';

DO $$
DECLARE human int; unattributed int; recounted int;
BEGIN
  UPDATE comments c SET approval = 'human'
   WHERE c.status = 'approved' AND NOT c.flagged AND c.approval IS NULL
     AND EXISTS (
       SELECT 1 FROM activity_feed a
        WHERE a.action_type = 'comment_approved'
          AND a.metadata->>'commentId' = c.id::text
     );
  GET DIAGNOSTICS human = ROW_COUNT;

  UPDATE comments SET approval = 'unattributed'
   WHERE status = 'approved' AND NOT flagged AND approval IS NULL;
  GET DIAGNOSTICS unattributed = ROW_COUNT;

  UPDATE facts f SET comment_count = v.n
    FROM (
      SELECT f2.id, count(c.id)::int AS n
        FROM facts f2
        LEFT JOIN comments c ON c.fact_id = f2.id AND c.status = 'approved' AND NOT c.flagged
       GROUP BY f2.id
    ) v
   WHERE f.id = v.id AND f.comment_count IS DISTINCT FROM v.n;
  GET DIAGNOSTICS recounted = ROW_COUNT;

  RAISE NOTICE '0197: % approved comments with a recorded human approval (count toward trust), % without (stay visible, do not count); % facts had their comment count corrected', human, unattributed, recounted;
END $$;
