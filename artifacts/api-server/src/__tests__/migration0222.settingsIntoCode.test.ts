/**
 * Migration 0222 (launch Phase 13, increment 6; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Settings into code and the
 * hardening*, and its Testing Plan's *Settings* and *Entitlements*): settings
 * and the entitlement grid move into code by a capture-first migration.
 *
 * Each case runs inside one transaction that is rolled back, on a
 * production-shaped copy of the rows: every `admin_config` row production held
 * on 2026-12-07 (read-only through the Replit connector; each value checked by
 * its md5 against production's), production's 32 grid cells and two audit
 * rows. Both upgrade paths are exercised: the runner alone (it creates the
 * archive table), and Replit's (its publish creates the table from the schema
 * first, empty, and the runner second).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { pool } from "@workspace/db";
import { MOVED_SETTINGS, RETIRED_SETTING_KEYS } from "../lib/settingsRegistry.js";
import { restoreRetiredSettings } from "../lib/retiredSettingsRestore.js";
import { clearDeletedAccountFromArchive } from "../lib/accountDeletion.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../..");
const MIGRATION_SQL = readFileSync(path.join(ROOT, "lib/db/migrations/0222_settings_into_code.sql"), "utf8");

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

const FEATURES = [
  "ads_free", "beta_overlay", "comment_captcha_bypass", "fact_submit_captcha_bypass",
  "fact_submit_rate_limit_bypass", "meme_private_visibility", "meme_rate_limit_high", "remove_watermark",
];
/** Production's grid on 2026-12-07: paying members and admins everything but beta_overlay; the rest nothing. */
const PRODUCTION_GRID = ["unregistered", "registered", "legendary", "admin"].flatMap((tier) =>
  FEATURES.map((f) => ({ tier, f, enabled: (tier === "legendary" || tier === "admin") && f !== "beta_overlay" })),
);

/** That grid stored, with the label row each cell points at: a feature retired since (comment_captcha_bypass) has none of its own. */
export async function stageProductionGrid(c: PoolClient): Promise<void> {
  await c.query("DELETE FROM tier_feature_permissions");
  for (const f of FEATURES) {
    await c.query("INSERT INTO feature_flags (key, display_name) VALUES ($1, $1) ON CONFLICT (key) DO NOTHING", [f]);
  }
  for (const { tier, f, enabled } of PRODUCTION_GRID) {
    await c.query("INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ($1, $2, $3)", [tier, f, enabled]);
  }
}

/** The archive table as Replit's publish would create it from the schema (lib/db/src/schema/adminConfig.ts). */
const REPLIT_SCHEMA_DDL = `
  CREATE TABLE "retired_settings_capture" (
    "id" serial PRIMARY KEY NOT NULL, "source" varchar(40) NOT NULL, "item_key" varchar(200) NOT NULL,
    "state" varchar(20) NOT NULL, "stored_value" text, "code_value" text, "row" jsonb NOT NULL,
    "captured_at" timestamp with time zone DEFAULT now() NOT NULL);
  CREATE UNIQUE INDEX "retired_settings_capture_source_item_key" ON "retired_settings_capture" USING btree ("source","item_key");`;

type Path = "runner" | "replit";

async function inRolledBackTx(fn: (c: PoolClient) => Promise<void>): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await fn(c);
  } finally {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
  }
}

/** Puts production's rows in place of the test database's, and the archive table as the path leaves it. */
async function stageProduction(c: PoolClient, upgradePath: Path, overrides: Record<string, string> = {}): Promise<void> {
  await c.query("DROP TABLE IF EXISTS retired_settings_capture");
  if (upgradePath === "replit") await c.query(REPLIT_SCHEMA_DDL);
  await c.query("DELETE FROM admin_config");
  for (const [key, value] of Object.entries({ ...PRODUCTION_CONFIG, ...overrides })) {
    await c.query("INSERT INTO admin_config (key, value, label) VALUES ($1, $2, $1)", [key, value]);
  }
  await stageProductionGrid(c);
  await c.query(`INSERT INTO tier_feature_permission_audit (actor_id, tier, feature_key, enabled_before, enabled_after)
    VALUES (NULL, 'legendary', 'ads_free', false, true), (NULL, 'legendary', 'remove_watermark', NULL, true)`);
}

async function migrate(c: PoolClient): Promise<string[]> {
  const notices: string[] = [];
  const onNotice = (m: { message?: string }) => { if (m.message?.startsWith("0222")) notices.push(m.message); };
  c.on("notice", onNotice);
  try {
    await c.query(MIGRATION_SQL);
  } finally {
    c.off("notice", onNotice);
  }
  return notices;
}

/** Runs the migration expecting a refusal; returns its message. The savepoint keeps the transaction usable. */
async function refusal(c: PoolClient): Promise<string> {
  await c.query("SAVEPOINT before_0222");
  try {
    await c.query(MIGRATION_SQL);
  } catch (err) {
    await c.query("ROLLBACK TO SAVEPOINT before_0222");
    return (err as Error).message;
  }
  throw new Error("0222 did not refuse");
}

const KEPT = [
  "budget_per_credit_ceiling_usd", "ncmec_backlog_audit_completed_at", "ncmec_backlog_audit_cutoff",
  "ncmec_ispws_environment", "ncmec_submission_enabled", "render_approval_audit_complete_since",
  "someone_else_enabled", "stripe_check_removal_brake", "stripe_live_mode",
  "upload_rate_limit_legendary_per_day", "upload_rate_limit_registered_per_day",
];

for (const upgradePath of ["runner", "replit"] as const) {
  describe(`migration 0222 on production's rows (${upgradePath === "runner" ? "the runner alone" : "Replit's schema first, then the runner"})`, () => {
    it("archives every moved and retired row with its value, deletes it, and keeps the levers and running state untouched", async () => {
      await inRolledBackTx(async (c) => {
        await stageProduction(c, upgradePath);
        const [notice] = await migrate(c);
        assert.match(notice!, /settings moved into code 38 \(matched 38, development value 0\), retired 8, kept 11; entitlement cells retired 32 \(absent 0\); audit rows archived and kept 2; refused 0/);

        const left = (await c.query<{ key: string; value: string }>("SELECT key, value FROM admin_config ORDER BY key")).rows;
        assert.deepEqual(left.map((r) => r.key), KEPT);
        for (const r of left) assert.equal(r.value, PRODUCTION_CONFIG[r.key], `${r.key} keeps its value`);

        const archived = (await c.query<{ item_key: string; state: string; stored_value: string; code_value: string | null; row: { value: string } }>(
          "SELECT item_key, state, stored_value, code_value, row FROM retired_settings_capture WHERE source = 'admin_config'",
        )).rows;
        const byKey = new Map(archived.map((r) => [r.item_key, r]));
        for (const key of Object.keys(MOVED_SETTINGS)) {
          const r = byKey.get(key);
          assert.ok(r, `${key} is archived`);
          assert.equal(r.state, "matched");
          assert.equal(r.stored_value, PRODUCTION_CONFIG[key]);
          assert.equal(r.code_value, MOVED_SETTINGS[key], `${key}: production's value is the value code holds`);
          assert.equal(r.row.value, PRODUCTION_CONFIG[key], "the whole row is kept");
        }
        for (const key of RETIRED_SETTING_KEYS) assert.equal(byKey.get(key)?.state, "retired", `${key} is archived as retired`);
        assert.equal(archived.length, Object.keys(MOVED_SETTINGS).length + RETIRED_SETTING_KEYS.length);
      });
    });

    it("archives every grid cell and the audit history, empties the grid, and keeps the audit rows and revision", async () => {
      await inRolledBackTx(async (c) => {
        await stageProduction(c, upgradePath);
        const revisionBefore = (await c.query("SELECT revision FROM entitlement_grid_revision")).rows;
        await migrate(c);
        assert.equal((await c.query("SELECT 1 FROM tier_feature_permissions")).rowCount, 0);
        const cells = (await c.query<{ item_key: string; stored_value: string; code_value: string }>(
          "SELECT item_key, stored_value, code_value FROM retired_settings_capture WHERE source = 'tier_feature_permissions'",
        )).rows;
        assert.equal(cells.length, 32);
        for (const cell of cells) assert.equal(cell.stored_value, cell.code_value, `${cell.item_key}: before equals after`);
        assert.equal((await c.query("SELECT 1 FROM retired_settings_capture WHERE source = 'tier_feature_permission_audit' AND state = 'history'")).rowCount, 2);
        assert.equal((await c.query("SELECT 1 FROM tier_feature_permission_audit WHERE actor_id IS NULL AND tier = 'legendary'")).rowCount, 2, "the audit rows stay");
        assert.deepEqual((await c.query("SELECT revision FROM entitlement_grid_revision")).rows, revisionBefore);
      });
    });

    it("is idempotent: a second run finds nothing to move and changes nothing", async () => {
      await inRolledBackTx(async (c) => {
        await stageProduction(c, upgradePath);
        await migrate(c);
        const snapshot = async () => ({
          config: (await c.query("SELECT key, value FROM admin_config ORDER BY key")).rows,
          capture: (await c.query("SELECT source, item_key, state, stored_value FROM retired_settings_capture ORDER BY source, item_key")).rows,
        });
        const before = await snapshot();
        const [notice] = await migrate(c);
        assert.match(notice!, /settings moved into code 0 \(matched 0, development value 0\), retired 0, kept 11; entitlement cells retired 0 \(absent 0\); audit rows archived and kept 2/);
        assert.deepEqual(await snapshot(), before);
      });
    });
  });
}

describe("migration 0222 refuses rather than change a value", () => {
  it("counts a missing grid cell the code also denies, and changes nothing for it", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("DELETE FROM tier_feature_permissions WHERE tier = 'registered'");
      const [notice] = await migrate(c);
      assert.match(notice!, /entitlement cells retired 24 \(absent 7\)/);
    });
  });

  it("refuses a missing grid cell the code grants: the previous release denied it", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("DELETE FROM tier_feature_permissions WHERE tier = 'legendary' AND feature_key = 'ads_free'");
      assert.match(await refusal(c), /legendary\/ads_free \(no row, so denied; code grants it\)/);
    });
  });

  it("archives a stored cell for a feature no code reads, on or off (dev holds engine_experiments on)", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ('legendary', 'engine_experiments', true), ('admin', 'engine_experiments', true)");
      await migrate(c);
      const rows = (await c.query("SELECT item_key, stored_value FROM retired_settings_capture WHERE item_key LIKE '%/engine_experiments' ORDER BY 1")).rows;
      assert.deepEqual(rows, [{ item_key: "admin/engine_experiments", stored_value: "true" }, { item_key: "legendary/engine_experiments", stored_value: "true" }]);
    });
  });

  it("refuses when a moved setting differs from code, naming every difference, and deletes nothing", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner", { heat_weight_share: "7", arachnid_fail_open: "true" });
      const message = await refusal(c);
      assert.match(message, /settings differ from the values code now holds/);
      assert.match(message, /arachnid_fail_open \(stored 'true', code 'false'\)/);
      assert.match(message, /heat_weight_share \(stored '7', code '3'\)/);
      assert.equal((await c.query("SELECT 1 FROM admin_config")).rowCount, Object.keys(PRODUCTION_CONFIG).length);
    });
  });

  it("refuses a key the registry does not classify", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner", { some_new_setting: "1" });
      assert.match(await refusal(c), /keys the code registry does not classify: some_new_setting/);
    });
  });

  it("refuses when a stored entitlement cell differs from the grid in code", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("UPDATE tier_feature_permissions SET enabled = true WHERE tier = 'registered' AND feature_key = 'ads_free'");
      await c.query("UPDATE tier_feature_permissions SET enabled = false WHERE tier = 'admin' AND feature_key = 'remove_watermark'");
      const message = await refusal(c);
      assert.match(message, /registered\/ads_free \(stored true, code false\)/);
      assert.match(message, /admin\/remove_watermark \(stored false, code true\)/);
    });
  });

  it("archives dev's hand-set NSFW fail-open row, and only that exact row, as a development value", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner", { nsfw_classifier_fail_open: "true" });
      await c.query("UPDATE admin_config SET updated_at = '2026-05-16 23:49:32.739497+00' WHERE key = 'nsfw_classifier_fail_open'");
      const [notice] = await migrate(c);
      assert.match(notice!, /development value 1/);
      const [row] = (await c.query("SELECT state, stored_value, code_value FROM retired_settings_capture WHERE item_key = 'nsfw_classifier_fail_open'")).rows;
      assert.deepEqual(row, { state: "dev_value", stored_value: "true", code_value: "false" });
    });
  });

  it("refuses NSFW fail-open 'true' on any other row, production's included", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner", { nsfw_classifier_fail_open: "true" });
      assert.match(await refusal(c), /nsfw_classifier_fail_open \(stored 'true', code 'false'\)/);
      assert.equal(PRODUCTION_CONFIG.nsfw_classifier_fail_open, "false");
    });
  });

  it("holds the source tables against other writers until it commits", async () => {
    const other = await pool.connect();
    try {
      await inRolledBackTx(async (c) => {
        await stageProduction(c, "runner");
        await migrate(c);
        // The migration's transaction is still open: a competing write waits.
        await other.query("SET lock_timeout = '300ms'");
        for (const write of [
          "UPDATE admin_config SET value = value WHERE key = 'stripe_live_mode'",
          "INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ('registered', 'ads_free', true)",
          "INSERT INTO tier_feature_permission_audit (tier, feature_key, enabled_after) VALUES ('registered', 'ads_free', true)",
        ]) {
          await assert.rejects(other.query(write), /lock timeout/, write);
        }
        // Reads are not blocked.
        await other.query("SELECT count(*) FROM admin_config");
      });
    } finally {
      await other.query("RESET lock_timeout").catch(() => {});
      other.release();
    }
  });

  it("restores every deleted row from the archive, an updater whose account is gone as nobody", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("INSERT INTO users (id, email) VALUES ('t0222-gone', 't0222-gone@test.local')");
      await c.query("UPDATE admin_config SET updated_by_id = 't0222-gone' WHERE key = 'heat_weight_share'");
      await migrate(c);
      await c.query("DELETE FROM users WHERE id = 't0222-gone'");
      const restored = await restoreRetiredSettings(c);
      assert.deepEqual(restored, { settings: Object.keys(MOVED_SETTINGS).length + RETIRED_SETTING_KEYS.length, cells: 32 });
      const [row] = (await c.query("SELECT value, updated_by_id FROM admin_config WHERE key = 'heat_weight_share'")).rows;
      assert.deepEqual(row, { value: "3", updated_by_id: null });
    });
  });

  it("account deletion clears the person from the archive and keeps the rows", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      await c.query("INSERT INTO users (id, email) VALUES ('t0222-admin', 't0222-admin@test.local'), ('t0222-other', 't0222-other@test.local')");
      await c.query("UPDATE admin_config SET updated_by_id = 't0222-admin' WHERE key = 'heat_weight_share'");
      await c.query("UPDATE admin_config SET updated_by_id = 't0222-other' WHERE key = 'heat_weight_made'");
      await c.query("UPDATE tier_feature_permission_audit SET actor_id = 't0222-admin'");
      await migrate(c);
      await clearDeletedAccountFromArchive(drizzle(c), "t0222-admin");
      const ids = (await c.query(
        "SELECT item_key, row->>'updated_by_id' AS u, row->>'actor_id' AS a FROM retired_settings_capture WHERE item_key IN ('heat_weight_share', 'heat_weight_made') OR source = 'tier_feature_permission_audit' ORDER BY item_key",
      )).rows;
      assert.equal(ids.length, 4, "the rows stay");
      for (const r of ids) {
        assert.notEqual(r.u, "t0222-admin");
        assert.notEqual(r.a, "t0222-admin");
      }
      assert.equal(ids.find((r) => r.item_key === "heat_weight_made")!.u, "t0222-other", "another person's id is untouched");
    });
  });

  it("leaves the stored NCMEC environment and switch exactly as they were", async () => {
    await inRolledBackTx(async (c) => {
      await stageProduction(c, "runner");
      const read = async () => (await c.query("SELECT key, value FROM admin_config WHERE key LIKE 'ncmec_%' AND key IN ('ncmec_submission_enabled', 'ncmec_ispws_environment') ORDER BY key")).rows;
      const before = await read();
      await migrate(c);
      assert.deepEqual(await read(), before);
      assert.deepEqual(before.map((r) => r.value), ["production", "true"]);
    });
  });
});
