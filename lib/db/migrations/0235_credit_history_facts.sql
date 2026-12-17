-- Credit history: every line says exactly what happened (Issue #1921; plan PLAN_CREDIT_HISTORY_WORDS.md,
-- approved by David 2026-12-15). EXPAND only: two nullable columns and one new table. Nothing the previous
-- release writes changes meaning; it never writes the new columns or the new table, and reads neither.
--
-- 1. credit_purchases gains the facts a history line names, recorded at grant by the new release:
--      membership_period   month | year | mixed — the billing period of the invoice lines that decided a
--                          membership's grant; `mixed` when they bill different periods. NULL on a membership
--                          means "not yet examined"; always NULL on a pack.
--      pack_count          how many packs a pack purchase was (> 0); always NULL on a membership.
--
-- 2. credit_movement_causes: why a take-back (`reversal`) or give-back (`reversal_release`) moved, one row per
--    explained ledger row, keyed by that row and cascading with it (the ledger's own deletion follows the
--    account's). Written by the reconciliation in the same transaction as the movement; never overwritten.
--    The ledger itself is untouched.
--
-- Row-state matrix. Every existing purchase keeps NULL in both columns, which the new release reads as
-- "awaiting the fill" (a pack reads as one pack, per the one-pack-per-checkout construct in credits/pack.ts;
-- a membership reads with the plan-not-known words, Q9). Every existing take-back and give-back has no cause
-- row and reads with the neutral words until the recurring fill pass establishes one. Rows the previous
-- release writes during the deploy window are the same state and are filled by the same pass. The checks hold
-- for every existing row (all NULL), so adding them validated cannot fail.
--
-- Each CHECK is written in the form PostgreSQL prints for the schema's declaration, so a database built by these
-- migrations and one built from the schema carry the same text (0114's practice; the structure check compares them).
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS, constraints dropped and re-added in one block.
--
-- Rollback: an application revert. The additive schema and every recorded fact stay — causes captured since
-- cannot be reconstructed — and the earlier release ignores them.

ALTER TABLE "credit_purchases" ADD COLUMN IF NOT EXISTS "membership_period" varchar(8);
ALTER TABLE "credit_purchases" ADD COLUMN IF NOT EXISTS "pack_count" integer;

DO $$ BEGIN
  ALTER TABLE "credit_purchases" DROP CONSTRAINT IF EXISTS "credit_purchases_membership_period_check";
  ALTER TABLE "credit_purchases" ADD CONSTRAINT "credit_purchases_membership_period_check"
    CHECK (((membership_period IS NULL) OR (((kind)::text = 'membership'::text) AND ((membership_period)::text = ANY ((ARRAY['month'::character varying, 'year'::character varying, 'mixed'::character varying])::text[])))));
  ALTER TABLE "credit_purchases" DROP CONSTRAINT IF EXISTS "credit_purchases_pack_count_check";
  ALTER TABLE "credit_purchases" ADD CONSTRAINT "credit_purchases_pack_count_check"
    CHECK ("pack_count" IS NULL OR ("kind" = 'pack' AND "pack_count" > 0));
END $$;

CREATE TABLE IF NOT EXISTS "credit_movement_causes" (
  "ledger_id" bigint PRIMARY KEY NOT NULL,
  "cause" varchar(16) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "credit_movement_causes" DROP CONSTRAINT IF EXISTS "credit_movement_causes_ledger_id_credit_ledger_id_fk";
  ALTER TABLE "credit_movement_causes" ADD CONSTRAINT "credit_movement_causes_ledger_id_credit_ledger_id_fk"
    FOREIGN KEY ("ledger_id") REFERENCES "credit_ledger"("id") ON DELETE CASCADE;
  ALTER TABLE "credit_movement_causes" DROP CONSTRAINT IF EXISTS "credit_movement_causes_cause_check";
  ALTER TABLE "credit_movement_causes" ADD CONSTRAINT "credit_movement_causes_cause_check"
    CHECK (((cause)::text = ANY ((ARRAY['refund'::character varying, 'dispute'::character varying, 'both'::character varying, 'refund_failed'::character varying, 'dispute_closed'::character varying, 'unknown'::character varying])::text[])));
END $$;
