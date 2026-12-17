-- A removed Overhype returns its credit, and a delivery keeps what actually happened to it (launch Phase 17,
-- plan 1, Amendment 1, approved by David 2026-12-14 as Q92 with Q93: 1; Q61: 1; Issue #1566). EXPAND only:
-- one credit kind, two nullable columns. Nothing the previous release writes changes meaning, and it never
-- writes the new kind or the new columns.
--
-- 1. credit_ledger gains `picture_removed_return`: a delivered Overhype's credit returned to the lot it was
--    spent from (lot NOT NULL, credits > 0), ref = the spend's 'picture:<attempt id>', written once when a
--    decision removes the picture itself. (kind, ref, lot) is already unique (migration 0172), so a repeated
--    or reversed-and-repeated removal writes one row per spend. A system write, so the admin provenance check
--    exempts it. Migration 0173's two picture triggers fire only on `picture_return` and are untouched: a
--    delivered picture's ordinary return stays refused.
--
-- 2. image_prompt_attempts gains, for a member's picture, what delivery actually did (increment 6 reads it
--    after commit; plan, Amendment 1, D):
--      member_delivered_public    publicly available at the moment it was delivered, by the complete access
--                                 rule (its requested visibility, its fact, any restriction on arrival)
--      member_arrival_report_id   the decided report under which it arrived already removed, when it did;
--                                 no foreign key, so it outlives the picture's purge and the report's own
--                                 retention, as an audit reference
--
-- Row-state matrix: no backfill. Every existing ledger row satisfies the widened checks unchanged (each old
-- arm is copied and one kind added). Existing attempts keep NULL in both columns, read as "not recorded":
-- deliveries before this release are never reported as public or removed from these columns. Removals before
-- this release return nothing.
--
-- Idempotent: DROP/ADD CONSTRAINT inside one block, ADD COLUMN IF NOT EXISTS.
--
-- Recovery: an unmodified earlier release parses a member's statement against its closed kind list and so
-- rejects a statement holding the new kind (routes/memberCredits.ts). The way back is forward repair, or a
-- selective revert that keeps the new kind's reader and every credit already returned. Never delete a
-- returned row: the ledger is append-only by trigger.

DO $$ BEGIN
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_lot_shape_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_lot_shape_check"
    CHECK (((("kind")::text = ANY (ARRAY['free_grant'::text, 'admin_grant'::text, 'pack_grant'::text, 'membership_grant'::text])) AND ("lot_id" IS NULL) AND ("credits" > 0))
        OR ((("kind")::text = ANY (ARRAY['admin_debit'::text, 'picture_spend'::text, 'reversal'::text, 'deficit_repay'::text, 'deficit_settle_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" < 0))
        OR ((("kind")::text = ANY (ARRAY['picture_return'::text, 'reversal_release'::text, 'deficit_settle'::text, 'deficit_repay_return'::text, 'picture_removed_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" > 0)));
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_admin_provenance_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_admin_provenance_check"
    CHECK ((("kind")::text = ANY (ARRAY['free_grant'::text, 'picture_spend'::text, 'picture_return'::text,
                                         'pack_grant'::text, 'reversal'::text, 'reversal_release'::text,
                                         'deficit_repay'::text, 'deficit_settle'::text,
                                         'deficit_repay_return'::text, 'deficit_settle_return'::text,
                                         'membership_grant'::text, 'picture_removed_return'::text]))
        OR (("actor_label" IS NOT NULL) AND ("note" IS NOT NULL) AND (length(btrim("note")) > 0)));
END $$;

ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_delivered_public" boolean;
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "member_arrival_report_id" bigint;
