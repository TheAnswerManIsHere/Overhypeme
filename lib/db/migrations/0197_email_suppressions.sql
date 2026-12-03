-- Email suppressions and processed webhook events (launch Phase 12, increment
-- 4; plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, approved by David
-- 2026-12-02, Issue #1500). EXPAND only: two new tables, no backfill. The
-- previous release neither reads nor writes either.
--
-- 1. email_suppressions: one row per (normalised address, reason). The one
--    source of whether an address is blocked: hard_bounce and complaint
--    withhold list and invite mail; invite_block withholds invites only.
-- 2. email_webhook_events: each Resend webhook event already processed, by
--    event id, so a redelivery changes nothing. No address is stored.
--
-- Row states: none exist before this migration, so there is nothing to
-- backfill; a re-run changes nothing (every DDL is IF NOT EXISTS).
-- Recovery: restore the previous application code and leave both tables in
-- place; the previous release ignores them.

CREATE TABLE IF NOT EXISTS "email_suppressions" (
  "id" serial PRIMARY KEY,
  "address_normalized" varchar(320) NOT NULL,
  "reason" varchar(16) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "email_suppressions_reason_check" CHECK (("reason")::text = ANY (ARRAY['hard_bounce'::text, 'complaint'::text, 'invite_block'::text]))
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_email_suppressions_address_reason" ON "email_suppressions" ("address_normalized", "reason");

CREATE TABLE IF NOT EXISTS "email_webhook_events" (
  "id" serial PRIMARY KEY,
  "event_id" varchar(128) NOT NULL,
  "event_type" varchar(64) NOT NULL,
  "received_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_email_webhook_events_event_id" ON "email_webhook_events" ("event_id");
CREATE INDEX IF NOT EXISTS "idx_email_webhook_events_received" ON "email_webhook_events" ("received_at");
