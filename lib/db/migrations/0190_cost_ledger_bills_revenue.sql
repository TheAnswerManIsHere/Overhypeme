-- The cost ledger's bills and revenue (launch Phase 11, increment 2; plan
-- docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, approved by David 2026-12-02;
-- Issue #1448). EXPAND only: three new tables, nothing else touched.
--
-- 1. provider_daily_bills: what fal and OpenAI billed the whole account per UTC
--    day, re-read over a trailing window so a late bill corrects the day, and
--    kept for good so history outlives the providers' own retention.
-- 2. revenue_daily_totals: Stripe's charges, refunds, disputes and fees per UTC
--    day, per mode (test or live) and currency, in minor units. Kept for good,
--    so an account's deletion never changes past revenue.
-- 3. cost_source_reads: per bill or revenue source, when it was last tried,
--    last read and last failed, so the Costs page can say "not read yet",
--    "could not be read" (and since when), and a source unread for two days
--    rings once.
--
-- None carries an identifier of any kind: a day's totals, never a payment,
-- customer or request.
--
-- Row-state matrix: all three start empty; the readers fill them on their
-- first run. No backfill beyond what each provider's own trailing window
-- returns on that first run.
--
-- Idempotent: every statement is IF NOT EXISTS / DROP IF EXISTS. CHECKs are in
-- the form PostgreSQL prints after a dump and restore.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

CREATE TABLE IF NOT EXISTS "provider_daily_bills" (
  "provider" varchar(16) NOT NULL,
  "day" date NOT NULL,
  "scope" varchar(64) DEFAULT 'account' NOT NULL,
  "billed_usd" numeric(14, 6) NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "provider_daily_bills_pk" PRIMARY KEY ("provider", "day", "scope")
);

DO $$ BEGIN
  ALTER TABLE "provider_daily_bills" DROP CONSTRAINT IF EXISTS "provider_daily_bills_provider_check";
  ALTER TABLE "provider_daily_bills" ADD CONSTRAINT "provider_daily_bills_provider_check" CHECK (("provider")::text = ANY (ARRAY[('fal'::character varying)::text, ('openai'::character varying)::text]));
END $$;

CREATE TABLE IF NOT EXISTS "revenue_daily_totals" (
  "day" date NOT NULL,
  "livemode" boolean NOT NULL,
  "currency" varchar(3) NOT NULL,
  "charges" integer NOT NULL,
  "gross_minor" bigint NOT NULL,
  "refunds_minor" bigint NOT NULL,
  "disputes_minor" bigint NOT NULL,
  "app_fees_minor" bigint NOT NULL,
  "account_fees_minor" bigint NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "revenue_daily_totals_pk" PRIMARY KEY ("day", "livemode", "currency")
);

CREATE TABLE IF NOT EXISTS "cost_source_reads" (
  "source" varchar(32) PRIMARY KEY,
  "first_attempt_at" timestamp with time zone,
  "last_attempt_at" timestamp with time zone,
  "last_success_at" timestamp with time zone,
  "last_failure_at" timestamp with time zone,
  "last_error" varchar(200),
  "alerted_at" timestamp with time zone
);
