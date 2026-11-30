-- Linked sign-in methods (Issue #846; plan docs/plans/PLAN_LINKED_SIGN_IN.md,
-- Data Model and Migration Impact).
--
-- EXPAND only. Two new tables and two nullable columns on oauth_pending_states;
-- nothing existing is rewritten, and no row is written.
--
-- 1. user_sign_in_identities: a Google or Apple identity, keyed by the
--    provider's permanent subject (`sub`), connected to one account. The email
--    is a contact fact only. A row with disconnected_at set is remembered so the
--    email rule never reattaches it; a row with a NULL subject is the marker
--    for a provider disconnected before its subject was ever captured (an
--    unconverted users.google_linked / apple_linked flag).
--    - (provider, subject) is unique where subject is not null: one identity,
--      one owner. This index is what makes "never reassigned by email" hold.
--    - subject is NULL only on a disconnected row.
--    - Several identities of one provider may be connected to one account
--      (plan, Settled Decisions: S7 must still reach the account).
-- 2. pending_sign_in_identities: a provider sign-in that matched no account,
--    held for at most 10 minutes while the person chooses "Sign in and connect
--    it" or "Create a new account". Keyed by the hash of a random token held in
--    an HTTP-only cookie in the browser that completed the provider sign-in.
-- 3. oauth_pending_states.browser_binding_hash: the hash of a per-journey value
--    held in a cookie set when the journey starts; the callback refuses a
--    journey whose cookie is missing or different (C5). A row written before
--    this deploy has none and is refused like an expired one (at most 10
--    minutes of in-flight sign-ins).
--    oauth_pending_states.connect_pending: the journey is the "Sign in and
--    connect it" step's sign-in, so an unrecognised result must not replace the
--    pending identity the person is connecting.
--
-- The CHECKs are written in the form PostgreSQL prints back, so a dump and
-- restore compares equal to a migrated database (0156's practice).
--
-- Row states: old accounts have no identity rows. An account with a legacy
-- flag and no row is "unconverted" and converts on its next matching sign-in
-- or by Profile's Confirm. Partial, failed and skipped states cannot arise:
-- nothing is backfilled. A second run is a no-op at each statement.
-- Rollback of the schema is never needed; rollback of the code to email-only
-- matching is not offered (plan: recovery is a corrective release).

CREATE TABLE IF NOT EXISTS "user_sign_in_identities" (
  "id" serial PRIMARY KEY,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" varchar(16) NOT NULL,
  "subject" text,
  "email" text,
  "connected_at" timestamp with time zone NOT NULL DEFAULT now(),
  "disconnected_at" timestamp with time zone,
  "last_sign_in_at" timestamp with time zone
);

DO $$ BEGIN
  ALTER TABLE "user_sign_in_identities" ADD CONSTRAINT "usii_provider_chk" CHECK (((provider)::text = ANY ((ARRAY['google'::character varying, 'apple'::character varying])::text[])));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "user_sign_in_identities" ADD CONSTRAINT "usii_subject_chk" CHECK ("subject" IS NOT NULL OR "disconnected_at" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "usii_provider_subject_uq" ON "user_sign_in_identities" ("provider", "subject") WHERE "subject" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "usii_user_idx" ON "user_sign_in_identities" ("user_id");

CREATE TABLE IF NOT EXISTS "pending_sign_in_identities" (
  "token_hash" varchar(64) PRIMARY KEY,
  "provider" varchar(16) NOT NULL,
  "subject" text NOT NULL,
  "email" text,
  "email_verified" boolean NOT NULL DEFAULT false,
  "first_name" varchar,
  "last_name" varchar,
  "picture_url" text,
  "return_to" text NOT NULL DEFAULT '/',
  "expires_at" timestamp with time zone NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "pending_sign_in_identities" ADD CONSTRAINT "psii_provider_chk" CHECK (((provider)::text = ANY ((ARRAY['google'::character varying, 'apple'::character varying])::text[])));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "psii_expires_idx" ON "pending_sign_in_identities" ("expires_at");

ALTER TABLE "oauth_pending_states" ADD COLUMN IF NOT EXISTS "browser_binding_hash" varchar(64);
ALTER TABLE "oauth_pending_states" ADD COLUMN IF NOT EXISTS "connect_pending" boolean NOT NULL DEFAULT false;

DO $$
DECLARE g bigint; a bigint;
BEGIN
  SELECT count(*) INTO g FROM users WHERE google_linked;
  SELECT count(*) INTO a FROM users WHERE apple_linked;
  RAISE NOTICE '[0183] legacy-linked accounts (unconverted): google %, apple %; identity rows written 0', g, a;
END $$;
