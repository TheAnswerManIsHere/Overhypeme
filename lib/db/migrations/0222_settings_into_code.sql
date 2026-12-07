-- Settings into code (launch Phase 13, increment 6; plan
-- docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Settings into code and the
-- hardening*; Issue #1507). EXPAND for structure (one new table); its data
-- steps delete rows the previous release reads with a code fallback of the
-- same value, accepted under the pre-Seed latitude
-- (docs/engineering/migrations-and-backfills.md, *The migration policy*).
-- No table is dropped: Replit's publish applies dev's schema before this
-- runner, so a drop here could remove production's rows before the capture.
--
-- What it does, in one transaction, holding EXCLUSIVE locks on the three
-- source tables from before its first read to its commit:
--   1. Creates `retired_settings_capture` (IF NOT EXISTS: Replit's publish may
--      have created it already, empty).
--   2. admin_config: every row is classified against the code registry
--      (artifacts/api-server/src/lib/settingsRegistry.ts, held equal to the
--      lists below by settingsRegistry.test.ts):
--        lever or running state         -> kept, untouched
--        moved, stored value = code     -> archived (matched), deleted
--        moved, stored value <> code    -> REFUSES, naming every difference
--          except one known development-only row, archived as dev_value
--          and deleted: nsfw_classifier_fail_open = 'true' last updated
--          2026-05-16 23:49:32.739497+00, hand-set on the Repl's dev database
--          (0113's note; read 2026-12-07). Production holds 'false' (updated
--          2026-10-30), and any other differing row, production's included,
--          refuses
--        retired (no reader)            -> archived (retired), deleted
--        unknown key                    -> REFUSES, naming it
--        absent                         -> nothing
--   3. tier_feature_permissions: every cell featureAccess resolved (a
--      missing row denied) is compared with ENTITLEMENT_GRID
--      (lib/featureAccess.ts): a stored cell that differs, or a missing cell
--      code grants, REFUSES, naming each; a missing cell code also denies
--      changes nothing and is counted. A row for a feature no code reads
--      (beta_overlay; engine_experiments on dev) grants nothing either way and
--      is archived with the rest. Production and dev hold every cell (read
--      2026-12-07). A re-run finds the grid already archived and skips this.
--   4. tier_feature_permission_audit: every row is copied to the archive
--      (history) and LEFT in place; entitlement_grid_revision is left too.
--      Both tables are dropped in a later release, once the capture is
--      verified on production (next).
--   A row is deleted only after its archive row exists, checked in this
--   transaction. Re-running finds nothing left to move and changes nothing.
--   The NOTICE line reports the counts.
--
-- The previous release on this database: every deleted setting falls back
-- to a code default equal to the value archived (checked key by key), but
-- its grid reader finds no rows and denies every feature, so during a
-- publish's rollout an old instance withholds paying members' features
-- (once its 60-second grid cache expires) for as long as it keeps serving,
-- and a rollback to it needs the restore below first. Accepted under the pre-Seed latitude.
-- Old instances that boot again re-seed some moved rows (seed.ts); nothing
-- reads them, and a later migration may sweep them.
--
-- Recovery: artifacts/api-server/scripts/restore-retired-settings.ts
-- re-creates the deleted rows from the archive (the previous release then
-- reads them as it did).

CREATE TABLE IF NOT EXISTS "retired_settings_capture" (
  "id" serial PRIMARY KEY NOT NULL,
  "source" varchar(40) NOT NULL,
  "item_key" varchar(200) NOT NULL,
  "state" varchar(20) NOT NULL,
  "stored_value" text,
  "code_value" text,
  "row" jsonb NOT NULL,
  "captured_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "retired_settings_capture_source_item_key"
  ON "retired_settings_capture" USING btree ("source", "item_key");

DO $$
DECLARE
  differences text;
  unknown_keys text;
  grid_differences text;
  n_matched int := 0;
  n_dev int := 0;
  n_retired int := 0;
  n_kept int := 0;
  n_cells int := 0;
  n_history int := 0;
  n_absent int := 0;
  n_unarchived int;
BEGIN
  -- No other writer may change a source row between its comparison, its
  -- archive and its deletion: during a publish the previous release still
  -- serves, and its settings and grid writes are not under the runner's
  -- advisory lock. EXCLUSIVE blocks writes and lets reads through, for this
  -- transaction (Codex, PR #1694 round 1).
  LOCK TABLE admin_config, tier_feature_permissions, tier_feature_permission_audit IN EXCLUSIVE MODE;
  DROP TABLE IF EXISTS pg_temp._moved, pg_temp._retired, pg_temp._kept, pg_temp._grid;
  CREATE TEMP TABLE _moved (key text PRIMARY KEY, code_value text NOT NULL) ON COMMIT DROP;
  INSERT INTO _moved (key, code_value) VALUES
    ('arachnid_shield_enabled', 'true'),
    ('arachnid_fail_open', 'false'),
    ('nsfw_classifier_fail_open', 'false'),
    ('nsfw_classifier_threshold', '0.85'),
    ('nsfw_classifier_timeout_ms', '15000'),
    ('ncmec_report_classifier_hits', 'false'),
    ('ncmec_safety_alert_email', ''),
    ('async_job_ncmec_submit_max_attempts', '8'),
    ('async_job_ncmec_submit_retry_delay_4_ms', '86400000'),
    ('instance_heartbeat_ttl_minutes', '15'),
    ('grace_sweep_interval_seconds', '3600'),
    ('grace_sweep_alert_after_seconds', '21600'),
    ('lease_ttl_seconds', '90'),
    ('lease_waiter_timeout_seconds', '5'),
    ('rate_limit_counters.purge_batch_size', '5000'),
    ('rate_limit_counters.purge_max_batches', '20'),
    ('image_provenance.retention_days', '0'),
    ('content.restore_window_days', '30'),
    ('email_outbox_retention_days', '30'),
    ('pricing_refresh_interval_ms', '3600000'),
    ('fal_active_endpoints', '["fal-ai/flux-pro/v1.1"]'),
    ('share_copy_twitter_template', '{fact_text}'),
    ('share_copy_twitter_hashtags', 'overhype,legendsaremadeup'),
    ('share_copy_web_share_title_template', '{name} on overhype.me'),
    ('share_copy_web_share_text_template', '{fact_text}'),
    ('share_copy_email_subject_template', 'A meme of {name} on overhype.me'),
    ('share_copy_email_body_template', E'{name} thought you''d appreciate this:\n\n"{fact_text}"\n\nSee it: {permalink}\n\n— Sent from overhype.me, where legends are made up.'),
    ('email_from_address', 'legends@overhype.me'),
    ('email_reply_to', 'support@overhype.me'),
    ('name_denylist_patterns', '[]'),
    ('name_validation_max_chars_per_word', '20'),
    ('max_memes_per_fact', '40'),
    ('user_max_images', '1000'),
    ('bg_display_limit_upload', '20'),
    ('heat_weight_reaction', '1'),
    ('heat_weight_share', '3'),
    ('heat_weight_made', '5'),
    ('heat_half_life_days', '90');

  CREATE TEMP TABLE _retired (key text PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO _retired (key)
  SELECT unnest(ARRAY['ai_max_images_per_gender', 'name_validation_max_words', 'quarantine_evidence_retention_days', 'email_max_attempts', 'email_retry_delay_1_ms', 'email_retry_delay_2_ms', 'email_retry_delay_3_ms', 'email_retry_delay_4_ms']);

  CREATE TEMP TABLE _kept (key text PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO _kept (key)
  SELECT unnest(ARRAY['upload_rate_limit_registered_per_day', 'upload_rate_limit_legendary_per_day', 'budget_per_credit_ceiling_usd', 'stripe_check_removal_brake', 'stripe_live_mode', 'ai_pause', 'ai_unpaid_daily_level_usd', 'read_only_mode', 'render_approval_audit_complete_since', 'someone_else_enabled', 'ncmec_submission_enabled', 'ncmec_ispws_environment', 'ncmec_backlog_audit_cutoff', 'ncmec_backlog_audit_completed_at']);

  -- Unknown keys refuse: the build must classify every row it finds.
  SELECT string_agg(c.key, ', ' ORDER BY c.key) INTO unknown_keys
    FROM admin_config c
   WHERE c.key NOT IN (SELECT key FROM _moved)
     AND c.key NOT IN (SELECT key FROM _retired)
     AND c.key NOT IN (SELECT key FROM _kept);
  IF unknown_keys IS NOT NULL THEN
    RAISE EXCEPTION '0222: admin_config holds keys the code registry does not classify: %', unknown_keys;
  END IF;

  -- A moved key whose stored value differs from code refuses, naming each.
  SELECT string_agg(format('%s (stored %L, code %L)', c.key, c.value, m.code_value), '; ' ORDER BY c.key) INTO differences
    FROM admin_config c JOIN _moved m ON m.key = c.key
   WHERE c.value <> m.code_value
     AND NOT (c.key = 'nsfw_classifier_fail_open' AND c.value = 'true' AND c.updated_at = '2026-05-16 23:49:32.739497+00');
  IF differences IS NOT NULL THEN
    RAISE EXCEPTION '0222: settings differ from the values code now holds; set code to the stored value, or name the change, first: %', differences;
  END IF;

  -- The grid: every cell as featureAccess resolved it, against code.
  CREATE TEMP TABLE _grid (tier text, feature_key text, enabled boolean, PRIMARY KEY (tier, feature_key)) ON COMMIT DROP;
  INSERT INTO _grid (tier, feature_key, enabled) VALUES
    ('unregistered', 'comment_captcha_bypass', false),
    ('unregistered', 'meme_private_visibility', false),
    ('unregistered', 'meme_rate_limit_high', false),
    ('unregistered', 'fact_submit_captcha_bypass', false),
    ('unregistered', 'fact_submit_rate_limit_bypass', false),
    ('unregistered', 'ads_free', false),
    ('unregistered', 'remove_watermark', false),
    ('registered', 'comment_captcha_bypass', false),
    ('registered', 'meme_private_visibility', false),
    ('registered', 'meme_rate_limit_high', false),
    ('registered', 'fact_submit_captcha_bypass', false),
    ('registered', 'fact_submit_rate_limit_bypass', false),
    ('registered', 'ads_free', false),
    ('registered', 'remove_watermark', false),
    ('legendary', 'comment_captcha_bypass', true),
    ('legendary', 'meme_private_visibility', true),
    ('legendary', 'meme_rate_limit_high', true),
    ('legendary', 'fact_submit_captcha_bypass', true),
    ('legendary', 'fact_submit_rate_limit_bypass', true),
    ('legendary', 'ads_free', true),
    ('legendary', 'remove_watermark', true),
    ('admin', 'comment_captcha_bypass', true),
    ('admin', 'meme_private_visibility', true),
    ('admin', 'meme_rate_limit_high', true),
    ('admin', 'fact_submit_captcha_bypass', true),
    ('admin', 'fact_submit_rate_limit_bypass', true),
    ('admin', 'ads_free', true),
    ('admin', 'remove_watermark', true);

  -- Compared until the grid has been moved: a re-run finds the table empty
  -- and the archive holding it, and has nothing to compare.
  IF NOT EXISTS (SELECT 1 FROM retired_settings_capture WHERE source = 'tier_feature_permissions') THEN
    SELECT string_agg(d, '; ' ORDER BY d) INTO grid_differences FROM (
      SELECT format('%s/%s (stored %s, code %s)', g.tier, g.feature_key, p.enabled::text, g.enabled::text) AS d
        FROM _grid g
        JOIN tier_feature_permissions p ON p.tier = g.tier AND p.feature_key = g.feature_key
       WHERE p.enabled <> g.enabled
      UNION ALL
      -- A missing row denied; code granting that cell would change a grant.
      SELECT format('%s/%s (no row, so denied; code grants it)', g.tier, g.feature_key)
        FROM _grid g
       WHERE g.enabled
         AND NOT EXISTS (SELECT 1 FROM tier_feature_permissions p WHERE p.tier = g.tier AND p.feature_key = g.feature_key)
    ) x;
    IF grid_differences IS NOT NULL THEN
      RAISE EXCEPTION '0222: entitlement cells differ from ENTITLEMENT_GRID: %', grid_differences;
    END IF;
    -- Missing cells code also denies: no change; counted.
    SELECT count(*) INTO n_absent FROM _grid g
     WHERE NOT EXISTS (SELECT 1 FROM tier_feature_permissions p WHERE p.tier = g.tier AND p.feature_key = g.feature_key);
  END IF;

  -- Archive, then delete only what was archived.
  INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
  SELECT 'admin_config', c.key,
         CASE WHEN c.value = m.code_value THEN 'matched' ELSE 'dev_value' END,
         c.value, m.code_value, to_jsonb(c)
    FROM admin_config c JOIN _moved m ON m.key = c.key
  ON CONFLICT (source, item_key) DO NOTHING;

  INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
  SELECT 'admin_config', c.key, 'retired', c.value, NULL, to_jsonb(c)
    FROM admin_config c JOIN _retired r ON r.key = c.key
  ON CONFLICT (source, item_key) DO NOTHING;

  INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
  SELECT 'tier_feature_permissions', p.tier || '/' || p.feature_key, 'matched',
         p.enabled::text, coalesce(g.enabled, false)::text, to_jsonb(p)
    FROM tier_feature_permissions p
    LEFT JOIN _grid g ON g.tier = p.tier AND g.feature_key = p.feature_key
  ON CONFLICT (source, item_key) DO NOTHING;

  INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
  SELECT 'tier_feature_permission_audit', a.id::text, 'history', NULL, NULL, to_jsonb(a)
    FROM tier_feature_permission_audit a
  ON CONFLICT (source, item_key) DO NOTHING;

  SELECT count(*) INTO n_unarchived FROM admin_config c
   WHERE (c.key IN (SELECT key FROM _moved) OR c.key IN (SELECT key FROM _retired))
     AND NOT EXISTS (SELECT 1 FROM retired_settings_capture r WHERE r.source = 'admin_config' AND r.item_key = c.key);
  IF n_unarchived > 0 THEN
    RAISE EXCEPTION '0222: % settings rows were not archived; nothing deleted', n_unarchived;
  END IF;
  SELECT count(*) INTO n_unarchived FROM tier_feature_permissions p
   WHERE NOT EXISTS (SELECT 1 FROM retired_settings_capture r
                      WHERE r.source = 'tier_feature_permissions' AND r.item_key = p.tier || '/' || p.feature_key);
  IF n_unarchived > 0 THEN
    RAISE EXCEPTION '0222: % entitlement rows were not archived; nothing deleted', n_unarchived;
  END IF;

  SELECT count(*) FILTER (WHERE c.value = m.code_value), count(*) FILTER (WHERE c.value <> m.code_value)
    INTO n_matched, n_dev
    FROM admin_config c JOIN _moved m ON m.key = c.key;
  SELECT count(*) INTO n_retired FROM admin_config c JOIN _retired r ON r.key = c.key;
  SELECT count(*) INTO n_kept FROM admin_config c JOIN _kept k ON k.key = c.key;
  SELECT count(*) INTO n_cells FROM tier_feature_permissions;
  SELECT count(*) INTO n_history FROM tier_feature_permission_audit;

  DELETE FROM admin_config WHERE key IN (SELECT key FROM _moved) OR key IN (SELECT key FROM _retired);
  DELETE FROM tier_feature_permissions;

  RAISE NOTICE '0222: settings moved into code % (matched %, development value %), retired %, kept %; entitlement cells retired % (absent %); audit rows archived and kept %; refused 0',
    n_matched + n_dev, n_matched, n_dev, n_retired, n_kept, n_cells, n_absent, n_history;
END $$;
