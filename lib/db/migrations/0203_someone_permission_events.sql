-- Someone Else permission events, and consent out of provenance (plan
-- docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 2, product intent 6;
-- Q47: 1, David 2026-12-03; Issue #1542).
--
-- someone_permission_events: one row per Someone Else Overhype admitted from
-- now on: account id, picture id, which tick, its wording version, when. The
-- account and picture ids are plain values with no foreign key, so no purge or
-- content deletion cascades into the table. Kept 3 years from created_at
-- (the retention-windows job). No backfill: an Overhype admitted before this
-- release gets no manufactured wording version.
--
-- image_provenance.snapshot: the consent field (snapshot.attempt.memberConsent)
-- is removed from every existing snapshot; every other field is untouched.
-- New snapshots no longer carry it (imagePromptJobs.ts, attemptLineage).
--
-- Row states (snapshots): with the field -> stripped; without it (new, already
-- stripped, or never a member picture) -> untouched; a snapshot with no
-- attempt object -> untouched. A re-run finds nothing to strip and changes
-- nothing; every DDL is IF NOT EXISTS. The count stripped is raised as a
-- NOTICE for the merge report.
--
-- memes.search_excluded: a meme embedding a Someone Else Overhype keeps its
-- no-index signal with it, so the signal survives the source Overhype's
-- deletion (Codex review, PR #1546). Backfilled two ways: (1) from the
-- recorded source, where its row still exists: an ai_picture source drawn of
-- someone -> true; (2) where the source row is already purged, from the
-- picture-tracing record, which outlives it: the meme's provenance record names
-- its background's record, followed up to three hops (a marked copy names its
-- original), and a record whose snapshot's attempt was drawn of someone ->
-- true. A meme reaching neither stays false: a Me picture, or a pre-provenance
-- meme with nothing left to read. A re-run sets nothing new. A meme the previous
-- release saves during the deploy is covered while its source exists (the
-- serving paths read the lineage too).
-- Recovery: restore the previous code; the new table and column are ignored by it. The
-- strip is deliberately irreversible: the consent field must not survive
-- anywhere but the permission record (Q47: 1).

CREATE TABLE IF NOT EXISTS "someone_permission_events" (
  "id" bigserial PRIMARY KEY,
  "user_id" varchar(255) NOT NULL,
  "attempt_id" bigint NOT NULL,
  "wording" varchar(16) NOT NULL,
  "wording_version" varchar(40) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_someone_permission_events_created_at" ON "someone_permission_events" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_someone_permission_events_attempt" ON "someone_permission_events" ("attempt_id");
--> statement-breakpoint
DO $$
DECLARE stripped integer;
BEGIN
  UPDATE "image_provenance"
     SET "snapshot" = jsonb_set("snapshot", '{attempt}', ("snapshot"->'attempt') - 'memberConsent')
   WHERE jsonb_typeof("snapshot"->'attempt') = 'object'
     AND ("snapshot"->'attempt') ? 'memberConsent';
  GET DIAGNOSTICS stripped = ROW_COUNT;
  RAISE NOTICE '0203: consent stripped from % provenance snapshot(s)', stripped;
END $$;
--> statement-breakpoint
ALTER TABLE "memes" ADD COLUMN IF NOT EXISTS "search_excluded" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
DO $$
DECLARE marked integer;
BEGIN
  UPDATE "memes" m
     SET "search_excluded" = true
    FROM "user_ai_images" u
    JOIN "image_prompt_attempts" a ON a.id = u.attempt_id
   WHERE m."image_source"->>'type' = 'ai_picture'
     AND (m."image_source"->>'aiImageId') ~ '^[0-9]+$'
     AND u.id = (m."image_source"->>'aiImageId')::bigint
     AND a.member_subject->>'kind' = 'someone'
     AND m."search_excluded" = false;
  GET DIAGNOSTICS marked = ROW_COUNT;
  RAISE NOTICE '0203: % meme(s) embedding a Someone Else Overhype marked search-excluded from their source', marked;
  WITH RECURSIVE chain AS (
    SELECT p.meme_slug AS slug, p.source_provenance_id AS next_id, 0 AS depth
      FROM "image_provenance" p
     WHERE p.meme_slug IS NOT NULL AND p.source_provenance_id IS NOT NULL
    UNION ALL
    SELECT c.slug, p.source_provenance_id, c.depth + 1
      FROM chain c JOIN "image_provenance" p ON p.id = c.next_id
     WHERE c.depth < 3 AND p.source_provenance_id IS NOT NULL
  ), someone AS (
    SELECT DISTINCT c.slug
      FROM chain c JOIN "image_provenance" p ON p.id = c.next_id
     WHERE p.snapshot->'attempt'->'memberSubject'->>'kind' = 'someone'
  )
  UPDATE "memes" m
     SET "search_excluded" = true
    FROM someone s
   WHERE m."permalink_slug" = s.slug
     AND m."image_source"->>'type' = 'ai_picture'
     AND m."search_excluded" = false;
  GET DIAGNOSTICS marked = ROW_COUNT;
  RAISE NOTICE '0203: % more meme(s) marked from the picture-tracing record (source already gone)', marked;
END $$;
