-- "Max it" for memes, step 2 (launch Phase 17; docs/plans/PLAN_PHASE17_MEME_MAXIT.md,
-- approved by David 2026-12-18, D5, D7; Issue #1566). EXPAND only: one new
-- table, which the previous release never reads or writes.
--
-- meme_enlargements: one row per larger file of a meme, drawn from its
-- source's done "Max it" run (`enlargement_id`) with the meme's own frozen
-- words, framing, ratio and marks. The meme's existing file is never
-- rewritten; the larger file sits beside it and is what the full-screen view
-- and a download serve once `state` is done.
--   - At most one queued, running or done row per meme and source run
--     (UQ_meme_enlargements_active). A failed row stays, traceable; a retry is
--     a new row, free (no place in the allowance, no Hy).
--   - `path` is named BEFORE the file is uploaded, so a file stored but never
--     published is always findable: a row that fails or is stranded queues it
--     for deletion (stored_file_deletions), as a "Max it" run does.
--   - The row goes with its meme's row (ON DELETE CASCADE): the purge and
--     account deletion gather its file first. It goes with its run's row only
--     when the account's purge removes both.
--   - A done row's file is at most 36,000,000 px (Q108: 1).
--
-- The pass that schedules what was missed starts from done runs
-- (IDX_picture_enlargements_done) and counts a pair's failures
-- (IDX_meme_enlargements_failed), each an index lookup.
--
-- memes gains an index on its photo (`image_source->>'uploadKey'`), as 0218
-- gave it one on its Overhype: a maxed photo's memes are found by it.
--
-- Row-state matrix: the table starts empty; no existing row changes. Re-run:
-- every statement is IF NOT EXISTS or DROP-then-ADD of the same constraint.
--
-- Rollback (D11): once a larger meme file exists, a release that ignores this
-- table cannot purge it with its meme, so rolling back past this is a forward
-- repair: queue every row's `path` for deletion (stored_file_deletions,
-- reason 'enlargement_rollback'), then ignore the table. It is never dropped
-- by a rollback.

CREATE TABLE IF NOT EXISTS "meme_enlargements" (
  "id" bigserial PRIMARY KEY,
  "meme_id" integer NOT NULL REFERENCES "memes"("id") ON DELETE CASCADE,
  "enlargement_id" bigint NOT NULL REFERENCES "picture_enlargements"("id") ON DELETE CASCADE,
  "state" varchar(12) NOT NULL DEFAULT 'queued',
  "path" text,
  "width" integer,
  "height" integer,
  "attempts" integer NOT NULL DEFAULT 0,
  "failure_code" varchar(48),
  "failure_message" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  CONSTRAINT "meme_enlargements_state_check" CHECK (((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying, 'failed'::character varying])::text[]))),
  CONSTRAINT "meme_enlargements_done_check" CHECK ("state" <> 'done' OR ("path" IS NOT NULL AND "finished_at" IS NOT NULL AND "width" IS NOT NULL AND "height" IS NOT NULL)),
  CONSTRAINT "meme_enlargements_ceiling_check" CHECK ("width" IS NULL OR "height" IS NULL OR "width"::bigint * "height" <= 36000000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_meme_enlargements_active" ON "meme_enlargements" ("meme_id", "enlargement_id") WHERE ((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying])::text[]));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_meme_enlargements_meme" ON "meme_enlargements" ("meme_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_meme_enlargements_enlargement" ON "meme_enlargements" ("enlargement_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_meme_enlargements_path" ON "meme_enlargements" ("path") WHERE "path" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_memes_image_source_upload_key" ON "memes" ((image_source->>'uploadKey')) WHERE image_source->>'uploadKey' IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_meme_enlargements_open" ON "meme_enlargements" ("updated_at") WHERE ((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying])::text[]));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_meme_enlargements_failed" ON "meme_enlargements" ("meme_id", "enlargement_id") WHERE (state)::text = 'failed'::text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_picture_enlargements_done" ON "picture_enlargements" ("id") WHERE (state)::text = 'done'::text;
