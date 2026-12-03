-- The automatic check against Stripe (launch Phase 10, increment 4; plan
-- docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md, section E and "Data Model and
-- Migration Impact"; Issue #1494). EXPAND only: two new tables. The previous
-- release neither reads nor writes either.
--
-- stripe_check_items is the check's worklist: one row per (account, mode,
-- Stripe object, kind of mismatch), open until a complete run verifies it
-- resolved, reopened as a new episode on a recurrence. stripe_check_coverage
-- records, per (account, mode), how far discovery of unrecorded checkouts has
-- got and the newest run's summary. Neither is an authority for access or
-- credits: every repair re-reads Stripe.
--
-- A member's items go with the member (ON DELETE CASCADE from users, which
-- the account-deletion purge deletes). An item holds identifiers and a
-- sentence, no payment details.
--
-- Each CHECK is written in the form PostgreSQL prints back, so a copy of the
-- database (dump and restore) compares equal to the build.
--
-- Row-state matrix: both tables are new, so every existing row is "no row";
-- nothing is backfilled. The first complete run fills them.
--
-- Recovery: restore the previous code; it ignores both tables. Dropping them
-- loses no fact Stripe and the app database do not hold; the check then
-- starts again from its origin.

CREATE TABLE IF NOT EXISTS "stripe_check_items" (
  "id" bigserial PRIMARY KEY,
  "account_id" varchar(64) NOT NULL,
  "livemode" boolean NOT NULL,
  "object_id" varchar(255) NOT NULL,
  "kind" varchar(32) NOT NULL,
  "action" varchar(16) NOT NULL,
  "user_id" varchar REFERENCES "users"("id") ON DELETE CASCADE,
  "sentence" text NOT NULL,
  "explained" boolean NOT NULL DEFAULT false,
  "status" varchar(10) NOT NULL DEFAULT 'open',
  "episode" integer NOT NULL DEFAULT 1,
  "first_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
  "last_verified_at" timestamp with time zone NOT NULL DEFAULT now(),
  "announced_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  CONSTRAINT "stripe_check_items_kind_chk" CHECK (((kind)::text = ANY (ARRAY[('access_kept'::character varying)::text, ('access_missing'::character varying)::text, ('record_differs'::character varying)::text, ('payment_unrecorded'::character varying)::text, ('credits_missing'::character varying)::text, ('credits_not_taken_back'::character varying)::text, ('credits_owed_back'::character varying)::text, ('dispute_unrecorded'::character varying)::text, ('dispute_differs'::character varying)::text, ('two_billable_subscriptions'::character varying)::text, ('no_owner'::character varying)::text, ('unverifiable'::character varying)::text, ('unreadable'::character varying)::text]))),
  CONSTRAINT "stripe_check_items_action_chk" CHECK (((action)::text = ANY (ARRAY[('repair'::character varying)::text, ('another_action'::character varying)::text, ('reread'::character varying)::text]))),
  CONSTRAINT "stripe_check_items_status_chk" CHECK (((status)::text = ANY (ARRAY[('open'::character varying)::text, ('resolved'::character varying)::text])))
);
CREATE UNIQUE INDEX IF NOT EXISTS "stripe_check_items_identity_uq"
  ON "stripe_check_items" ("account_id", "livemode", "object_id", "kind");
CREATE INDEX IF NOT EXISTS "stripe_check_items_open_idx"
  ON "stripe_check_items" ("account_id", "livemode") WHERE status = 'open';
CREATE INDEX IF NOT EXISTS "stripe_check_items_user_idx"
  ON "stripe_check_items" ("user_id");

CREATE TABLE IF NOT EXISTS "stripe_check_coverage" (
  "account_id" varchar(64) NOT NULL,
  "livemode" boolean NOT NULL,
  "discovered_through" timestamp with time zone,
  "last_complete_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "last_run_complete" boolean,
  "last_run_summary" jsonb,
  -- The run in progress, if any: its step and counts, for the panel.
  "run_progress" jsonb,
  CONSTRAINT "stripe_check_coverage_pk" PRIMARY KEY ("account_id", "livemode")
);
