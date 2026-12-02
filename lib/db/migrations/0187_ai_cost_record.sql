-- The AI cost record (launch Phase 11, increment 1; plan
-- docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, approved by David 2026-12-02;
-- Issue #1435). EXPAND only: five new tables and two nullable columns.
--
-- 1. ai_cost_records: one row per paid AI provider submission (retries
--    included), with no account id, job id, fact id, file name or prompt text.
--    Kept 120 days, removed a whole day at a time once the day is final.
-- 2. ai_cost_daily_totals: permanent, identifier-free daily totals.
-- 3. ai_cost_days: per UTC day, whether it is final and its frozen coverage.
-- 4. server_starts and cost_recording_observations: the durable evidence the
--    coverage statement is built from (the heartbeat table is pruned at 15
--    minutes and cannot be).
-- 5. async_jobs.cost_context (jsonb, null): who started a job and what funded
--    it, restored around its handler.
-- 6. image_generation_requests.cost_recorded_at (null): "this request is
--    already counted", set with the cost row in one transaction.
--
-- Row-state matrix: no backfill. Existing jobs have no cost_context and run as
-- "system"; existing image requests have no cost_recorded_at and the receipt
-- repair ignores requests created before the first recording server started,
-- so spending before this release is not reconstructed (plan item 7).
--
-- Idempotent: every statement is IF NOT EXISTS / DROP IF EXISTS. CHECKs are in
-- the form PostgreSQL prints after a dump and restore.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

CREATE TABLE IF NOT EXISTS "ai_cost_records" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
  "day" date NOT NULL,
  "provider" varchar(16) NOT NULL,
  "endpoint" text NOT NULL,
  "kind" varchar(48) NOT NULL,
  "initiator" varchar(12) NOT NULL,
  "funding" varchar(8) NOT NULL,
  "outcome" varchar(16) NOT NULL,
  "recorded_cost_usd" numeric(12, 6) NOT NULL,
  "cost_basis" varchar(16) NOT NULL,
  "provider_request_id" text,
  "billed_usd" numeric(12, 6),
  "bill_state" varchar(16) DEFAULT 'not_looked_up' NOT NULL,
  "bill_checked_at" timestamp with time zone
);

DO $$ BEGIN
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_provider_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_provider_check" CHECK (("provider")::text = ANY (ARRAY[('fal'::character varying)::text, ('openai'::character varying)::text]));
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_initiator_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_initiator_check" CHECK (("initiator")::text = ANY (ARRAY[('member'::character varying)::text, ('visitor'::character varying)::text, ('admin'::character varying)::text, ('system'::character varying)::text]));
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_funding_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_funding_check" CHECK (("funding")::text = ANY (ARRAY[('paid'::character varying)::text, ('unpaid'::character varying)::text]));
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_outcome_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_outcome_check" CHECK (("outcome")::text = ANY (ARRAY[('answered'::character varying)::text, ('failed'::character varying)::text, ('uncertain'::character varying)::text]));
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_cost_basis_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_cost_basis_check" CHECK (("cost_basis")::text = ANY (ARRAY[('rate'::character varying)::text, ('usage'::character varying)::text, ('estimate'::character varying)::text]));
  ALTER TABLE "ai_cost_records" DROP CONSTRAINT IF EXISTS "ai_cost_records_bill_state_check";
  ALTER TABLE "ai_cost_records" ADD CONSTRAINT "ai_cost_records_bill_state_check" CHECK (("bill_state")::text = ANY (ARRAY[('not_looked_up'::character varying)::text, ('none_yet'::character varying)::text, ('read_failed'::character varying)::text, ('billed'::character varying)::text]));
END $$;

CREATE INDEX IF NOT EXISTS "IDX_ai_cost_records_day" ON "ai_cost_records" USING btree ("day");
CREATE INDEX IF NOT EXISTS "IDX_ai_cost_records_provider_request_id" ON "ai_cost_records" USING btree ("provider_request_id") WHERE "provider_request_id" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "ai_cost_daily_totals" (
  "day" date NOT NULL,
  "provider" varchar(16) NOT NULL,
  "endpoint" text NOT NULL,
  "kind" varchar(48) NOT NULL,
  "initiator" varchar(12) NOT NULL,
  "funding" varchar(8) NOT NULL,
  "submissions" integer NOT NULL,
  "recorded_usd" numeric(14, 6) NOT NULL,
  "billed_usd" numeric(14, 6) NOT NULL,
  "unmatched_recorded_usd" numeric(14, 6) NOT NULL,
  CONSTRAINT "ai_cost_daily_totals_day_provider_endpoint_kind_initiator_funding_pk" PRIMARY KEY ("day", "provider", "endpoint", "kind", "initiator", "funding")
);

CREATE TABLE IF NOT EXISTS "ai_cost_days" (
  "day" date PRIMARY KEY,
  "finalized_at" timestamp with time zone,
  "coverage" varchar(12),
  "pictures_delivered" integer
);

DO $$ BEGIN
  ALTER TABLE "ai_cost_days" DROP CONSTRAINT IF EXISTS "ai_cost_days_coverage_check";
  ALTER TABLE "ai_cost_days" ADD CONSTRAINT "ai_cost_days_coverage_check" CHECK ((("coverage") IS NULL) OR (("coverage")::text = ANY (ARRAY[('covered'::character varying)::text, ('unknown'::character varying)::text])));
END $$;

CREATE TABLE IF NOT EXISTS "server_starts" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "instance_id" varchar(64) NOT NULL,
  "release" varchar(40),
  "records_costs" boolean NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "IDX_server_starts_started_at" ON "server_starts" USING btree ("started_at");

CREATE TABLE IF NOT EXISTS "cost_recording_observations" (
  "slot" timestamp with time zone NOT NULL,
  "instance_id" varchar(64) NOT NULL,
  "release" varchar(40),
  CONSTRAINT "cost_recording_observations_slot_instance_id_pk" PRIMARY KEY ("slot", "instance_id")
);

ALTER TABLE "async_jobs" ADD COLUMN IF NOT EXISTS "cost_context" jsonb;
ALTER TABLE "image_generation_requests" ADD COLUMN IF NOT EXISTS "cost_recorded_at" timestamp with time zone;
