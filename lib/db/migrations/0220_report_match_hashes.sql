-- An intimate image's copies are caught when they arrive (Issue #1635; plan
-- docs/plans/PLAN_PHASE9_COPY_ON_ARRIVAL.md, approved by David 2026-12-05).
-- EXPAND only: one new table, one nullable column with a CHECK, two partial
-- indexes. The previous release neither reads nor writes any of it.
--
-- report_match_hashes: the sha256 of each stored file of an intimate-image
-- report's target, recorded at intake, so an upload or a meme can find the
-- reports it copies with one indexed read, and keeps finding them after the
-- original is deleted or its provenance purged (plan, Product Intent 4).
--
-- content_reports.hash_state: whether an intimate-image report's hashes are
-- recorded. NULL is "pending": not yet recorded. That is what every existing
-- report has after this migration, and what a report the previous release
-- writes during the deploy overlap has. 'recorded' and 'unmatchable' are
-- final. A database failure while recording leaves NULL, so it is retried;
-- it never reads as unmatchable.
--
-- The backfill is not in this file. Pending reports are recorded by the
-- application (lib/reports/copyMatching.ts, recordPendingHashes): once at
-- start, and again inside the copy-matching boundary before every upload and
-- meme admission and every intimate-image uphold. One copy of the recovery
-- logic, so a report written by the previous release during the overlap is
-- recorded by the same code as one written before this migration.
--
-- Row states (content_reports):
--   - intimate-image report, any status -> hash_state NULL (pending) until
--     the application records it
--   - any other report -> hash_state NULL, never read (the index and every
--     reader filter on category 'about_me' AND intimate)
--   - re-run -> no change
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and leave all of this in place. It never reads the table or the
-- column.

CREATE TABLE IF NOT EXISTS "report_match_hashes" (
  "report_id" bigint NOT NULL REFERENCES "content_reports" ("id") ON DELETE CASCADE,
  "sha256" varchar(64) NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("report_id", "sha256")
);

CREATE INDEX IF NOT EXISTS "idx_report_match_hashes_sha256" ON "report_match_hashes" ("sha256");

ALTER TABLE "content_reports" ADD COLUMN IF NOT EXISTS "hash_state" varchar(12);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'content_reports_hash_state_chk') THEN
    ALTER TABLE "content_reports"
      -- Written in the form PostgreSQL prints back after a dump and restore,
      -- so production adoption's structure proof sees one shape (#1635).
      ADD CONSTRAINT "content_reports_hash_state_chk" CHECK (((hash_state IS NULL) OR ((hash_state)::text = ANY ((ARRAY['recorded'::character varying, 'unmatchable'::character varying])::text[]))));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_content_reports_hash_pending" ON "content_reports" ("id")
  WHERE hash_state IS NULL AND category = 'about_me' AND intimate;

-- A meme's admission asks whether its source is a listed copy of an
-- intimate-image report (known_copies @> ...), on every meme save from a photo
-- or an Overhype: indexed, so that read never scans the reports.
CREATE INDEX IF NOT EXISTS "idx_content_reports_intimate_copies" ON "content_reports" USING gin ("known_copies" jsonb_path_ops)
  WHERE category = 'about_me' AND intimate;
