-- Every other cost of the platform (launch Phase 11, increment 3; plan
-- docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *Every other cost of the
-- platform*, approved by David 2026-12-02; Issue #1460). EXPAND only: three
-- new tables, nothing else touched.
--
-- 1. vendor_cost_entries: the costs an admin enters on the Costs page for a
--    vendor in the inventory (costLedger/inventory.ts): a recurring amount per
--    month or year from a start day, one bill over the days it covers, or an
--    allocation that divides a vendor's cost into a category without adding to
--    it. Never hard-deleted: ending sets end_day, removing a mistaken entry
--    sets removed_at.
-- 2. vendor_cost_shares: Overhype.me's share of a vendor shared with other
--    work, from the first day of a month on; a later row supersedes from its
--    own day and never rewrites an earlier month.
-- 3. cost_ledger_changes: who changed an entry or a share, when, and the
--    values before and after.
--
-- No member is named anywhere: the actor columns hold the admin's id, and
-- reference users ON DELETE SET NULL, as admin_actions' does, so an admin's
-- deletion clears it.
--
-- Row-state matrix: all three start empty; an admin fills the first two on the
-- page. No backfill.
--
-- Idempotent: every statement is IF NOT EXISTS / DROP IF EXISTS. CHECKs are in
-- the form PostgreSQL prints after a dump and restore.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

CREATE TABLE IF NOT EXISTS "vendor_cost_entries" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "vendor" varchar(32) NOT NULL,
  "entry_type" varchar(12) NOT NULL,
  "category" varchar(20) NOT NULL,
  "label" varchar(120) NOT NULL,
  "amount_usd" numeric(12, 2) NOT NULL,
  "period" varchar(8),
  "start_day" date NOT NULL,
  "end_day" date,
  "created_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "removed_at" timestamp with time zone
);

CREATE INDEX IF NOT EXISTS "IDX_vendor_cost_entries_vendor" ON "vendor_cost_entries" USING btree ("vendor");

DO $$ BEGIN
  ALTER TABLE "vendor_cost_entries" DROP CONSTRAINT IF EXISTS "vendor_cost_entries_entry_type_check";
  ALTER TABLE "vendor_cost_entries" ADD CONSTRAINT "vendor_cost_entries_entry_type_check" CHECK (((entry_type)::text = ANY (ARRAY[('recurring'::character varying)::text, ('bill'::character varying)::text, ('allocation'::character varying)::text])));
  ALTER TABLE "vendor_cost_entries" DROP CONSTRAINT IF EXISTS "vendor_cost_entries_category_check";
  ALTER TABLE "vendor_cost_entries" ADD CONSTRAINT "vendor_cost_entries_category_check" CHECK (((category)::text = ANY (ARRAY[('running_variable'::character varying)::text, ('running_fixed'::character varying)::text, ('building'::character varying)::text])));
  ALTER TABLE "vendor_cost_entries" DROP CONSTRAINT IF EXISTS "vendor_cost_entries_amount_check";
  ALTER TABLE "vendor_cost_entries" ADD CONSTRAINT "vendor_cost_entries_amount_check" CHECK ((amount_usd >= (0)::numeric));
  ALTER TABLE "vendor_cost_entries" DROP CONSTRAINT IF EXISTS "vendor_cost_entries_shape_check";
  ALTER TABLE "vendor_cost_entries" ADD CONSTRAINT "vendor_cost_entries_shape_check" CHECK (((((entry_type)::text = 'bill'::text) AND (period IS NULL) AND (end_day IS NOT NULL)) OR (((entry_type)::text <> 'bill'::text) AND (period IS NOT NULL))));
  ALTER TABLE "vendor_cost_entries" DROP CONSTRAINT IF EXISTS "vendor_cost_entries_days_check";
  ALTER TABLE "vendor_cost_entries" ADD CONSTRAINT "vendor_cost_entries_days_check" CHECK (((end_day IS NULL) OR (end_day >= start_day)));
END $$;

CREATE TABLE IF NOT EXISTS "vendor_cost_shares" (
  "vendor" varchar(32) NOT NULL,
  "from_day" date NOT NULL,
  "percent" numeric(5, 2) NOT NULL,
  "set_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_cost_shares_pk" PRIMARY KEY ("vendor", "from_day")
);

DO $$ BEGIN
  ALTER TABLE "vendor_cost_shares" DROP CONSTRAINT IF EXISTS "vendor_cost_shares_percent_check";
  ALTER TABLE "vendor_cost_shares" ADD CONSTRAINT "vendor_cost_shares_percent_check" CHECK (((percent >= (0)::numeric) AND (percent <= (100)::numeric)));
END $$;

CREATE TABLE IF NOT EXISTS "cost_ledger_changes" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "actor_id" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "action" varchar(24) NOT NULL,
  "vendor" varchar(32) NOT NULL,
  "entry_id" bigint,
  "before" jsonb,
  "after" jsonb
);

CREATE INDEX IF NOT EXISTS "IDX_cost_ledger_changes_at" ON "cost_ledger_changes" USING btree ("at");
