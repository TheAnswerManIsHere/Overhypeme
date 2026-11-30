-- The credit pack (launch Phase 7, increment 4; plan
-- docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §1 and §4, approved by David
-- 2026-11-25, Issue #1289). EXPAND only: six credit kinds and one new table.
-- Nothing the previous release reads or writes changes meaning; it never
-- writes the new kinds or the new table.
--
-- 1. credit_ledger gains six kinds:
--      pack_grant             a LOT: the credits a paid pack bought (lot NULL,
--                             credits > 0); ref = the PaymentIntent id, so a
--                             confirm and a webhook racing grant once.
--      reversal               credits a refund or dispute takes back from the
--                             purchase's own lot (credits < 0); it may take
--                             that lot below zero, which is a deficit (Q4: 1).
--      reversal_release       the same lot given back when a dispute is won
--                             (credits > 0).
--      deficit_repay          a later lot's credits paying a deficit (< 0, on
--                             the paying lot) ...
--      deficit_settle         ... and the same credits restoring the lot in
--                             deficit (> 0, on that lot). Always written as a
--                             pair, so the balance does not move.
--      deficit_repay_return   a repayment given back to the lot that paid it
--      deficit_settle_return  (> 0 and < 0), when the deficit it paid is
--                             released by a won dispute. Also a pair.
--    reversal and reversal_release carry ref '<PaymentIntent>#<n>', the
--    purchase's n-th reconciliation; the four deficit kinds carry
--    'deficit:<lot in deficit>#<n>'. Every write takes the account lock, so n
--    is never taken twice. All six are system writes, so the admin provenance
--    check exempts them.
--
-- 2. credit_purchases: one row per paid purchase of credits, with its terms
--    frozen at checkout (credits, amount, currency) and the lot it granted.
--    provider_ref (the PaymentIntent) is unique. refunded_cents,
--    disputed_cents and dispute_open are the last reconciliation's reading of
--    Stripe; dispute_open holds an account's deletion (accountDeletion.ts).
--    Mutable by design: the ledger is the append-only record, this is the
--    purchase and its latest reconciliation. It follows the account's own
--    deletion (ON DELETE CASCADE), as the ledger does.
--
-- Row-state matrix: no backfill. Old ledger rows keep their kinds, and the
-- replaced checks admit every old kind exactly as before (each old arm is
-- copied unchanged), so re-adding them validated cannot fail on an existing
-- row. credit_purchases starts empty; only this release writes it.
--
-- Idempotent: every statement is IF NOT EXISTS / DROP IF EXISTS, so a re-run,
-- or a publish that already applied it, changes nothing.
--
-- Recovery: restore the previous application code and leave all of this in
-- place; that code neither reads nor writes any of it.

DO $$ BEGIN
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_lot_shape_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_lot_shape_check"
    CHECK (((("kind")::text = ANY (ARRAY['free_grant'::text, 'admin_grant'::text, 'pack_grant'::text])) AND ("lot_id" IS NULL) AND ("credits" > 0))
        OR ((("kind")::text = ANY (ARRAY['admin_debit'::text, 'picture_spend'::text, 'reversal'::text, 'deficit_repay'::text, 'deficit_settle_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" < 0))
        OR ((("kind")::text = ANY (ARRAY['picture_return'::text, 'reversal_release'::text, 'deficit_settle'::text, 'deficit_repay_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" > 0)));
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_admin_provenance_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_admin_provenance_check"
    CHECK ((("kind")::text = ANY (ARRAY['free_grant'::text, 'picture_spend'::text, 'picture_return'::text,
                                         'pack_grant'::text, 'reversal'::text, 'reversal_release'::text,
                                         'deficit_repay'::text, 'deficit_settle'::text,
                                         'deficit_repay_return'::text, 'deficit_settle_return'::text]))
        OR (("actor_label" IS NOT NULL) AND ("note" IS NOT NULL) AND (length(btrim("note")) > 0)));
END $$;

CREATE TABLE IF NOT EXISTS "credit_purchases" (
  "id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "provider_ref" varchar(255) NOT NULL,
  "checkout_session_id" varchar(255),
  "price_id" varchar(255),
  "credits" integer NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" varchar(3) NOT NULL,
  "livemode" boolean NOT NULL,
  "lot_id" bigint NOT NULL REFERENCES "credit_ledger"("id") ON DELETE CASCADE,
  "refunded_cents" integer NOT NULL DEFAULT 0,
  "disputed_cents" integer NOT NULL DEFAULT 0,
  "dispute_open" boolean NOT NULL DEFAULT false,
  "reconciled_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "credit_purchases_kind_check" CHECK ("kind" IN ('pack')),
  CONSTRAINT "credit_purchases_terms_check" CHECK ("credits" > 0 AND "amount_cents" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_credit_purchases_provider_ref" ON "credit_purchases" ("provider_ref");
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_credit_purchases_lot" ON "credit_purchases" ("lot_id");
CREATE INDEX IF NOT EXISTS "IDX_credit_purchases_user" ON "credit_purchases" ("user_id");
CREATE INDEX IF NOT EXISTS "IDX_credit_purchases_dispute_open" ON "credit_purchases" ("user_id") WHERE "dispute_open";
