-- The redo: once each membership month a Legendary member returns one Overhype for 1 Hy (launch Phase 17,
-- plan 2, increment 3, sections C2-C4; PLAN_PHASE17_HYPIUM_PRICES.md, approved by David 2026-12-13; Q64: 2,
-- Q66: 2, Q69: 2; Issue #1566). EXPAND only: one credit kind, four nullable ledger columns, one nullable users
-- column and its initialisation. Nothing the previous release writes changes meaning; it never writes the new
-- kind or the new columns.
--
-- 1. credit_ledger gains `redo_grant`: a lot (lot NULL, credits > 0) of 1 Hy, ref
--    'redo:<user id>:<legendary_since, ISO 8601>:<membership month index>', so a rejoin (a new start) has its
--    own months. (kind, ref, lot) is already unique (migration 0172),
--    so a second redo in one membership month, a double click or a concurrent request writes nothing more. A
--    system write, so the admin provenance check exempts it. Four columns, written for this kind only and
--    required on it (credit_ledger_redo_shape_check):
--      redo_image_id     the returned Overhype (user_ai_images.id); no foreign key, so it outlives the
--                        picture's purge as an audit reference and a retry is still recognised
--      redo_request_id   the member's request id, so a retry after a lost response is answered with the
--                        original success; unique per account (UQ_credit_ledger_redo_request)
--      lot_paid          the lot's funding, fixed at the grant: true when a bought membership source qualified
--                        the member then, false when only a complimentary or unverifiable one did (C4)
--      lot_livemode      the lot's Stripe mode, fixed at the grant: the mode of the bought source that
--                        qualified it, NULL (neutral in both modes) when none did (C4)
--
-- 2. users gains `legendary_since`: the start of the member's uninterrupted Legendary membership, which the
--    redo's anniversary follows (C2). Written only by the single tier writer (membershipSources.ts,
--    recomputeMembership): set when the member becomes Legendary, cleared when they stop. Adding, changing or
--    losing one source while another keeps them Legendary leaves it alone.
--
-- Row-state matrix.
--   credit_ledger: no backfill; no redo row exists. Every existing row satisfies the widened checks unchanged
--     (each old arm is copied and one kind added) and the new check (all four columns NULL on every other kind).
--   users, stored tier not 'legendary': NULL (not Legendary); never written here.
--   users, stored tier 'legendary', not yet initialised (legendary_since NULL): initialised from the history
--     the tier writers record in membership_history. That history is kept per source, not per tier: an event
--     that ends one source (a subscription cancelled, a grace expiry, an admin revoke, a refund, a dispute
--     opened or lost, a mode switch) is recorded even when another source keeps the member Legendary. So every
--     such event is read as a possible break, and the start is the earliest gain (an activation, a lifetime
--     purchase, an admin grant, a dispute won, a mode switch) at or after the latest of them. "initialised"
--     counts these. Where a source ended while another continued, this gives a later start than the true one,
--     or none at all (the next case): the error is always a later anniversary, never an extra redo.
--   users, stored tier 'legendary' with no gain after their latest possible break, or no record at all: set
--     to now(), treated as starting at initialisation; "skipped" counts these.
--   users already initialised: untouched, so a re-run changes nothing ("already" counts them). There is no
--     failed row: one UPDATE per case, inside the migration's own transaction, all or nothing.
--   A stored 'legendary' whose horizon has passed (lapsed, not yet swept) is initialised like the rest; the
--     next recompute sees the lapse and starts a new anniversary if they rejoin.
--   Rows the previous release writes during the deploy window: a new Legendary member gets NULL, which the
--     new release records as "start now" at its next recompute, or at their first redo, so a picture made
--     before that is refused as made before this membership month. A member whose membership the previous
--     release ends and restarts inside the window keeps the start this initialisation gave them: the
--     previous release never writes legendary_since. Accepted: the window is minutes, and the cost is at most
--     one month's anniversary date.
--
-- Each CHECK is written in the form PostgreSQL prints for the schema's declaration (0114's practice).
--
-- Idempotent: constraints dropped and re-added in one block, ADD COLUMN / CREATE INDEX IF NOT EXISTS, the
-- initialisation only where legendary_since IS NULL.
--
-- Recovery: an unmodified earlier release parses a member's statement against its closed kind list and so
-- rejects a statement holding the new kind. The way back is forward repair, or a selective revert that keeps
-- the new kind's reader and every redo already granted. Never delete a redo row: the ledger is append-only by
-- trigger.

ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "redo_image_id" bigint;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "redo_request_id" varchar(64);
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "lot_paid" boolean;
ALTER TABLE "credit_ledger" ADD COLUMN IF NOT EXISTS "lot_livemode" boolean;

DO $$ BEGIN
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_lot_shape_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_lot_shape_check"
    CHECK (((("kind")::text = ANY (ARRAY['free_grant'::text, 'admin_grant'::text, 'pack_grant'::text, 'membership_grant'::text, 'redo_grant'::text])) AND ("lot_id" IS NULL) AND ("credits" > 0))
        OR ((("kind")::text = ANY (ARRAY['admin_debit'::text, 'picture_spend'::text, 'reversal'::text, 'deficit_repay'::text, 'deficit_settle_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" < 0))
        OR ((("kind")::text = ANY (ARRAY['picture_return'::text, 'reversal_release'::text, 'deficit_settle'::text, 'deficit_repay_return'::text, 'picture_removed_return'::text])) AND ("lot_id" IS NOT NULL) AND ("credits" > 0)));
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_admin_provenance_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_admin_provenance_check"
    CHECK ((("kind")::text = ANY (ARRAY['free_grant'::text, 'picture_spend'::text, 'picture_return'::text,
                                         'pack_grant'::text, 'reversal'::text, 'reversal_release'::text,
                                         'deficit_repay'::text, 'deficit_settle'::text,
                                         'deficit_repay_return'::text, 'deficit_settle_return'::text,
                                         'membership_grant'::text, 'picture_removed_return'::text,
                                         'redo_grant'::text]))
        OR (("actor_label" IS NOT NULL) AND ("note" IS NOT NULL) AND (length(btrim("note")) > 0)));
  ALTER TABLE "credit_ledger" DROP CONSTRAINT IF EXISTS "credit_ledger_redo_shape_check";
  ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_redo_shape_check"
    CHECK (((((kind)::text = 'redo_grant'::text) AND (redo_image_id IS NOT NULL) AND (redo_request_id IS NOT NULL) AND (lot_paid IS NOT NULL)) OR (((kind)::text <> 'redo_grant'::text) AND (redo_image_id IS NULL) AND (redo_request_id IS NULL) AND (lot_paid IS NULL) AND (lot_livemode IS NULL))));
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_credit_ledger_redo_request" ON "credit_ledger" ("user_id", "redo_request_id") WHERE "redo_request_id" IS NOT NULL;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "legendary_since" timestamp with time zone;

DO $$
DECLARE
  already_n integer;
  initialised_n integer;
  skipped_n integer;
BEGIN
  SELECT count(*) INTO already_n FROM users WHERE membership_tier = 'legendary' AND legendary_since IS NOT NULL;

  WITH boundary AS (
    SELECT u.id AS user_id,
           (SELECT max(h.created_at) FROM membership_history h
             WHERE h.user_id = u.id
               AND h.event IN ('grace_expired', 'subscription_cancelled', 'admin_revoke', 'refund',
                               'dispute_opened', 'dispute_lost', 'stripe_mode_switch')) AS lost_at
      FROM users u
     WHERE u.membership_tier = 'legendary' AND u.legendary_since IS NULL
  ), start AS (
    SELECT b.user_id,
           (SELECT min(h.created_at) FROM membership_history h
             WHERE h.user_id = b.user_id
               AND h.event IN ('subscription_activated', 'lifetime_purchase', 'admin_grant', 'dispute_won',
                               'stripe_mode_switch')
               AND (b.lost_at IS NULL OR h.created_at >= b.lost_at)) AS since
      FROM boundary b
  )
  UPDATE users u SET legendary_since = s.since
    FROM start s
   WHERE u.id = s.user_id AND s.since IS NOT NULL AND u.legendary_since IS NULL;
  GET DIAGNOSTICS initialised_n = ROW_COUNT;

  UPDATE users SET legendary_since = now()
   WHERE membership_tier = 'legendary' AND legendary_since IS NULL;
  GET DIAGNOSTICS skipped_n = ROW_COUNT;

  RAISE NOTICE '[0236] legendary_since: % initialised from history, % skipped (no verifiable record; starting now), % already set, 0 failed',
    initialised_n, skipped_n, already_n;
END $$;
