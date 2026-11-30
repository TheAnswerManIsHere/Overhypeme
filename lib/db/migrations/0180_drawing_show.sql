-- The Overhype drawing screen becomes a show (plan docs/plans/PLAN_DRAWING_SHOW.md,
-- Issue #1370). EXPAND only: both columns are nullable and new; nothing
-- existing is rewritten or backfilled. The previous release neither reads nor
-- writes them.
--
-- image_prompt_attempts:
--   member_delivered_at  when a member's picture was delivered, written once in
--                        the delivery transaction. With created_at it is one
--                        timing sample for the engine the picture was routed
--                        to. NULL on every other attempt, on undelivered ones,
--                        and on pictures delivered before this release.
--   member_pacing        the typical time chosen for a member's picture when it
--                        was created ({medianMs, p90Ms}), never rewritten. NULL
--                        when its engine had fewer than 10 samples, and on
--                        pictures created before this release.
--
-- The index serves the sample query: delivered member pictures by the engine
-- they were routed to (the fallback's routed engine when there was one), most
-- recent first.

ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_delivered_at" timestamp with time zone;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_pacing" jsonb;

CREATE INDEX IF NOT EXISTS "IDX_ipa_member_delivered_by_routed_engine"
  ON "image_prompt_attempts" ((COALESCE("engine_fallback"->>'routedEngineId', "actual_image_engine_id")), "member_delivered_at" DESC)
  WHERE "member_delivered_at" IS NOT NULL;
