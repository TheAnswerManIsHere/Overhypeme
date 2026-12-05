-- Sign-up consent per list (Issue #1535; plan
-- docs/plans/PLAN_SIGNUP_PER_LIST_CONSENT.md, approved by David 2026-12-05).
-- EXPAND only: one nullable column, two CHECKs, one partial unique index, and
-- the historical repair that files each member's single recorded sign-up
-- answer under every list.
--
-- email_list_choice_history.signup_method: how a sign-up answer was given
-- (ticked / default_checked / declined). Set only on `signup` rows. A member's
-- sign-up answer for a list is their one `signup` row for it; the partial
-- unique index makes "one" a construct, so concurrent repairs cannot record an
-- answer twice. Today every `signup` row was written only for a choice row that
-- won its (user_id, topic) primary-key insert, so no existing pair has two; the
-- index is still created plainly, so a violation fails this migration loudly
-- rather than deleting history.
--
-- Row states (the historical repair; onboarded members only):
--   - method recorded, `signup` row with null method -> method filled
--   - method recorded, no `signup` row for a list (a complaint or bounce made
--     the choice row first) -> one `signup` row inserted from the account's
--     answer, wording version and time; the current choice is untouched
--   - method NULL -> no change ("not recorded"; never becomes a decline)
--   - not onboarded -> no change
--   - re-run, or already filled -> no change
--   - written by the new release -> already complete; matched by nothing
--
-- The same repair runs in the application (lib/emailChoices.ts,
-- repairSignupRecords) at start, before each Fact of the Day batch, on a
-- Profile save and before the admin counts, so a sign-up the previous release
-- completes during the deploy overlap is filed too. A test runs both copies.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and leave all of this in place. It never reads the column, and its
-- own `signup` inserts only follow a won choice-row insert, so they never meet
-- the index. Its counts read the account columns, so members who completed
-- under the new release show as "not recorded" there (David, Q3: 1).

ALTER TABLE "email_list_choice_history" ADD COLUMN IF NOT EXISTS "signup_method" varchar(16);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_list_choice_history_signup_method_check' AND conrelid = 'email_list_choice_history'::regclass) THEN
    ALTER TABLE "email_list_choice_history" ADD CONSTRAINT "email_list_choice_history_signup_method_check"
      CHECK (("signup_method" IS NULL) OR (("signup_method")::text = ANY (ARRAY['ticked'::text, 'default_checked'::text, 'declined'::text])));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_list_choice_history_signup_method_source_check' AND conrelid = 'email_list_choice_history'::regclass) THEN
    ALTER TABLE "email_list_choice_history" ADD CONSTRAINT "email_list_choice_history_signup_method_source_check"
      CHECK (("signup_method" IS NULL) OR (("source")::text = 'signup'::text));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_email_list_choice_history_signup"
  ON "email_list_choice_history" ("user_id", "topic") WHERE "source" = 'signup';

-- The historical repair. Kept identical to repairSignupRecords() in
-- artifacts/api-server/src/lib/emailChoices.ts (a test runs both).
WITH filled AS (
  UPDATE email_list_choice_history h
     SET signup_method = u.marketing_consent_method
    FROM users u
   WHERE h.user_id = u.id
     AND h.source = 'signup'
     AND h.signup_method IS NULL
     AND u.onboarding_completed_at IS NOT NULL
     AND u.marketing_consent_method IS NOT NULL
  RETURNING 1
), inserted AS (
  INSERT INTO email_list_choice_history (user_id, topic, subscribed, source, wording_version, signup_method, created_at)
  SELECT u.id, t.topic,
         u.marketing_consent_method IN ('default_checked', 'ticked'),
         'signup',
         u.marketing_consent_wording_version,
         u.marketing_consent_method,
         COALESCE(u.marketing_consent_at, u.onboarding_completed_at)
    FROM users u
   CROSS JOIN (VALUES ('fact_of_the_day'), ('product_news')) AS t(topic)
   WHERE u.onboarding_completed_at IS NOT NULL
     AND u.marketing_consent_method IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM email_list_choice_history h
                      WHERE h.user_id = u.id AND h.topic = t.topic AND h.source = 'signup')
  ON CONFLICT (user_id, topic) WHERE source = 'signup' DO NOTHING
  RETURNING 1
)
SELECT (SELECT count(*) FROM filled)::int AS filled, (SELECT count(*) FROM inserted)::int AS inserted;
-- End of the historical repair.

-- The counts the migration log shows: sign-up records with an answer, and
-- those left "not recorded" (members onboarded before the answer was kept).
DO $$
DECLARE
  recorded int;
  unrecorded int;
BEGIN
  SELECT count(*) FILTER (WHERE signup_method IS NOT NULL), count(*) FILTER (WHERE signup_method IS NULL)
    INTO recorded, unrecorded
    FROM email_list_choice_history WHERE source = 'signup';
  RAISE NOTICE '[0216] sign-up records per list with an answer: %, not recorded: %', recorded, unrecorded;
END $$;
