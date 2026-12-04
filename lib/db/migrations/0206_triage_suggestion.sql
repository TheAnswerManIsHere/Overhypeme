-- The AI's triage suggestion on a review (launch Phase 13, increment 3; plan
-- docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, approved by David 2026-12-03,
-- Q7: 1 — the AI suggests only). Expand only, no backfill.
--
-- pending_reviews.ai_suggestion         accept | duplicate | spam | offensive | lame
-- pending_reviews.ai_suggestion_reason  one sentence, bounded
-- pending_reviews.ai_suggestion_model   the model that answered
-- pending_reviews.ai_suggestion_status  pending | ok | unavailable
-- pending_reviews.ai_suggestion_note    why it is unavailable, in words
-- pending_reviews.ai_suggestion_input   sha256 of the wording and the duplicate
--                                       evidence it judged; a result is stored
--                                       only while this still matches
-- pending_reviews.ai_suggested_at       when the stored result was written
--
-- Row-state matrix:
--   existing reviews            all null: read "no suggestion (submitted before
--                               suggestions)"; nothing is backfilled.
--   rows the previous release writes after this ran
--                               null, read the same way.
-- Previous release on this schema: it never reads the columns.
-- Rollback: revert the code and keep the columns (nullable, ignored).
-- Idempotent: every statement is IF NOT EXISTS / guarded.

ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion" varchar(16);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion_reason" varchar(400);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion_model" varchar(80);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion_status" varchar(16);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion_note" varchar(200);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggestion_input" varchar(64);
ALTER TABLE "pending_reviews" ADD COLUMN IF NOT EXISTS "ai_suggested_at" timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pending_reviews_ai_suggestion_check') THEN
    ALTER TABLE "pending_reviews" ADD CONSTRAINT "pending_reviews_ai_suggestion_check"
      CHECK ((ai_suggestion)::text = ANY ((ARRAY['accept'::character varying, 'duplicate'::character varying, 'spam'::character varying, 'offensive'::character varying, 'lame'::character varying])::text[]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pending_reviews_ai_suggestion_status_check') THEN
    ALTER TABLE "pending_reviews" ADD CONSTRAINT "pending_reviews_ai_suggestion_status_check"
      CHECK ((ai_suggestion_status)::text = ANY ((ARRAY['pending'::character varying, 'ok'::character varying, 'unavailable'::character varying])::text[]));
  END IF;
END $$;
