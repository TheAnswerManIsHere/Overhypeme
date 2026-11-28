-- "Who are we Overhyping?" (plan docs/plans/PLAN_OVERHYPE_WHO.md, Issue #1356).
-- EXPAND only: every column is nullable and new; nothing existing is rewritten
-- or backfilled. The previous release neither reads nor writes them.
--
-- upload_image_metadata — a friend's photo (Someone Else):
--   purpose                'friend' for a friend's photo; NULL for every other
--                          upload (the member's own, today's behaviour).
--   friend_deadline        when it closes to new uses if no Overhype was
--                          delivered from it (upload + 24 hours).
--   friend_closed_at       when it closed: its Overhype was delivered, or the
--                          deadline passed. No new check or request after.
--   friend_last_admitted_at the last time a request was admitted against it,
--                          so cleanup never races an admission.
--   friend_reference_url   the one tracked copy handed to the image engine.
--   friend_cleaned_at      when the live file and the engine copy were deleted.
--   friend_cleanup_error   the last cleanup step that failed, retried next run.
--
-- image_prompt_attempts:
--   member_subject         who was drawn, written by the server at admission
--                          ({kind, name, pronouns}); NULL on older attempts,
--                          which keep their frozen prompt identity.
--   member_consent         the Someone Else attestation ({wording, at}).
--   member_friend_upload   the friend's photo this attempt draws from.

ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "purpose" varchar(16);
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_deadline" timestamp with time zone;
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_closed_at" timestamp with time zone;
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_last_admitted_at" timestamp with time zone;
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_reference_url" text;
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_cleaned_at" timestamp with time zone;
ALTER TABLE "upload_image_metadata" ADD COLUMN IF NOT EXISTS "friend_cleanup_error" text;

DO $$ BEGIN
  ALTER TABLE "upload_image_metadata" ADD CONSTRAINT "uim_purpose_chk" CHECK ("purpose" IS NULL OR "purpose" IN ('friend'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "IDX_uim_friend_open" ON "upload_image_metadata" ("friend_deadline") WHERE "purpose" = 'friend' AND "friend_cleaned_at" IS NULL;

ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_subject" jsonb;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_consent" jsonb;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_friend_upload" text;

CREATE INDEX IF NOT EXISTS "IDX_ipa_member_friend_upload" ON "image_prompt_attempts" ("member_friend_upload") WHERE "member_friend_upload" IS NOT NULL;
