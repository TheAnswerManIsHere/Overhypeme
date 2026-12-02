-- Email list choices (launch Phase 12, increment 1; plan
-- docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, approved by David 2026-12-02,
-- Issue #1445). EXPAND only: three new tables and their backfill. The previous
-- release neither reads nor writes any of them.
--
-- 1. email_list_choices: the current on/off per (member, topic). No row is off.
-- 2. email_list_choice_history: every change, append-only.
-- 3. email_address_tokens: the stored random credential an unsubscribe link
--    carries, one per (kind, normalised address).
--
-- Backfill (plan, *Data Model and Migration Impact*), insert-if-absent on the
-- (user_id, topic) key, with one history row for each row it inserts:
--
--   onboarded + method default_checked / ticked -> two rows, on
--   onboarded + method declined                 -> two rows, off
--   onboarded + method NULL                     -> two rows, off (counted below)
--   not onboarded                               -> none (off by absence; rows at completion)
--   re-run, or a row already present            -> no change, no history
--
-- The same statement runs again at every start, before each Fact of the Day
-- batch and before Profile reads choices (lib/emailChoices.ts,
-- backfillListChoices), so a member onboarded by the previous release during
-- the overlap is repaired without another restart.
--
-- Idempotent: every DDL is IF NOT EXISTS, the backfill is ON CONFLICT DO
-- NOTHING. Recovery: restore the previous application code and leave all of
-- this in place (but see docs/engineering/deploy-and-rollback.md: queued list
-- mail is retired before any rollback to consent-unaware code).

CREATE TABLE IF NOT EXISTS "email_list_choices" (
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "topic" varchar(32) NOT NULL,
  "subscribed" boolean NOT NULL,
  "source" varchar(32) NOT NULL,
  "changed_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "email_list_choices_user_id_topic_pk" PRIMARY KEY ("user_id", "topic"),
  CONSTRAINT "email_list_choices_topic_check" CHECK (("topic")::text = ANY (ARRAY['fact_of_the_day'::text, 'product_news'::text])),
  CONSTRAINT "email_list_choices_source_check" CHECK (("source")::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text]))
);
CREATE INDEX IF NOT EXISTS "idx_email_list_choices_topic_on" ON "email_list_choices" ("topic") WHERE "subscribed";

CREATE TABLE IF NOT EXISTS "email_list_choice_history" (
  "id" serial PRIMARY KEY,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "topic" varchar(32) NOT NULL,
  "subscribed" boolean NOT NULL,
  "source" varchar(32) NOT NULL,
  "wording_version" varchar(40),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "email_list_choice_history_topic_check" CHECK (("topic")::text = ANY (ARRAY['fact_of_the_day'::text, 'product_news'::text])),
  CONSTRAINT "email_list_choice_history_source_check" CHECK (("source")::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text]))
);
CREATE INDEX IF NOT EXISTS "idx_email_list_choice_history_user" ON "email_list_choice_history" ("user_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_email_list_choice_history_changed" ON "email_list_choice_history" ("created_at");

CREATE TABLE IF NOT EXISTS "email_address_tokens" (
  "id" serial PRIMARY KEY,
  "token" varchar(64) NOT NULL,
  "kind" varchar(16) NOT NULL,
  "address_normalized" varchar(320) NOT NULL,
  "user_id" varchar REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "email_address_tokens_kind_check" CHECK (("kind")::text = ANY (ARRAY['member_list'::text, 'invite'::text])),
  CONSTRAINT "email_address_tokens_member_shape_check" CHECK (("kind" = 'member_list') = ("user_id" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_email_address_tokens_token" ON "email_address_tokens" ("token");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_email_address_tokens_kind_address" ON "email_address_tokens" ("kind", "address_normalized");

-- The backfill. Kept identical to backfillListChoices() in
-- artifacts/api-server/src/lib/emailChoices.ts (a test runs both).
WITH inserted AS (
  INSERT INTO "email_list_choices" ("user_id", "topic", "subscribed", "source", "changed_at")
  SELECT u."id", t.topic,
         COALESCE(u."marketing_consent_method" IN ('default_checked', 'ticked'), false),
         'signup',
         COALESCE(u."marketing_consent_at", u."onboarding_completed_at")
    FROM "users" u
   CROSS JOIN (VALUES ('fact_of_the_day'), ('product_news')) AS t(topic)
   WHERE u."onboarding_completed_at" IS NOT NULL
  ON CONFLICT ("user_id", "topic") DO NOTHING
  RETURNING "user_id", "topic", "subscribed", "changed_at"
)
INSERT INTO "email_list_choice_history" ("user_id", "topic", "subscribed", "source", "wording_version", "created_at")
SELECT i."user_id", i."topic", i."subscribed", 'signup', u."marketing_consent_wording_version", i."changed_at"
  FROM inserted i JOIN "users" u ON u."id" = i."user_id";

-- The count the plan asks for: onboarded members whose sign-up answer was
-- never recorded (onboarded before launch Phase 5's columns), given two off rows.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM "users" WHERE "onboarding_completed_at" IS NOT NULL AND "marketing_consent_method" IS NULL;
  RAISE NOTICE '[0190] onboarded members with no recorded sign-up answer (two off rows each): %', n;
END $$;
