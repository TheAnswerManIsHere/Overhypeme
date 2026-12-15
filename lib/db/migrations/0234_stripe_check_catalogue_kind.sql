-- The daily check against Stripe gains one finding kind: the active account's catalogue, or the app's mirror of
-- it, disagrees with the launch definition (launch Phase 17, Plan 2, increment 2a, section B3; approved by David
-- 2026-12-13; Issue #1566). EXPAND only: one value added to `stripe_check_items_kind_chk` (migration 0205).
--
-- Row-state matrix: no row changes. Every existing row satisfies the widened check unchanged (each old value is
-- copied and one added). Old rows -> untouched. New rows of the new kind are written only by this release.
--
-- Idempotent: DROP and ADD inside one block; a second run drops and re-adds the same constraint.
--
-- Recovery: the previous release never writes the new kind and reads stored kinds through its own closed list.
-- Rolling back restores migration 0205's constraint, which succeeds while no row carries the new kind: delete
-- the `catalogue_differs` rows first (they are the check's own worklist, re-found by the next run, and nothing
-- else references them).

DO $$ BEGIN
  ALTER TABLE "stripe_check_items" DROP CONSTRAINT IF EXISTS "stripe_check_items_kind_chk";
  ALTER TABLE "stripe_check_items" ADD CONSTRAINT "stripe_check_items_kind_chk"
    CHECK (("kind")::text = ANY (ARRAY['access_kept'::text, 'access_missing'::text, 'record_differs'::text,
                                       'payment_unrecorded'::text, 'credits_missing'::text,
                                       'credits_not_taken_back'::text, 'credits_owed_back'::text,
                                       'dispute_unrecorded'::text, 'dispute_differs'::text,
                                       'two_billable_subscriptions'::text, 'no_owner'::text,
                                       'unverifiable'::text, 'unreadable'::text, 'catalogue_differs'::text]));
END $$;
