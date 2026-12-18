-- Screen-size copies of pictures, Phase 1 (Issue #2017; plan
-- docs/plans/PLAN_SCREEN_SIZE_COPIES.md, approved by David 2026-12-18,
-- *Data Model and Migration Impact*). EXPAND only: two new tables and one
-- widened closed list. The previous release never reads either table and
-- never writes the new provenance kind.
--
-- 1. picture_copies: the published copies, one per (source path, size).
--    A row is written only at publication and never edited; a copy is
--    replaced only by destroying it and making it again. `object_path` NULL
--    records that the source is already within the size's bound, so that
--    size serves the source itself (never upscaled) and is never
--    outstanding work. Keyed by the source's object path, never by a path
--    naming convention, and no foreign key: the row outlives nothing, and
--    every destroying path removes it with its source.
-- 2. picture_copy_attempts: every attempt to make one copy, named before its
--    file is stored (the "Max it" precedent, migration 0239). `pending` is
--    the durable cleanup obligation: it names a path unique to the attempt
--    and does not depend on the source still existing. `published` is the
--    attempt whose file picture_copies now names; `abandoned` is one whose
--    file was queued for deletion (stored_file_deletions, reason
--    'copy_unpublished', a free-text column: no constraint changes), kept
--    until `discharged_at` says storage was checked and holds no late file.
--    `owner_token` is the worker's: cleanup checks the exact attempt.
-- 3. The provenance kind list gains 'screen_copy': a copy's own record,
--    chained to its source's (source_provenance_id). Widening only, so
--    every existing row still satisfies it.
-- 4. picture_copy_conversion: per source kind, when automatic copy work may
--    reach the pictures stored before this release. The plan holds the
--    conversion of an existing population until its dry-run report has been
--    given to David, so until `started_at` is set the upload trigger, the
--    hourly sweep and read-triggered repair cover only pictures stored since
--    `covers_since` (this migration's run); the backfill's write pass sets
--    `started_at`. One row per kind; Phase 2 adds its kinds' rows.
--
-- Row-state matrix: no existing row changes. The copy tables start empty; the
-- backfill (dry run first, reported to David before it writes) fills them.
-- A re-run is a no-op: every statement is IF NOT EXISTS or a DROP-then-ADD
-- of the same widened constraint.
--
-- Recovery: revert generation and sized requests, keep this schema; retire
-- stored copies through stored_file_deletions (their provenance records
-- stay); drop the tables only in a later migration once cleanup is verified
-- and no code reads them.

CREATE TABLE IF NOT EXISTS "picture_copies" (
  "id" bigserial PRIMARY KEY,
  "source_object_path" text NOT NULL,
  "size" varchar(8) NOT NULL,
  "object_path" text,
  "attempt_id" bigint,
  "provenance_id" bigint,
  "sha256" varchar(64),
  "mime" varchar(32),
  "byte_size" integer,
  "width" integer,
  "height" integer,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "picture_copies_size_check" CHECK (((size)::text = ANY ((ARRAY['avatar'::character varying, 'thumb'::character varying, 'tile'::character varying, 'screen'::character varying, 'og'::character varying])::text[]))),
  CONSTRAINT "picture_copies_file_check" CHECK ("object_path" IS NULL OR ("sha256" IS NOT NULL AND "provenance_id" IS NOT NULL AND "width" IS NOT NULL AND "height" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_copies_source_size" ON "picture_copies" ("source_object_path", "size");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_copies_object_path" ON "picture_copies" ("object_path") WHERE "object_path" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_copies_sha256" ON "picture_copies" ("sha256") WHERE "sha256" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "picture_copy_attempts" (
  "id" bigserial PRIMARY KEY,
  "source_object_path" text NOT NULL,
  "size" varchar(8) NOT NULL,
  "object_path" text NOT NULL,
  "state" varchar(12) NOT NULL DEFAULT 'pending',
  "owner_token" uuid NOT NULL,
  "failure" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "abandoned_at" timestamptz,
  "discharged_at" timestamptz,
  CONSTRAINT "picture_copy_attempts_state_check" CHECK (((state)::text = ANY ((ARRAY['pending'::character varying, 'published'::character varying, 'abandoned'::character varying])::text[]))),
  CONSTRAINT "picture_copy_attempts_size_check" CHECK (((size)::text = ANY ((ARRAY['avatar'::character varying, 'thumb'::character varying, 'tile'::character varying, 'screen'::character varying, 'og'::character varying])::text[])))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_picture_copy_attempts_object_path" ON "picture_copy_attempts" ("object_path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_copy_attempts_source" ON "picture_copy_attempts" ("source_object_path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_copy_attempts_open" ON "picture_copy_attempts" ("updated_at") WHERE "state" = 'pending' OR ("state" = 'abandoned' AND "discharged_at" IS NULL);
--> statement-breakpoint
ALTER TABLE "image_provenance" DROP CONSTRAINT IF EXISTS "image_provenance_kind_check";
--> statement-breakpoint
ALTER TABLE "image_provenance" ADD CONSTRAINT "image_provenance_kind_check" CHECK (((kind)::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('meme_bake'::character varying)::text, ('meme_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text, ('ai_enlarged'::character varying)::text, ('screen_copy'::character varying)::text])));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "picture_copy_conversion" (
  "kind" varchar(16) PRIMARY KEY,
  "covers_since" timestamptz NOT NULL DEFAULT now(),
  "started_at" timestamptz,
  "started_by" text
);
--> statement-breakpoint
INSERT INTO "picture_copy_conversion" ("kind") VALUES ('member_upload') ON CONFLICT ("kind") DO NOTHING;
