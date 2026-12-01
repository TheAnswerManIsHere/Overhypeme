-- Membership credits (launch Phase 7, increment 5; plan
-- docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §1 and §5, approved by David
-- 2026-11-25, Issue #1289). EXPAND only: one credit kind, one purchase kind,
-- one column. Nothing the previous release reads or writes changes meaning; it
-- never writes the new kinds or the new column.
--
-- 1. credit_ledger gains `membership_grant`, a LOT (lot NULL, credits > 0):
--    the credits a paid membership invoice bought; ref = the invoice id, so a
--    redelivered `invoice.paid` grants once. A system write, so the admin
--    provenance check exempts it. Its refunds and disputes use the pack's
--    reconciliation kinds unchanged (ref '<PaymentIntent>#<n>').
--
-- 2. credit_purchases admits kind 'membership' (one row per granting invoice,
--    provider_ref = the PaymentIntent that paid it, so a refund or dispute
--    listed by PaymentIntent finds it) and gains invoice_id, the invoice that
--    granted it (NULL for a pack).
--
-- Row-state matrix: no backfill. Each replaced check copies every old arm
-- unchanged and only adds, so re-adding it validated cannot fail on an
-- existing row; existing purchases are all 'pack' with no invoice_id.
-- Invoices paid before this release grant nothing retroactively (plan §5:
-- nothing is taken back from, or granted for, periods already paid).
--
-- Idempotent: every statement is IF NOT EXISTS / DROP IF EXISTS.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

DO $$ BEGIN
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_lot_shape_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_lot_shape_check"
    CHECK (((("kind")::text = ANY (ARRAY['free_grant'::text, 'admin_grant'::text, 'pack_grant'::text, 'membership_grant'::text])) AND ("lot_id" IS NULL) AND ("credits" > 0))
        OR ((("kind")::text = ANY (ARRAY['admin_debit'::text, 'picture_spend'::text, 'reversal'::text, 'deficit_repay'::text, 'deficit_settle_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" < 0))
        OR ((("kind")::text = ANY (ARRAY['picture_return'::text, 'reversal_release'::text, 'deficit_settle'::text, 'deficit_repay_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" > 0)));
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_admin_provenance_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_admin_provenance_check"
    CHECK ((("kind")::text = ANY (ARRAY['free_grant'::text, 'picture_spend'::text, 'picture_return'::text,
                                         'pack_grant'::text, 'reversal'::text, 'reversal_release'::text,
                                         'deficit_repay'::text, 'deficit_settle'::text,
                                         'deficit_repay_return'::text, 'deficit_settle_return'::text,
                                         'membership_grant'::text]))
        OR (("actor_label" IS NOT NULL) AND ("note" IS NOT NULL) AND (length(btrim("note")) > 0)));
  ALTER TABLE "credit_purchases" DROP CONSTRAINT IF EXISTS "credit_purchases_kind_check";
  ALTER TABLE "credit_purchases" ADD CONSTRAINT "credit_purchases_kind_check" CHECK (("kind")::text = ANY (ARRAY['pack'::text, 'membership'::text]));
END $$;

ALTER TABLE "credit_purchases" ADD COLUMN IF NOT EXISTS "invoice_id" varchar(255);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_credit_purchases_invoice" ON "credit_purchases" ("invoice_id") WHERE "invoice_id" IS NOT NULL;
