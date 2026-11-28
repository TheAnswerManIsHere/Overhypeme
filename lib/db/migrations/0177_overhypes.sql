-- Overhypes, Phase 1 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md, approved by
-- David 2026-11-28, Issues #1345 and #1346). EXPAND only. The previous
-- release reads none of the new columns and writes rows they accept.
--
-- 1. upload_image_metadata.subject_check_state and subject_check_requested_at:
--    the photo's subject check, asked when the photo is ingested (§1). The
--    verdict itself stays in source_image_analysis. NULL = never asked. No
--    default: a publish that applies the DDL early marks no row.
--      'pending'  queued or running (a pending older than the queue's limit
--                 reads as failed: lib/photoSubjectCheck.ts)
--      'checked'  a verdict is stored
--      'failed'   the check could not run; only a member's press or the
--                 backfill asks again
--    A row already holding a current-version analysis is marked 'checked'
--    here, with no vision call. Every other row is left for the backfill.
--
-- 2. user_ai_images.permalink_slug and is_public: an Overhype's link and
--    audience (§2). is_public defaults false, so every picture the previous
--    release delivers stays private, and so does every existing one (Q23: 1).
--    Every member picture gets a slug here (idempotent: only rows without
--    one), with the alphabet and length lib/createMemeRecord.ts uses for a
--    meme.
--
-- 3. enforce_gag_example_set(): approved content needs its approved MALE
--    example. Female and pet stay supported and optional (David's item 4.7).
--    Grandfathering and the pending rule are unchanged. A rollback of this
--    function restores the three-kind rule, which would refuse any later
--    write to a gag approved with the male example alone (plan, Risks).
--
-- The CHECK is written in the form PostgreSQL prints after a dump and
-- restore (docs/engineering/migrations-and-backfills.md).

ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "subject_check_state" varchar(16);--> statement-breakpoint
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "subject_check_requested_at" timestamp with time zone;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uim_subject_check_state_chk' AND conrelid = 'upload_image_metadata'::regclass) THEN
    ALTER TABLE "upload_image_metadata" ADD CONSTRAINT "uim_subject_check_state_chk" CHECK ((("subject_check_state" IS NULL) OR (("subject_check_state")::text = ANY (ARRAY[('pending'::character varying)::text, ('checked'::character varying)::text, ('failed'::character varying)::text]))));
  END IF;
END $$;--> statement-breakpoint
-- A current-version verdict is already a stored check. 'v3' is
-- SOURCE_IMAGE_ANALYZER_VERSION (lib/api-zod/src/imagePromptGeneration.ts);
-- a later version leaves these rows for its own backfill.
UPDATE "upload_image_metadata"
   SET "subject_check_state" = 'checked'
 WHERE "subject_check_state" IS NULL
   AND "source_image_analysis" IS NOT NULL
   AND "source_image_analysis_version" = 'v3'
   AND COALESCE("source_image_analysis"->>'classificationMethod', '') <> 'not_analyzed';--> statement-breakpoint

ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "permalink_slug" varchar(16);--> statement-breakpoint
ALTER TABLE "user_ai_images" ADD COLUMN IF NOT EXISTS "is_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_uai_permalink_slug" ON "user_ai_images" USING btree ("permalink_slug") WHERE ("permalink_slug" IS NOT NULL);--> statement-breakpoint
DO $$
DECLARE
  r record;
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  v_slug text;
  v_done integer := 0;
  v_tries integer;
BEGIN
  FOR r IN SELECT id FROM user_ai_images WHERE image_type = 'member_picture' AND permalink_slug IS NULL ORDER BY id LOOP
    v_tries := 0;
    LOOP
      v_tries := v_tries + 1;
      SELECT string_agg(substr(v_alphabet, 1 + floor(random() * 62)::int, 1), '') INTO v_slug FROM generate_series(1, 10);
      BEGIN
        UPDATE user_ai_images SET permalink_slug = v_slug WHERE id = r.id AND permalink_slug IS NULL;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        IF v_tries >= 10 THEN RAISE; END IF;
      END;
    END LOOP;
    v_done := v_done + 1;
  END LOOP;
  RAISE NOTICE '0177: gave % member picture(s) a permalink slug', v_done;
END $$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION enforce_gag_example_set() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_gag bigint;
  v_fact integer;
  g record;
BEGIN
  IF TG_TABLE_NAME = 'fact_gags' THEN
    v_gag := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    v_gag := CASE WHEN TG_OP = 'DELETE' THEN OLD.gag_id ELSE NEW.gag_id END;
  END IF;
  SELECT fact_id INTO v_fact FROM fact_gags WHERE id = v_gag;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM facts WHERE id = v_fact FOR UPDATE;
  SELECT * INTO g FROM fact_gags WHERE id = v_gag FOR UPDATE;
  IF g.removed_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  -- Grandfathered: approved before example sets (0143) or carried over by 0139.
  -- Otherwise approved content needs its approved male example (0177).
  IF g.approved_content IS NOT NULL AND NOT (g.approved_before_example_sets OR g.approved_carried_over) THEN
    IF NOT EXISTS (
      SELECT 1 FROM fact_gag_examples WHERE gag_id = v_gag AND stage = 'approved' AND subject_kind = 'male'
    ) THEN
      RAISE EXCEPTION 'gag % is approved without its male example', v_gag
        USING ERRCODE = '23514', CONSTRAINT = 'fact_gags_approved_has_example_set';
    END IF;
  END IF;
  IF g.pending_content IS NULL AND EXISTS (
    SELECT 1 FROM fact_gag_examples WHERE gag_id = v_gag AND stage = 'pending'
  ) THEN
    RAISE EXCEPTION 'gag % has pending examples without pending content', v_gag
      USING ERRCODE = '23514', CONSTRAINT = 'fact_gag_examples_pending_has_content';
  END IF;
  RETURN NULL;
END $$;
