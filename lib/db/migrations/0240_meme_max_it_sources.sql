-- "Max it" for memes, step 1 (launch Phase 17; docs/plans/PLAN_PHASE17_MEME_MAXIT.md,
-- approved by David 2026-12-18, D1, D3, D6; Issue #1566). EXPAND only: new nullable
-- columns or columns with a default, a partial unique index, two triggers that
-- every write of the previous release satisfies, and two checks every existing
-- row satisfies (the build-start census on the dev database, 2026-12-18: three
-- done runs, the largest 9,510,912 px of output, none queued or running).
--
-- 1. picture_enlargements gains a source kind (D1): 'overhype' (every run so
--    far, and the column's default, so the previous release's inserts are
--    Overhype runs) or 'photo', a member's uploaded photo named by its stored
--    object path (`photo_path`). The kind never changes; the reference can
--    only disappear (purge nulls `image_id`, and any delete of the photo's row
--    nulls `photo_path`, each by its foreign key ON DELETE SET NULL), so a
--    purged source's run keeps its place in the allowance. A new row must name its source (the insert trigger); a
--    check keeps the other kind's reference empty.
-- 2. A photo's runs are found by its path (IDX_picture_enlargements_photo_path,
--    which also serves the foreign key's ON DELETE). At most one queued,
--    running or done run per photo path
--    (UQ_picture_enlargements_active_photo), as UQ_picture_enlargements_active
--    holds per picture (Q85: 1).
-- 3. `intended_width`/`intended_height` (D3): the output size fixed at start,
--    at most 36,000,000 px. Null on every existing row and on a run the
--    previous release reserves; the job fills them when it first reads the
--    original.
-- 4. The done check becomes per kind (an Overhype run publishes two files, a
--    photo run one), and a done run's output is at most 36,000,000 px (Q108:
--    1). Rebuilt DROP-then-ADD: every existing done row has both files and an
--    output under the ceiling (the census above).
-- 5. memes.watermark (D6): the "include the Overhype.me watermark" choice,
--    written on every save from this release. Null on every existing meme,
--    which Max it never redraws (Q2: 1).
--
-- Row-state matrix:
-- - done Overhype run: kind 'overhype' by default; sizes as recorded; both
--   checks hold (census).
-- - detached run (picture purged, image_id NULL): kind 'overhype', unchanged;
--   neither trigger fires on this migration (no row is inserted or updated).
-- - queued, running or early-failed run without sizes: intended size NULL,
--   filled by the job on first read when work remains.
-- - a run the previous release inserts during the rollout: source_kind takes
--   its default, image_id is set, photo_path NULL: the insert trigger passes.
--   The previous release never updates source_kind or photo_path.
-- - re-run: ADD COLUMN IF NOT EXISTS, CREATE ... IF NOT EXISTS, CREATE OR
--   REPLACE FUNCTION, DROP-then-CREATE of the same triggers, DROP-then-ADD of
--   the same checks: a no-op.
--
-- Rollback (D11): until a photo run or a larger meme exists, a release that
-- ignores these columns loses nothing. Once an enlarged photo is stored, a
-- release that ignores `photo_path` cannot purge it with its photo, so rolling
-- back past this is a forward repair: queue every photo run's `enlarged_path`
-- for deletion (stored_file_deletions, reason 'enlargement_rollback'), then
-- ignore the columns. Nothing here is dropped by a rollback.

ALTER TABLE "picture_enlargements" ADD COLUMN IF NOT EXISTS "source_kind" varchar(12) NOT NULL DEFAULT 'overhype';
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD COLUMN IF NOT EXISTS "photo_path" text;
--> statement-breakpoint
ALTER TABLE "picture_enlargements" DROP CONSTRAINT IF EXISTS "picture_enlargements_photo_path_fkey";
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_photo_path_fkey" FOREIGN KEY ("photo_path") REFERENCES "upload_image_metadata"("object_path") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD COLUMN IF NOT EXISTS "intended_width" integer;
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD COLUMN IF NOT EXISTS "intended_height" integer;
--> statement-breakpoint
ALTER TABLE "picture_enlargements" DROP CONSTRAINT IF EXISTS "picture_enlargements_source_kind_check";
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_source_kind_check" CHECK (("source_kind" = 'overhype' AND "photo_path" IS NULL) OR ("source_kind" = 'photo' AND "image_id" IS NULL));
--> statement-breakpoint
ALTER TABLE "picture_enlargements" DROP CONSTRAINT IF EXISTS "picture_enlargements_done_check";
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_done_check" CHECK ("state" <> 'done' OR ("enlarged_path" IS NOT NULL AND "finished_at" IS NOT NULL AND ("source_kind" = 'photo' OR "enlarged_marked_path" IS NOT NULL)));
--> statement-breakpoint
ALTER TABLE "picture_enlargements" DROP CONSTRAINT IF EXISTS "picture_enlargements_output_ceiling_check";
--> statement-breakpoint
ALTER TABLE "picture_enlargements" ADD CONSTRAINT "picture_enlargements_output_ceiling_check" CHECK (("output_width" IS NULL OR "output_height" IS NULL OR "output_width"::bigint * "output_height" <= 36000000) AND ("intended_width" IS NULL OR "intended_height" IS NULL OR "intended_width"::bigint * "intended_height" <= 36000000));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_photo_path" ON "picture_enlargements" ("photo_path") WHERE "photo_path" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_enlargements_active_photo" ON "picture_enlargements" ("photo_path") WHERE (((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying])::text[])) AND (photo_path IS NOT NULL));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION picture_enlargement_names_its_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.source_kind = 'overhype' AND NEW.image_id IS NULL) OR (NEW.source_kind = 'photo' AND NEW.photo_path IS NULL) THEN
    RAISE EXCEPTION 'a new "Max it" run names its % source', NEW.source_kind USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "picture_enlargements_names_source" ON "picture_enlargements";
--> statement-breakpoint
CREATE TRIGGER "picture_enlargements_names_source" BEFORE INSERT ON "picture_enlargements"
  FOR EACH ROW EXECUTE FUNCTION picture_enlargement_names_its_source();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION picture_enlargement_source_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The kind never changes; a reference may only be cleared (a purge), never set or moved.
  IF NEW.source_kind IS DISTINCT FROM OLD.source_kind
    OR (NEW.photo_path IS NOT NULL AND NEW.photo_path IS DISTINCT FROM OLD.photo_path)
    OR (NEW.image_id IS NOT NULL AND NEW.image_id IS DISTINCT FROM OLD.image_id) THEN
    RAISE EXCEPTION 'a "Max it" run''s source is fixed at insert (run %)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "picture_enlargements_source_fixed" ON "picture_enlargements";
--> statement-breakpoint
CREATE TRIGGER "picture_enlargements_source_fixed" BEFORE UPDATE ON "picture_enlargements"
  FOR EACH ROW EXECUTE FUNCTION picture_enlargement_source_fixed();
--> statement-breakpoint
ALTER TABLE "memes" ADD COLUMN IF NOT EXISTS "watermark" boolean;
