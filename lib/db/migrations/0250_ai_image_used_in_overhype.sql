-- An AI Image that has been made into an Overhype remembers it, for good
-- (Issue #2295; docs/plans/PLAN_ONE_BUILDER.md, PI-10, approved by David
-- 2026-12-24). EXPAND only: one nullable column, then its backfill.
--
-- user_ai_images.used_in_overhype_at: when an Overhype (a memes row whose
--   image_source is this picture) was first saved from it. Null: never. The
--   picture then leaves its maker's public page and search. A lookup of the
--   surviving memes would bring it back once a deleted one is purged.
--
-- Row-state matrix:
--   - an AI Image (member_picture) that any memes row names, whatever that
--     row's state (deleted, private, restricted): set to the earliest such
--     row's creation time;
--   - an AI Image none names: null;
--   - any other image type: null, never read;
--   - one already set: left as it is, so a re-run changes nothing;
--   - one used by a save the previous release makes while the two overlap:
--     null until the content purger's next hourly run, which does this same
--     reconciliation before it erases any memes row (jobs/contentPurger.ts);
--   - one whose every Overhype was purged before this ran: null. That history
--     is gone and is not guessed at.
-- Re-run: IF NOT EXISTS, since Replit's publish may add the column first.
-- Rollback: the previous release ignores the column. Keep it: what a purge has
-- erased cannot be worked out again.
ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "used_in_overhype_at" timestamp with time zone;
--> statement-breakpoint
DO $$
DECLARE
  n_set integer; n_left integer;
BEGIN
  UPDATE user_ai_images i SET used_in_overhype_at = m.first_at
    FROM (SELECT image_source->>'aiImageId' AS image_id, min(created_at) AS first_at
            FROM memes WHERE image_source->>'type' = 'ai_picture' GROUP BY 1) m
   WHERE m.image_id = i.id::text AND i.image_type = 'member_picture' AND i.used_in_overhype_at IS NULL;
  GET DIAGNOSTICS n_set = ROW_COUNT;
  SELECT count(*) INTO n_left FROM user_ai_images i
   WHERE i.image_type = 'member_picture' AND i.used_in_overhype_at IS NULL
     AND EXISTS (SELECT 1 FROM memes m WHERE m.image_source->>'type' = 'ai_picture' AND m.image_source->>'aiImageId' = i.id::text);
  RAISE NOTICE '0250: % AI Image(s) marked as made into an Overhype; % left unmarked', n_set, n_left;
  IF n_left > 0 THEN RAISE EXCEPTION '0250: % used AI Image(s) were left unmarked', n_left; END IF;
END $$;
