-- The reaction row: 👍 🔥 😂 ❤️ 🤯 with counts and a small uncounted 👎, one
-- switchable reaction per person per item, on facts, memes, Overhypes and
-- comments (launch Phase 6, increment 4; plan docs/plans/PLAN_PHASE6_THE_LOOP.md,
-- Proposed Design 4 and Data Model and Migration Impact, approved by David
-- 2026-11-30; Issue #873). Pre-seed, so expand and contract ship together
-- (docs/engineering/migrations-and-backfills.md, *When it binds*).
--
-- What changes:
--   - reactions.reaction_type: the vocabulary becomes like (👍), fire (🔥),
--     laugh (😂), love (❤️), mindblown (🤯) and dislike (👎). up -> like,
--     heart -> love, down -> dislike. Rows with a null user_id (members who
--     left) are converted the same way and keep counting.
--   - Before the unique index narrows, a person holding more than one row on
--     one item (today possible only as an up and a down on one fact, which the
--     route never leaves behind) keeps their newest; the NOTICE counts the
--     rows removed. Expected zero.
--   - UQ_reactions_user_target_type (user, target type, target, reaction type)
--     becomes UQ_reactions_user_target (user, target type, target): one row
--     per person per item.
--   - Each target stores its five counts as reaction_counts (jsonb, the five
--     counted kinds only); memes and comments rename heart_count to
--     reaction_total (the sum of the five); Overhypes (user_ai_images) gain
--     both. facts.upvotes becomes the sum of the five and facts.downvotes the
--     dislikes (Q8), with score and wilson_score recomputed from them.
--
-- Row states:
--   - reactions in the old vocabulary: converted.
--   - reactions already in the new vocabulary (a re-run): untouched.
--   - duplicates for one person on one item: all but the newest removed, counted.
--   - a target with no reactions: counts zero, total zero.
--   - a re-run: every DDL step finds its work done; the recount writes the same
--     values.
--
-- Rollback (by hand; the runner has no down step): like -> up, fire -> up,
-- laugh -> up, mindblown -> up, love -> heart, dislike -> down. A 🔥, 😂 or
-- 🤯 has no pre-image and becomes up, and a fact's ❤️ becomes a heart the old
-- fact code does not count. The data is test data until the seed.

DO $$
DECLARE removed integer;
BEGIN
  WITH ranked AS (
    SELECT id, row_number() OVER (PARTITION BY user_id, target_type, target_id ORDER BY created_at DESC, id DESC) AS rn
      FROM reactions WHERE user_id IS NOT NULL
  )
  DELETE FROM reactions r USING ranked WHERE r.id = ranked.id AND ranked.rn > 1;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RAISE NOTICE '0199: % duplicate reaction row(s) removed (one row per person per item)', removed;
END $$;
--> statement-breakpoint
DO $$
DECLARE converted integer;
BEGIN
  UPDATE reactions SET reaction_type = CASE reaction_type WHEN 'up' THEN 'like' WHEN 'heart' THEN 'love' WHEN 'down' THEN 'dislike' END
   WHERE reaction_type IN ('up', 'heart', 'down');
  GET DIAGNOSTICS converted = ROW_COUNT;
  RAISE NOTICE '0199: % reaction row(s) converted to the new vocabulary', converted;
END $$;
--> statement-breakpoint
DROP INDEX IF EXISTS "UQ_reactions_user_target_type";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reactions_user_target" ON "reactions" ("user_id", "target_type", "target_id");
--> statement-breakpoint
-- No CHECK on reaction_type: Replit's publish adds a new constraint validated
-- before this file's conversion runs, and production's rows are still in the
-- old vocabulary at that moment, so the check would fail the publish. The
-- route validates the vocabulary. The target-type check below holds for every
-- row production already has.
ALTER TABLE "reactions" DROP CONSTRAINT IF EXISTS "reactions_target_type_check";
--> statement-breakpoint
-- Written in the form Postgres deparses after a dump and restore (as 0121's
-- audience checks are), so production's adopted structure matches it.
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_target_type_check" CHECK (("target_type")::text = ANY (ARRAY[('fact'::character varying)::text, ('meme'::character varying)::text, ('overhype'::character varying)::text, ('comment'::character varying)::text]));
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'memes' AND column_name = 'heart_count')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'memes' AND column_name = 'reaction_total') THEN
    ALTER TABLE "memes" RENAME COLUMN "heart_count" TO "reaction_total";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'comments' AND column_name = 'heart_count')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'comments' AND column_name = 'reaction_total') THEN
    ALTER TABLE "comments" RENAME COLUMN "heart_count" TO "reaction_total";
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "memes" ADD COLUMN IF NOT EXISTS "reaction_total" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "reaction_total" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "reaction_total" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER INDEX IF EXISTS "IDX_memes_heart_count" RENAME TO "IDX_memes_reaction_total";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_memes_reaction_total" ON "memes" ("reaction_total");
--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN IF NOT EXISTS "reaction_counts" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "memes" ADD COLUMN IF NOT EXISTS "reaction_counts" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "reaction_counts" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "reaction_counts" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
-- The recount: every target's stored counts derived from its rows, the same
-- definition lib/reactions.ts's recount applies on each write.
DO $$
DECLARE n_facts integer; n_memes integer; n_overhypes integer; n_comments integer;
BEGIN
  WITH agg AS (
    SELECT t.id,
           COALESCE(jsonb_object_agg(r.reaction_type, r.n) FILTER (WHERE r.reaction_type IS NOT NULL AND r.reaction_type <> 'dislike'), '{}'::jsonb) AS counts,
           COALESCE(sum(r.n) FILTER (WHERE r.reaction_type <> 'dislike'), 0)::int AS up,
           COALESCE(sum(r.n) FILTER (WHERE r.reaction_type = 'dislike'), 0)::int AS down
      FROM facts t
      LEFT JOIN (SELECT target_id, reaction_type, count(*)::int AS n FROM reactions WHERE target_type = 'fact' GROUP BY 1, 2) r ON r.target_id = t.id
     GROUP BY t.id
  )
  UPDATE facts f SET reaction_counts = agg.counts, upvotes = agg.up, downvotes = agg.down, score = agg.up - agg.down,
         wilson_score = CASE WHEN agg.up + agg.down = 0 THEN 0 ELSE
           ((agg.up::float8 / (agg.up + agg.down)) + 1.96 * 1.96 / (2 * (agg.up + agg.down))
             - 1.96 * sqrt(((agg.up::float8 / (agg.up + agg.down)) * (1 - agg.up::float8 / (agg.up + agg.down))) / (agg.up + agg.down) + 1.96 * 1.96 / (4.0 * (agg.up + agg.down) * (agg.up + agg.down))))
           / (1 + 1.96 * 1.96 / (agg.up + agg.down)) END
    FROM agg WHERE f.id = agg.id;
  GET DIAGNOSTICS n_facts = ROW_COUNT;

  WITH agg AS (
    SELECT t.id,
           COALESCE(jsonb_object_agg(r.reaction_type, r.n) FILTER (WHERE r.reaction_type IS NOT NULL AND r.reaction_type <> 'dislike'), '{}'::jsonb) AS counts,
           COALESCE(sum(r.n) FILTER (WHERE r.reaction_type <> 'dislike'), 0)::int AS total
      FROM memes t
      LEFT JOIN (SELECT target_id, reaction_type, count(*)::int AS n FROM reactions WHERE target_type = 'meme' GROUP BY 1, 2) r ON r.target_id = t.id
     GROUP BY t.id
  )
  UPDATE memes m SET reaction_counts = agg.counts, reaction_total = agg.total FROM agg WHERE m.id = agg.id;
  GET DIAGNOSTICS n_memes = ROW_COUNT;

  WITH agg AS (
    SELECT t.id,
           COALESCE(jsonb_object_agg(r.reaction_type, r.n) FILTER (WHERE r.reaction_type IS NOT NULL AND r.reaction_type <> 'dislike'), '{}'::jsonb) AS counts,
           COALESCE(sum(r.n) FILTER (WHERE r.reaction_type <> 'dislike'), 0)::int AS total
      FROM user_ai_images t
      LEFT JOIN (SELECT target_id, reaction_type, count(*)::int AS n FROM reactions WHERE target_type = 'overhype' GROUP BY 1, 2) r ON r.target_id = t.id
     GROUP BY t.id
  )
  UPDATE user_ai_images u SET reaction_counts = agg.counts, reaction_total = agg.total FROM agg WHERE u.id = agg.id;
  GET DIAGNOSTICS n_overhypes = ROW_COUNT;

  WITH agg AS (
    SELECT t.id,
           COALESCE(jsonb_object_agg(r.reaction_type, r.n) FILTER (WHERE r.reaction_type IS NOT NULL AND r.reaction_type <> 'dislike'), '{}'::jsonb) AS counts,
           COALESCE(sum(r.n) FILTER (WHERE r.reaction_type <> 'dislike'), 0)::int AS total
      FROM comments t
      LEFT JOIN (SELECT target_id, reaction_type, count(*)::int AS n FROM reactions WHERE target_type = 'comment' GROUP BY 1, 2) r ON r.target_id = t.id
     GROUP BY t.id
  )
  UPDATE comments c SET reaction_counts = agg.counts, reaction_total = agg.total FROM agg WHERE c.id = agg.id;
  GET DIAGNOSTICS n_comments = ROW_COUNT;

  RAISE NOTICE '0199: recounted % fact(s), % meme(s), % Overhype row(s), % comment(s)', n_facts, n_memes, n_overhypes, n_comments;
END $$;
