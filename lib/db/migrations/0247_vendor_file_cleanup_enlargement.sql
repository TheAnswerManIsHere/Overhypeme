-- "Max it": the copy of the picture at fal lives as long as its run
-- (Issue #1993; Workstream #1566). EXPAND only: one nullable column and its
-- partial index, which the previous release never reads or writes.
--
-- vendor_file_cleanups.enlargement_id: the "Max it" run that uploaded the copy
--   (`picture_enlargements.id`); a plain value like attempt_id, so the record
--   outlives the run. The copy is kept while that run is queued or running,
--   and is due once it has ended, whatever hold_until says.
--
-- Row-state matrix: no existing row changes. Every existing row reads NULL and
-- keeps today's rule (its hold, or its attempt), including a copy the previous
-- release uploads for a run while the two releases overlap. No backfill: such a
-- copy is held 45 minutes and then deleted, as before.
-- Re-run: IF NOT EXISTS, since Replit's publish may add both before this runs.
-- Rollback: the previous release ignores the column and applies hold_until,
-- which every row still carries.
ALTER TABLE "vendor_file_cleanups" ADD COLUMN IF NOT EXISTS "enlargement_id" bigint;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_vendor_file_cleanups_enlargement" ON "vendor_file_cleanups" ("enlargement_id") WHERE "enlargement_id" IS NOT NULL;
