-- An administrative ending on a membership source (Issue #1820; plan
-- docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md, approved by David
-- 2026-12-11). EXPAND only: four nullable columns, two CHECKs, and the
-- immutability trigger function replaced to add one set-once rule.
--
-- An admin ends a Stripe-backed source whose Stripe object this account
-- confirmed it does not have. The ending is provenance on the source row
-- (who, when, why), not a lifecycle Stripe never reported, and it is
-- permanent (David, 2026-12-11, Q4: 1): qualifySource treats an ended source
-- as granting nothing, and no refresh can clear it because the trigger
-- refuses any change to the three ending fields once admin_ended_at is set.
-- admin_ended_by_admin_id is exempt from set-once: ON DELETE SET NULL must
-- still null it when the admin is purged; the label carries attribution.
--
-- Row states:
--   - every existing row: all four columns null = not ended; behaviour unchanged.
--   - ended: at, label and reason set (id set until the admin is purged).
--   - partial: impossible (membership_entitlements_admin_ended_provenance).
--   - admin_grant ending: impossible (membership_entitlements_admin_ended_scope).
--   - a re-run: ADD COLUMN IF NOT EXISTS, guarded constraints, CREATE OR
--     REPLACE FUNCTION; a no-op.
-- The previous release writes none of these columns, so both CHECKs hold for
-- every row it writes and every row production holds today.
--
-- Rollback (by hand; the runner has no down step): only while no row is
-- ended — dropping the columns would revive access an admin ended. Redeploy
-- the previous release, restore 0095's trigger function, drop the two
-- constraints and the four columns.

ALTER TABLE "membership_entitlements"
  ADD COLUMN IF NOT EXISTS "admin_ended_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "admin_ended_by_admin_id" varchar,
  ADD COLUMN IF NOT EXISTS "admin_ended_by_admin_label" text,
  ADD COLUMN IF NOT EXISTS "admin_ended_reason" text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'membership_entitlements_admin_ended_by_admin_id_users_id_fk') THEN
    ALTER TABLE "membership_entitlements"
      ADD CONSTRAINT "membership_entitlements_admin_ended_by_admin_id_users_id_fk"
      FOREIGN KEY ("admin_ended_by_admin_id") REFERENCES "users"("id") ON DELETE SET NULL;
  END IF;

  -- All or none: an ending always says when, by whom (label) and why.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'membership_entitlements_admin_ended_provenance') THEN
    ALTER TABLE "membership_entitlements"
      ADD CONSTRAINT "membership_entitlements_admin_ended_provenance"
      CHECK (
        (admin_ended_at IS NULL AND admin_ended_by_admin_id IS NULL
          AND admin_ended_by_admin_label IS NULL AND admin_ended_reason IS NULL)
        OR (admin_ended_at IS NOT NULL AND admin_ended_by_admin_label IS NOT NULL
          AND admin_ended_reason IS NOT NULL)
      );
  END IF;

  -- Only Stripe-backed sources can be ended this way; a grant has its revoke.
  -- Written as "<> 'admin_grant'" (source_type_valid allows only the three
  -- types) because an IN list does not survive a schema dump and restore
  -- unchanged, and production's adoption proves the restored structure equal.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'membership_entitlements_admin_ended_scope') THEN
    ALTER TABLE "membership_entitlements"
      ADD CONSTRAINT "membership_entitlements_admin_ended_scope"
      CHECK (admin_ended_at IS NULL OR source_type <> 'admin_grant');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION "membership_entitlements_guard_immutable"()
RETURNS trigger AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.source_type IS DISTINCT FROM OLD.source_type
     OR NEW.provider_ref IS DISTINCT FROM OLD.provider_ref
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION
      'membership_entitlements identity is frozen (id=%): user_id, source_type, provider_ref and created_at cannot be reassigned',
      OLD.id
      USING ERRCODE = '23514';
  END IF;

  IF OLD.dispute_loss_revoked_at IS NOT NULL
     AND NEW.dispute_loss_revoked_at IS DISTINCT FROM OLD.dispute_loss_revoked_at THEN
    RAISE EXCEPTION
      'membership_entitlements.dispute_loss_revoked_at is set-once (id=%): a lost chargeback revocation cannot be cleared or moved',
      OLD.id
      USING ERRCODE = '23514';
  END IF;

  IF OLD.admin_ended_at IS NOT NULL
     AND (NEW.admin_ended_at IS DISTINCT FROM OLD.admin_ended_at
       OR NEW.admin_ended_by_admin_label IS DISTINCT FROM OLD.admin_ended_by_admin_label
       OR NEW.admin_ended_reason IS DISTINCT FROM OLD.admin_ended_reason) THEN
    RAISE EXCEPTION
      'membership_entitlements admin ending is set-once (id=%): an ended record cannot be revived or re-attributed',
      OLD.id
      USING ERRCODE = '23514';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
