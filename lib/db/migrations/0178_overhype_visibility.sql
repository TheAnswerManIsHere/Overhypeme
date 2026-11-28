-- Overhypes, Phase 2 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §2, Issue
-- #1348). EXPAND only. The previous release neither reads nor writes it.
--
-- image_prompt_attempts.member_is_public: the visibility a member's picture
-- request chose, frozen on the attempt and applied to the Overhype when it is
-- delivered (settlement.ts). NULL when the request chose none, an older
-- client's, and every attempt made before this: delivered private, the
-- column default on user_ai_images.is_public. Never backfilled.

ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_is_public" boolean;
