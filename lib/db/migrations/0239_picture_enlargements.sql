-- "Max it" (launch Phase 17, plan 3, increment 3, M1-M12;
-- docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md, approved by David 2026-12-13,
-- amendments 1 and 2 of 2026-12-14; Issue #1566). EXPAND only: one new table,
-- one new nullable column, two widened closed lists and the label row of a new
-- grid feature. Nothing the previous release reads changes meaning: it never
-- reads the table or the column, never writes the new producer or provenance
-- kind, and the grid lives in code (featureAccess.ts, ENTITLEMENT_GRID).
--
-- 1. picture_enlargements: one row per "Max it" run on a member's Overhype.
--    - At most one queued, running or done run per picture (M2): the partial
--      unique index UQ_picture_enlargements_active. A failed run stays,
--      traceable, and a retry is a new row.
--    - The allowance counts a member's queued, running and done runs in one
--      period (`period_ref`, written at reservation): a permanently deleted
--      picture's run keeps counting, because the row outlives the picture
--      (`image_id` ON DELETE SET NULL) and only the account's purge removes it.
--    - `request_id` makes a resend of one press the same run.
--    - The two larger files are named on the row BEFORE they are uploaded
--      (M5), so a file stored but never published is always findable: a run
--      that fails or is stranded queues them for durable deletion.
-- 2. image_generation_requests.enlargement_id: a paid upscale submission's
--    run (M3). A plain value, like attempt_id: the request record outlives
--    the run, and recovery finds a run's submission by this, never through
--    the finished drawing attempt.
-- 3. The producer list gains 'picture_enlargement'; the provenance kind list
--    gains 'ai_enlarged' (the larger untouched original; its marked copy is
--    an 'ai_marked' record chained to it, M4). Widening only, so every
--    existing row still satisfies both.
-- 4. feature_flags gains the label of `max_it`, which the read-only Features
--    page shows. ON CONFLICT DO NOTHING keeps any existing label.
--
-- Row-state matrix: no existing row changes. picture_enlargements starts
-- empty; every existing image_generation_requests row gets enlargement_id
-- NULL, which is what it is (no existing request is an upscale). A re-run is
-- a no-op: every statement is IF NOT EXISTS, DROP-then-ADD of the same
-- widened constraint, or ON CONFLICT DO NOTHING.
--
-- Rollback (M12): once a run has stored files, a release that ignores this
-- table cannot find them to purge them with their picture. So rolling back
-- past this increment is not "ignore the table": either roll back only to a
-- release that still reads it, or first queue every row's
-- enlarged_path/enlarged_marked_path for deletion
-- (stored_file_deletions, reason 'enlargement_rollback') and then ignore it.
-- The table and column are never dropped by a rollback.

CREATE TABLE IF NOT EXISTS "picture_enlargements" (
  "id" bigserial PRIMARY KEY,
  "image_id" integer REFERENCES "user_ai_images"("id") ON DELETE SET NULL,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "attempt_id" bigint,
  "fact_id" integer,
  "request_id" uuid NOT NULL,
  "state" varchar(12) NOT NULL DEFAULT 'queued',
  "period_ref" text NOT NULL,
  "factor" numeric(4,2) NOT NULL,
  "recipe" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "endpoint_id" text,
  "source_width" integer,
  "source_height" integer,
  "output_width" integer,
  "output_height" integer,
  "enlarged_path" text,
  "enlarged_marked_path" text,
  "failure_code" varchar(48),
  "failure_message" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  CONSTRAINT "picture_enlargements_state_check" CHECK (((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying, 'failed'::character varying])::text[]))),
  CONSTRAINT "picture_enlargements_done_check" CHECK ("state" <> 'done' OR ("enlarged_path" IS NOT NULL AND "enlarged_marked_path" IS NOT NULL AND "finished_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_enlargements_active" ON "picture_enlargements" ("image_id") WHERE (((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying])::text[])) AND (image_id IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_enlargements_request" ON "picture_enlargements" ("user_id", "request_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_allowance" ON "picture_enlargements" ("user_id", "period_ref") WHERE "state" <> 'failed';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_open" ON "picture_enlargements" ("updated_at") WHERE ((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying])::text[]));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_image" ON "picture_enlargements" ("image_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_enlarged_path" ON "picture_enlargements" ("enlarged_path") WHERE "enlarged_path" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_enlarged_marked_path" ON "picture_enlargements" ("enlarged_marked_path") WHERE "enlarged_marked_path" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "enlargement_id" bigint;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_igr_enlargement_id" ON "image_generation_requests" ("enlargement_id") WHERE "enlargement_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "image_generation_requests" DROP CONSTRAINT IF EXISTS "image_generation_requests_producer_check";
--> statement-breakpoint
ALTER TABLE "image_generation_requests" ADD CONSTRAINT "image_generation_requests_producer_check" CHECK (((producer)::text = ANY (ARRAY[('product_render'::character varying)::text, ('review_render'::character varying)::text, ('eval_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('engine_workbench'::character varying)::text, ('picture_enlargement'::character varying)::text])));
--> statement-breakpoint
ALTER TABLE "image_provenance" DROP CONSTRAINT IF EXISTS "image_provenance_kind_check";
--> statement-breakpoint
ALTER TABLE "image_provenance" ADD CONSTRAINT "image_provenance_kind_check" CHECK (((kind)::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('meme_bake'::character varying)::text, ('meme_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text, ('ai_enlarged'::character varying)::text])));
--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "display_name", "description") VALUES
  ('max_it', 'Max it',
   'Enlarge one of your own Overhypes once, so its full-screen view and download are sharper and higher resolution.')
ON CONFLICT ("key") DO NOTHING;

-- A report's handling copy names the stored file it copies (Phase 17 plan 3, M6): a maxed Overhype's
-- screen and larger versions can be different evidence. Copies made before this keep a null source.
ALTER TABLE "handling_copies" ADD COLUMN IF NOT EXISTS "source_path" text;
