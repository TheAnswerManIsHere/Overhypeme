-- Nobody reacts to their own content (launch Phase 17, increment 3; plan
-- docs/plans/PLAN_PHASE17_UX_POLISH.md, approved by David 2026-12-12; F53,
-- Q57: 1; Issue #1566). DATA ONLY, no DDL: the reactions people gave their own
-- fact, meme, Overhype or comment are removed, with the heat those reactions
-- credited, and the affected items' stored numbers are recomputed.
--
-- The owner is the rule lib/reactions.ts (ownsItem) applies to every write
-- since this release: a fact's submitted_by_id, a meme's created_by_id, an
-- Overhype's (user_ai_images) user_id, a comment's author_id. A null owner
-- (a fact with no submitter, a departed member's item) owns nothing, and a
-- departed member's nameless reaction (user_id null) is nobody's own.
--
-- What is removed:
--   - reactions rows whose user_id equals the target's owner;
--   - heat_events of kind 'reaction' whose user_id equals the owner of the item
--     they name (item_kind 'fact', 'meme' or 'overhype'), whether or not the
--     reaction is still held: a reaction later turned off leaves its event.
-- Nothing else: other people's reactions, and every share and make event,
-- stay as they are.
--
-- What is recomputed, for the affected items only, by the definitions the
-- application applies on each write (lib/reactions.ts refreshTargetCounts, as
-- migration 0223 does; lib/heat.ts recomputeHeat):
--   - a target's reaction_counts and reaction_total; reaction_people on a meme
--     or comment; upvotes, downvotes, score and wilson_score on a fact;
--   - the heat of each fact whose events were removed, from its remaining
--     events under the weights and half-life in code at this release
--     (HEAT_CONFIG: reaction 1, share 3, made 5, 90 days). A release that
--     changes them recomputes every fact itself, so these values cannot go
--     stale behind it.
--
-- Row states:
--   - no self-reaction and no self-credited event (production after its
--     reset, a fresh database): nothing removed, nothing recomputed; a no-op.
--   - some: removed and recounted; the notice reports rows removed per target
--     type and events removed per item kind.
--   - a re-run, or a run after an interruption: the transaction rolled back or
--     committed whole, so it finds either everything or nothing to do.
--   - the previous release, while it still serves during a publish, can write
--     a self-reaction after this ran (it does not refuse one). Pre-seed this is
--     test data (docs/engineering/migrations-and-backfills.md, *When it
--     binds*); running this file's two blocks again by hand, or the
--     production reset before the Seed, removes it.
--
-- Locks, in the order every holder keeps (lib/heat.ts header): the heat lock,
-- held exclusively as a settings change holds it, so no credit lands between
-- the removal and the recompute; then the affected facts' rows, then the
-- other targets' rows, each FOR NO KEY UPDATE as lib/reactions.ts takes them,
-- so no reaction write interleaves with the recount.
--
-- Rollback: none needed and none possible from the data. The rows removed are
-- the ones the product's rule says may not exist; a rollback of the code
-- leaves them removed, and the previous release reads the recounted numbers
-- as it reads any.
DO $$
DECLARE
  n_fact integer; n_meme integer; n_overhype integer; n_comment integer;
  e_fact integer; e_meme integer; e_overhype integer;
  n_recounted integer; n_heated integer;
BEGIN
  PERFORM pg_advisory_xact_lock(1101427002); -- ADVISORY_LOCK_KEYS.heat
  -- A re-run in the same transaction finds its own working tables.
  DROP TABLE IF EXISTS pg_temp.self_reactions, pg_temp.self_heat;

  CREATE TEMP TABLE self_reactions ON COMMIT DROP AS
    SELECT r.id, r.target_type, r.target_id
      FROM reactions r
      LEFT JOIN facts f ON r.target_type = 'fact' AND f.id = r.target_id
      LEFT JOIN memes m ON r.target_type = 'meme' AND m.id = r.target_id
      LEFT JOIN user_ai_images u ON r.target_type = 'overhype' AND u.id = r.target_id
      LEFT JOIN comments c ON r.target_type = 'comment' AND c.id = r.target_id
     WHERE r.user_id IS NOT NULL
       AND r.user_id = COALESCE(f.submitted_by_id, m.created_by_id, u.user_id, c.author_id);

  CREATE TEMP TABLE self_heat ON COMMIT DROP AS
    SELECT e.id, e.item_kind, e.fact_id
      FROM heat_events e
      LEFT JOIN facts f ON e.item_kind = 'fact' AND f.id = e.item_id
      LEFT JOIN memes m ON e.item_kind = 'meme' AND m.id = e.item_id
      LEFT JOIN user_ai_images u ON e.item_kind = 'overhype' AND u.id = e.item_id
     WHERE e.kind = 'reaction'
       AND e.user_id IS NOT NULL
       AND e.user_id = COALESCE(f.submitted_by_id, m.created_by_id, u.user_id);

  -- Hold the rows: facts first (heat's and the recount's), then the rest.
  PERFORM 1 FROM facts WHERE id IN (
    SELECT target_id FROM self_reactions WHERE target_type = 'fact' UNION SELECT fact_id FROM self_heat
  ) ORDER BY id FOR NO KEY UPDATE;
  PERFORM 1 FROM memes WHERE id IN (SELECT target_id FROM self_reactions WHERE target_type = 'meme') ORDER BY id FOR NO KEY UPDATE;
  PERFORM 1 FROM user_ai_images WHERE id IN (SELECT target_id FROM self_reactions WHERE target_type = 'overhype') ORDER BY id FOR NO KEY UPDATE;
  PERFORM 1 FROM comments WHERE id IN (SELECT target_id FROM self_reactions WHERE target_type = 'comment') ORDER BY id FOR NO KEY UPDATE;

  SELECT count(*) FILTER (WHERE target_type = 'fact'), count(*) FILTER (WHERE target_type = 'meme'),
         count(*) FILTER (WHERE target_type = 'overhype'), count(*) FILTER (WHERE target_type = 'comment')
    INTO n_fact, n_meme, n_overhype, n_comment FROM self_reactions;
  SELECT count(*) FILTER (WHERE item_kind = 'fact'), count(*) FILTER (WHERE item_kind = 'meme'),
         count(*) FILTER (WHERE item_kind = 'overhype')
    INTO e_fact, e_meme, e_overhype FROM self_heat;

  DELETE FROM reactions WHERE id IN (SELECT id FROM self_reactions);
  DELETE FROM heat_events WHERE id IN (SELECT id FROM self_heat);

  -- The recount (lib/reactions.ts refreshTargetCounts): a row counts once for
  -- each reaction in its set, and once as a person.
  WITH targets AS (SELECT DISTINCT target_id AS id FROM self_reactions WHERE target_type = 'fact'),
  agg AS (
    SELECT t.id,
           COALESCE((SELECT jsonb_object_agg(e, n) FROM (
             SELECT e, count(*)::int AS n FROM reactions r, unnest(r.reaction_types) AS e
              WHERE r.target_type = 'fact' AND r.target_id = t.id AND e <> 'dislike' GROUP BY e) x), '{}'::jsonb) AS counts,
           (SELECT count(*) FROM reactions r WHERE r.target_type = 'fact' AND r.target_id = t.id
              AND r.reaction_types && ARRAY['like', 'fire', 'laugh', 'love', 'mindblown']::varchar(16)[])::int AS up,
           (SELECT count(*) FROM reactions r WHERE r.target_type = 'fact' AND r.target_id = t.id
              AND 'dislike' = ANY (r.reaction_types))::int AS down
      FROM targets t
  )
  UPDATE facts f SET reaction_counts = a.counts, upvotes = a.up, downvotes = a.down, score = a.up - a.down,
         wilson_score = CASE WHEN a.up + a.down = 0 THEN 0 ELSE
           ((a.up::float8 / (a.up + a.down)) + 1.96 * 1.96 / (2 * (a.up + a.down))
             - 1.96 * sqrt(((a.up::float8 / (a.up + a.down)) * (1 - a.up::float8 / (a.up + a.down))) / (a.up + a.down) + 1.96 * 1.96 / (4.0 * (a.up + a.down) * (a.up + a.down))))
           / (1 + 1.96 * 1.96 / (a.up + a.down)) END
    FROM agg a WHERE f.id = a.id;
  GET DIAGNOSTICS n_recounted = ROW_COUNT;

  WITH targets AS (SELECT DISTINCT target_type, target_id AS id FROM self_reactions WHERE target_type IN ('meme', 'overhype', 'comment')),
  agg AS (
    SELECT t.target_type, t.id,
           COALESCE((SELECT jsonb_object_agg(e, n) FROM (
             SELECT e, count(*)::int AS n FROM reactions r, unnest(r.reaction_types) AS e
              WHERE r.target_type = t.target_type AND r.target_id = t.id AND e <> 'dislike' GROUP BY e) x), '{}'::jsonb) AS counts,
           COALESCE((SELECT count(*) FROM reactions r, unnest(r.reaction_types) AS e
              WHERE r.target_type = t.target_type AND r.target_id = t.id AND e <> 'dislike'), 0)::int AS total,
           (SELECT count(*) FROM reactions r WHERE r.target_type = t.target_type AND r.target_id = t.id
              AND r.reaction_types && ARRAY['like', 'fire', 'laugh', 'love', 'mindblown']::varchar(16)[])::int AS people
      FROM targets t
  ), m AS (
    UPDATE memes x SET reaction_counts = a.counts, reaction_total = a.total, reaction_people = a.people
      FROM agg a WHERE a.target_type = 'meme' AND x.id = a.id RETURNING 1
  ), c AS (
    UPDATE comments x SET reaction_counts = a.counts, reaction_total = a.total, reaction_people = a.people
      FROM agg a WHERE a.target_type = 'comment' AND x.id = a.id RETURNING 1
  ), o AS (
    -- An Overhype is not ranked, so it stores no people count.
    UPDATE user_ai_images x SET reaction_counts = a.counts, reaction_total = a.total
      FROM agg a WHERE a.target_type = 'overhype' AND x.id = a.id RETURNING 1
  )
  SELECT n_recounted + (SELECT count(*) FROM m) + (SELECT count(*) FROM c) + (SELECT count(*) FROM o) INTO n_recounted;

  -- Heat from the remaining events (lib/heat.ts recomputeHeat).
  UPDATE facts f
     SET heat = COALESCE((
           SELECT sum((CASE e.kind WHEN 'reaction' THEN 1::float8 WHEN 'share' THEN 3::float8 WHEN 'made' THEN 5::float8 ELSE 0 END)
                      * power(0.5, extract(epoch from (now() - e.created_at))::float8 / (90::float8 * 86400.0)))
             FROM heat_events e WHERE e.fact_id = f.id), 0),
         heat_at = now()
   WHERE f.id IN (SELECT DISTINCT fact_id FROM self_heat);
  GET DIAGNOSTICS n_heated = ROW_COUNT;

  RAISE NOTICE '0230: self-reactions removed: % fact, % meme, % Overhype, % comment; self-credited heat events removed: % fact, % meme, % Overhype; % item(s) recounted, % fact(s) heat recomputed',
    n_fact, n_meme, n_overhype, n_comment, e_fact, e_meme, e_overhype, n_recounted, n_heated;
END $$;
