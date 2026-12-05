-- The support desk, increment 3 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md,
-- approved by David 2026-12-05; "Data Model and Migration Impact", increment
-- 3's row, and "History recording"). EXPAND only: one nullable column and two
-- widened CHECKs. No backfill: no earlier sign-in time is fabricated.
--
-- users.last_password_sign_in_at: when the member last signed in with their
-- password, written by the password sign-in in the transaction that creates
-- its session (routes/localAuth.ts). Before this release nothing recorded it,
-- so the console says "not recorded" for a null.
--
-- email_list_choices.source and email_list_choice_history.source gain `admin`:
-- an administrator switching a member's email choice off from Admin → Users
-- (never on: an opt-in is the member's own act). The history row is written
-- with this source and the admin's audit record names who did it.
--
-- Row states:
--   - every existing users row: gets null ("not recorded"); reads unaffected.
--   - every existing choice and history row: already satisfies the wider
--     CHECK; nothing is rewritten.
--   - a re-run: IF NOT EXISTS, and each CHECK is dropped and re-added in one
--     statement to the same definition; a no-op.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and leave all of this in place. It never reads the column. A row
-- with source `admin` written meanwhile stays valid under the wider CHECK the
-- previous release does not re-narrow; its admin counts list no `admin` key
-- and do not count it.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_password_sign_in_at" timestamp with time zone;

ALTER TABLE "email_list_choices"
  DROP CONSTRAINT IF EXISTS "email_list_choices_source_check",
  ADD CONSTRAINT "email_list_choices_source_check"
    CHECK (("source")::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text, 'admin'::text]));

ALTER TABLE "email_list_choice_history"
  DROP CONSTRAINT IF EXISTS "email_list_choice_history_source_check",
  ADD CONSTRAINT "email_list_choice_history_source_check"
    CHECK (("source")::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text, 'admin'::text]));
