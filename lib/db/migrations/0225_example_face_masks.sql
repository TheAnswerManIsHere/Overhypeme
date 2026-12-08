-- Example pictures with the face covered, prototype version 1 (Issue #1733;
-- plan docs/plans/PLAN_EXAMPLE_MASK.md, approved by David 2026-12-08). EXPAND
-- only: one new table. No backfill: no example has a placement yet.
--
-- example_face_masks: where a moderator placed the cut-out on one example
-- picture (a render attempt): the oval's box, the "{Subj} face here" label's
-- box and the arrow's bend, each relative to the picture (0..1), in `mask`
-- (validated by the API on write). Keyed by the render, so a placement
-- belongs to the picture: publishing a draft example keeps it, choosing a
-- different picture does not inherit it. Removed with the render.
--
-- Row states:
--   - every existing row of every existing table: untouched.
--   - an example with no row: drawn untouched, tagged "no oval yet".
--   - a re-run: IF NOT EXISTS on the table and index; a no-op.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and drop the table. No earlier code reads it.

CREATE TABLE IF NOT EXISTS "example_face_masks" (
  "attempt_id" bigint PRIMARY KEY REFERENCES "image_prompt_attempts"("id") ON DELETE CASCADE,
  "mask" jsonb NOT NULL,
  "updated_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
