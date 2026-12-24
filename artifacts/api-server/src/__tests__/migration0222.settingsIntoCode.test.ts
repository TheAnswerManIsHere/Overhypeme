/**
 * The archive of settings and entitlement cells that moved into code
 * (`retired_settings_capture`, launch Phase 13, increment 6): the recovery
 * script puts each row back as it was, and deleting an account takes the
 * person out of the archive and leaves the rows. Rolled back after each case.
 *
 * Also holds production's rows as migration 0222 found them, which
 * `settingsRegistry.test.ts` compares with the values in code.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { pool } from "@workspace/db";
import { clearDeletedAccountFromArchive } from "../lib/accountDeletion.js";
import { restoreRetiredSettings } from "../lib/retiredSettingsRestore.js";

/** Production's `admin_config` on 2026-12-07, every row. */
export const PRODUCTION_CONFIG: Readonly<Record<string, string>> = {
  ai_max_images_per_gender: "34",
  arachnid_fail_open: "false",
  arachnid_shield_enabled: "true",
  async_job_ncmec_submit_max_attempts: "8",
  async_job_ncmec_submit_retry_delay_4_ms: "86400000",
  bg_display_limit_upload: "20",
  budget_per_credit_ceiling_usd: "0.30",
  "content.restore_window_days": "30",
  email_from_address: "legends@overhype.me",
  email_max_attempts: "5",
  email_outbox_retention_days: "30",
  email_reply_to: "support@overhype.me",
  email_retry_delay_1_ms: "300000",
  email_retry_delay_2_ms: "1800000",
  email_retry_delay_3_ms: "7200000",
  email_retry_delay_4_ms: "28800000",
  fal_active_endpoints: '["fal-ai/flux-pro/v1.1"]',
  grace_sweep_alert_after_seconds: "21600",
  grace_sweep_interval_seconds: "3600",
  heat_half_life_days: "90",
  heat_weight_made: "5",
  heat_weight_reaction: "1",
  heat_weight_share: "3",
  "image_provenance.retention_days": "0",
  instance_heartbeat_ttl_minutes: "15",
  lease_ttl_seconds: "90",
  lease_waiter_timeout_seconds: "5",
  max_memes_per_fact: "40",
  name_denylist_patterns: "[]",
  name_validation_max_chars_per_word: "20",
  name_validation_max_words: "3",
  ncmec_backlog_audit_completed_at: "",
  ncmec_backlog_audit_cutoff: "",
  ncmec_ispws_environment: "production",
  ncmec_report_classifier_hits: "false",
  ncmec_safety_alert_email: "",
  ncmec_submission_enabled: "true",
  nsfw_classifier_fail_open: "false",
  nsfw_classifier_threshold: "0.85",
  nsfw_classifier_timeout_ms: "15000",
  pricing_refresh_interval_ms: "3600000",
  quarantine_evidence_retention_days: "90",
  "rate_limit_counters.purge_batch_size": "5000",
  "rate_limit_counters.purge_max_batches": "20",
  render_approval_audit_complete_since: "2026-11-26T00:00:00.000Z",
  share_copy_email_body_template:
    "{name} thought you'd appreciate this:\n\n\"{fact_text}\"\n\nSee it: {permalink}\n\n— Sent from overhype.me, where legends are made up.",
  share_copy_email_subject_template: "A meme of {name} on overhype.me",
  share_copy_twitter_hashtags: "overhype,legendsaremadeup",
  share_copy_twitter_template: "{fact_text}",
  share_copy_web_share_text_template: "{fact_text}",
  share_copy_web_share_title_template: "{name} on overhype.me",
  someone_else_enabled: "on",
  stripe_check_removal_brake: "5",
  stripe_live_mode: "false",
  upload_rate_limit_legendary_per_day: "200",
  upload_rate_limit_registered_per_day: "20",
  user_max_images: "1000",
};

async function archived(check: (c: PoolClient) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("DELETE FROM retired_settings_capture");
    await c.query("DELETE FROM admin_config WHERE key LIKE 't_retired%'");
    await c.query("DELETE FROM tier_feature_permissions");
    await c.query("INSERT INTO users (id, email) VALUES ('t-ret-admin', 't-ret-admin@test.local'), ('t-ret-other', 't-ret-other@test.local')");
    await c.query("INSERT INTO feature_flags (key, display_name) VALUES ('ads_free', 'Ads free') ON CONFLICT (key) DO NOTHING");
    // Written and archived as the migration did it: the whole row, then the row goes.
    await c.query(`INSERT INTO admin_config (key, value, label, updated_by_id) VALUES
      ('t_retired_a', '3', 'A', 't-ret-admin'), ('t_retired_b', '5', 'B', 't-ret-other'), ('t_retired_c', '7', 'C', NULL)`);
    await c.query("INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ('legendary', 'ads_free', true)");
    await c.query(`INSERT INTO retired_settings_capture (source, item_key, state, row)
      SELECT 'admin_config', key, 'matched', to_jsonb(a) FROM admin_config a WHERE key LIKE 't_retired%'`);
    await c.query(`INSERT INTO retired_settings_capture (source, item_key, state, row)
      SELECT 'tier_feature_permissions', tier || ':' || feature_key, 'matched', to_jsonb(p) FROM tier_feature_permissions p`);
    await c.query(`INSERT INTO retired_settings_capture (source, item_key, state, row)
      VALUES ('tier_feature_permission_audit', '1', 'matched', '{"actor_id": "t-ret-admin"}')`);
    await c.query("DELETE FROM admin_config WHERE key LIKE 't_retired%'");
    await c.query("DELETE FROM tier_feature_permissions");
    await check(c);
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}

const settings = async (c: PoolClient) =>
  (await c.query("SELECT key, value, updated_by_id FROM admin_config WHERE key LIKE 't_retired%' ORDER BY key")).rows;

describe("the archive of retired settings", () => {
  it("is restored row for row; an updater whose account is gone becomes nobody, and a row that exists again is left alone", async () => {
    await archived(async (c) => {
      await c.query("DELETE FROM users WHERE id = 't-ret-admin'");
      await c.query("INSERT INTO admin_config (key, value, label) VALUES ('t_retired_c', 'set since', 'C')");
      assert.deepEqual(await restoreRetiredSettings(c), { settings: 2, cells: 1 });
      assert.deepEqual(await settings(c), [
        { key: "t_retired_a", value: "3", updated_by_id: null },
        { key: "t_retired_b", value: "5", updated_by_id: "t-ret-other" },
        { key: "t_retired_c", value: "set since", updated_by_id: null },
      ]);
      assert.deepEqual((await c.query("SELECT tier, feature_key, enabled FROM tier_feature_permissions")).rows, [{ tier: "legendary", feature_key: "ads_free", enabled: true }]);
      assert.deepEqual(await restoreRetiredSettings(c), { settings: 0, cells: 0 }, "a second run adds nothing");
    });
  });

  it("forgets a deleted account and keeps the rows, and nobody else's name", async () => {
    await archived(async (c) => {
      await clearDeletedAccountFromArchive(drizzle(c), "t-ret-admin");
      const rows = (await c.query("SELECT item_key, row->>'updated_by_id' AS updater, row->>'actor_id' AS actor FROM retired_settings_capture WHERE source <> 'tier_feature_permissions' ORDER BY item_key")).rows;
      assert.deepEqual(rows, [
        { item_key: "1", updater: null, actor: null },
        { item_key: "t_retired_a", updater: null, actor: null },
        { item_key: "t_retired_b", updater: "t-ret-other", actor: null },
        { item_key: "t_retired_c", updater: null, actor: null },
      ]);
    });
  });
});
