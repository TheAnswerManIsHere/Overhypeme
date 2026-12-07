-- Several reactions per person per item, 👎 exclusive (Issue #1625; plan
-- docs/plans/PLAN_REACTIONS_MULTI.md, approved by David 2026-12-07; Q8 and Q9,
-- David 2026-12-05). The expand step: a person's opinion of an item stays one
-- row, which now holds a set of reactions.
--
-- What changes:
--   - reactions.reaction_types (varchar(16)[], default empty): the set. Every
--     element is one of the six; a set holding dislike holds nothing else.
--   - reactions.reaction_type drops NOT NULL and is no longer read or written
--     by this release. A later migration drops it, before Seed.
--   - memes.reaction_people and comments.reaction_people: the number of people
--     holding any of the five counted reactions, which the "top" sorts read.
--     reaction_total stays the sum of the five counts (what is displayed).
--   - facts.upvotes becomes the people holding any of the five, downvotes the
--     people holding 👎; score and wilson_score follow (Q8).
--
-- Row states:
--   - reaction_type set, set empty (the previous release's row): converted to
--     a one-element set; counted.
--   - set non-empty (a re-run, or a row this release wrote): untouched.
--   - reaction_type null or outside the six, set empty: deleted; counted,
--     expected zero.
--   - a departed member's row (user_id null): converted like any other, and
--     still one person.
--   - a target with no reactions: counts zero.
--   - a re-run: every DDL step finds its work done, no row changes, and the
--     recount writes the same values.
-- With one value per row before this file, every stored number after it equals
-- the one before it, so no ranking moves at migration time.
--
-- The previous release, while it still serves during a publish, writes and
-- recounts by reaction_type alone: its inserts get an empty set, its updates
-- leave the set as it was, and its recounts read reaction_type. This file does
-- not repair those rows (the runner never re-runs a recorded file). Pre-seed
-- the data is test data (docs/engineering/migrations-and-backfills.md, *When
-- it binds*); once the old release has stopped, re-running the conversion and
-- the recount below by hand, or the production reset, restores agreement.
--
-- Rollback (by hand; the runner has no down step): set reaction_type to the
-- set's first element, then recount every target as 0199 does. A person
-- holding several reactions keeps one.

ALTER TABLE "reactions" ADD COLUMN IF NOT EXISTS "reaction_types" varchar(16)[] NOT NULL DEFAULT '{}'::varchar(16)[];
--> statement-breakpoint
ALTER TABLE "reactions" ALTER COLUMN "reaction_type" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "reactions" DROP CONSTRAINT IF EXISTS "reactions_types_vocabulary_check";
--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_types_vocabulary_check" CHECK ("reaction_types" <@ ARRAY['like', 'fire', 'laugh', 'love', 'mindblown', 'dislike']::varchar(16)[]);
--> statement-breakpoint
ALTER TABLE "reactions" DROP CONSTRAINT IF EXISTS "reactions_types_dislike_exclusive_check";
--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_types_dislike_exclusive_check" CHECK (NOT ('dislike' = ANY ("reaction_types")) OR "reaction_types" <@ ARRAY['dislike']::varchar(16)[]);
--> statement-breakpoint
ALTER TABLE "memes" ADD COLUMN IF NOT EXISTS "reaction_people" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN IF NOT EXISTS "reaction_people" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_memes_reaction_people" ON "memes" ("reaction_people");
--> statement-breakpoint
DO $$
DECLARE converted integer; removed integer;
BEGIN
  UPDATE reactions SET reaction_types = ARRAY[reaction_type]::varchar(16)[]
   WHERE cardinality(reaction_types) = 0
     AND reaction_type IN ('like', 'fire', 'laugh', 'love', 'mindblown', 'dislike');
  GET DIAGNOSTICS converted = ROW_COUNT;
  DELETE FROM reactions WHERE cardinality(reaction_types) = 0;
  GET DIAGNOSTICS removed = ROW_COUNT;
  RAISE NOTICE '0223: % reaction row(s) converted to a set; % row(s) with no reaction removed (expected 0)', converted, removed;
END $$;
--> statement-breakpoint
-- The recount: every target's stored numbers from its rows, the definition
-- lib/reactions.ts's recount applies on each write. A row counts once for each
-- reaction in its set, and once as a person.
DO $$
DECLARE n_facts integer; n_memes integer; n_overhypes integer; n_comments integer;
BEGIN
  WITH per_emoji AS (
    SELECT target_type, target_id, e AS reaction, count(*)::int AS n
      FROM reactions, unnest(reaction_types) AS e
     WHERE e <> 'dislike'
     GROUP BY 1, 2, 3
  ), counts AS (
    SELECT target_type, target_id, jsonb_object_agg(reaction, n) AS counts, sum(n)::int AS total
      FROM per_emoji GROUP BY 1, 2
  ), people AS (
    SELECT target_type, target_id,
           count(*) FILTER (WHERE reaction_types && ARRAY['like', 'fire', 'laugh', 'love', 'mindblown']::varchar(16)[])::int AS up,
           count(*) FILTER (WHERE 'dislike' = ANY (reaction_types))::int AS down
      FROM reactions GROUP BY 1, 2
  ), fact_agg AS (
    SELECT f.id, COALESCE(c.counts, '{}'::jsonb) AS counts, COALESCE(p.up, 0) AS up, COALESCE(p.down, 0) AS down
      FROM facts f
      LEFT JOIN counts c ON c.target_type = 'fact' AND c.target_id = f.id
      LEFT JOIN people p ON p.target_type = 'fact' AND p.target_id = f.id
  )
  UPDATE facts f SET reaction_counts = a.counts, upvotes = a.up, downvotes = a.down, score = a.up - a.down,
         wilson_score = CASE WHEN a.up + a.down = 0 THEN 0 ELSE
           ((a.up::float8 / (a.up + a.down)) + 1.96 * 1.96 / (2 * (a.up + a.down))
             - 1.96 * sqrt(((a.up::float8 / (a.up + a.down)) * (1 - a.up::float8 / (a.up + a.down))) / (a.up + a.down) + 1.96 * 1.96 / (4.0 * (a.up + a.down) * (a.up + a.down))))
           / (1 + 1.96 * 1.96 / (a.up + a.down)) END
    FROM fact_agg a WHERE f.id = a.id;
  GET DIAGNOSTICS n_facts = ROW_COUNT;

  WITH per_emoji AS (
    SELECT target_id, e AS reaction, count(*)::int AS n
      FROM reactions, unnest(reaction_types) AS e
     WHERE target_type = 'meme' AND e <> 'dislike' GROUP BY 1, 2
  ), agg AS (
    SELECT m.id,
           COALESCE((SELECT jsonb_object_agg(reaction, n) FROM per_emoji WHERE target_id = m.id), '{}'::jsonb) AS counts,
           COALESCE((SELECT sum(n) FROM per_emoji WHERE target_id = m.id), 0)::int AS total,
           (SELECT count(*) FROM reactions r WHERE r.target_type = 'meme' AND r.target_id = m.id
              AND r.reaction_types && ARRAY['like', 'fire', 'laugh', 'love', 'mindblown']::varchar(16)[])::int AS people
      FROM memes m
  )
  UPDATE memes m SET reaction_counts = agg.counts, reaction_total = agg.total, reaction_people = agg.people FROM agg WHERE m.id = agg.id;
  GET DIAGNOSTICS n_memes = ROW_COUNT;

  WITH per_emoji AS (
    SELECT target_id, e AS reaction, count(*)::int AS n
      FROM reactions, unnest(reaction_types) AS e
     WHERE target_type = 'comment' AND e <> 'dislike' GROUP BY 1, 2
  ), agg AS (
    SELECT c.id,
           COALESCE((SELECT jsonb_object_agg(reaction, n) FROM per_emoji WHERE target_id = c.id), '{}'::jsonb) AS counts,
           COALESCE((SELECT sum(n) FROM per_emoji WHERE target_id = c.id), 0)::int AS total,
           (SELECT count(*) FROM reactions r WHERE r.target_type = 'comment' AND r.target_id = c.id
              AND r.reaction_types && ARRAY['like', 'fire', 'laugh', 'love', 'mindblown']::varchar(16)[])::int AS people
      FROM comments c
  )
  UPDATE comments c SET reaction_counts = agg.counts, reaction_total = agg.total, reaction_people = agg.people FROM agg WHERE c.id = agg.id;
  GET DIAGNOSTICS n_comments = ROW_COUNT;

  WITH per_emoji AS (
    SELECT target_id, e AS reaction, count(*)::int AS n
      FROM reactions, unnest(reaction_types) AS e
     WHERE target_type = 'overhype' AND e <> 'dislike' GROUP BY 1, 2
  ), agg AS (
    SELECT u.id,
           COALESCE((SELECT jsonb_object_agg(reaction, n) FROM per_emoji WHERE target_id = u.id), '{}'::jsonb) AS counts,
           COALESCE((SELECT sum(n) FROM per_emoji WHERE target_id = u.id), 0)::int AS total
      FROM user_ai_images u
  )
  UPDATE user_ai_images u SET reaction_counts = agg.counts, reaction_total = agg.total FROM agg WHERE u.id = agg.id;
  GET DIAGNOSTICS n_overhypes = ROW_COUNT;

  RAISE NOTICE '0223: recounted % fact(s), % meme(s), % comment(s), % Overhype row(s)', n_facts, n_memes, n_comments, n_overhypes;
END $$;
