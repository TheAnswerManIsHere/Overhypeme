-- The Configuration page is removed (David, 2026-12-07, Issue #1707; it
-- reverses part of the approved Phase 13 plan's increment 6, recorded in
-- decisions.md). Its two daily photo-upload caps and the AI spend allowed per
-- credit move into code (CODE_SETTINGS in artifacts/api-server/src/lib/
-- codeSettings.ts; MOVED_SETTINGS_0224 in settingsRegistry.ts, held equal to
-- the list below by settingsRegistry.test.ts) at the values production held
-- on 2026-12-07 (read-only through the Replit connector: 20, 200 and 0.30,
-- equal to dev's). The payment check's brake and Stripe live mode stay rows:
-- both are set on Billing. Data only; no structure changes.
--
-- In one transaction, holding an EXCLUSIVE lock on admin_config from before
-- its first read to its commit (during a publish the previous release still
-- serves, and its settings writes are not under the runner's advisory lock):
--   1. A row whose stored value differs from code REFUSES, naming each, so no
--      value changes on the move. An absent row is nothing to move.
--   2. Each present row is archived in retired_settings_capture (created by
--      0222) as `matched`, and deleted only once an archive row holding its
--      value exists, checked in this transaction.
--   Re-running finds nothing left to move and changes nothing. Every other
--   admin_config key is left alone: 0222 classified them, and later rows are
--   not this migration's.
--
-- The previous release on this database: each deleted row falls back to its
-- reader's code default, equal to the value archived (getConfigInt for the
-- caps; the budget gate reads an absent row as its code default, not as a
-- failed read), so an old instance during a rollout behaves the same. An old
-- instance's Configuration page could re-create a row by saving one; nothing
-- reads it after this release.
--
-- Recovery: artifacts/api-server/scripts/restore-retired-settings.ts
-- re-creates every archived admin_config row, these three included.

DO $$
DECLARE
  differences text;
  n_moved int := 0;
  n_unarchived int;
BEGIN
  LOCK TABLE admin_config IN EXCLUSIVE MODE;
  DROP TABLE IF EXISTS pg_temp._moved_0224;
  CREATE TEMP TABLE _moved_0224 (key text PRIMARY KEY, code_value text NOT NULL) ON COMMIT DROP;
  INSERT INTO _moved_0224 (key, code_value) VALUES
    ('upload_rate_limit_registered_per_day', '20'),
    ('upload_rate_limit_legendary_per_day', '200'),
    ('budget_per_credit_ceiling_usd', '0.30');

  SELECT string_agg(format('%s (stored %L, code %L)', c.key, c.value, m.code_value), '; ' ORDER BY c.key) INTO differences
    FROM admin_config c JOIN _moved_0224 m ON m.key = c.key
   WHERE c.value <> m.code_value;
  IF differences IS NOT NULL THEN
    RAISE EXCEPTION '0224: settings differ from the values code now holds; set code to the stored value, or name the change, first: %', differences;
  END IF;

  INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
  SELECT 'admin_config', c.key, 'matched', c.value, m.code_value, to_jsonb(c)
    FROM admin_config c JOIN _moved_0224 m ON m.key = c.key
  ON CONFLICT (source, item_key) DO NOTHING;

  -- Archived means archived with this value: an older archive row for the
  -- same key, holding something else, would not let the row be restored as
  -- it is now.
  SELECT count(*) INTO n_unarchived FROM admin_config c
   WHERE c.key IN (SELECT key FROM _moved_0224)
     AND NOT EXISTS (SELECT 1 FROM retired_settings_capture r
                      WHERE r.source = 'admin_config' AND r.item_key = c.key AND r.stored_value = c.value);
  IF n_unarchived > 0 THEN
    RAISE EXCEPTION '0224: % settings rows were not archived; nothing deleted', n_unarchived;
  END IF;

  DELETE FROM admin_config WHERE key IN (SELECT key FROM _moved_0224);
  GET DIAGNOSTICS n_moved = ROW_COUNT;

  RAISE NOTICE '0224: settings moved into code %; refused 0', n_moved;
END $$;
