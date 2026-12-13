-- The item status record (launch Phase 17, increment 2; plan
-- docs/plans/PLAN_PHASE17_UX_POLISH.md, approved by David 2026-12-12; Issue
-- #1566). EXPAND only: one new table. No backfill (the plan's decision): an
-- item hidden before this ships has no row and gets the neutral answer.
--
-- item_status_records: one row per public item address (a fact's id, a
-- meme's or an Overhype's slug) that stopped being available for a reason,
-- written by the code that made the change, only when the item was publicly
-- available immediately before. classification is 'maker_deleted',
-- 'under_review' or 'removed'; reason is 'copyright' or 'guidelines' or
-- null; deleted_by is 'maker' or 'takedown' or null. No member reference,
-- picture, text or free-text reason, so no cascade from account deletion.
--
-- Row states:
--   - every existing row of every existing table: untouched.
--   - no row for an address: the neutral answer (as today).
--   - a row: its answer; one current row per item (primary key) and address.
--   - the item restored: the row is deleted by the code that restored it.
--   - a re-run: IF NOT EXISTS on the table and index; a no-op.
--   - the previous release: never reads or writes the table.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and drop the table. No earlier code reads it.

CREATE TABLE IF NOT EXISTS "item_status_records" (
  -- 'fact', 'meme' or 'overhype', typed in code. No CHECK: an IN-list's
  -- printed form changes when a dump is restored, and production receives
  -- its structure by Replit's copy (as migration 0228).
  "item_kind" varchar(16) NOT NULL,
  "item_key" text NOT NULL,
  "address" text NOT NULL,
  "classification" varchar(16) NOT NULL,
  "reason" varchar(16),
  "deleted_by" varchar(16),
  "was_public" boolean NOT NULL,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "item_status_records_item_kind_item_key_pk" PRIMARY KEY ("item_kind", "item_key")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_item_status_records_address" ON "item_status_records" ("item_kind", "address");
