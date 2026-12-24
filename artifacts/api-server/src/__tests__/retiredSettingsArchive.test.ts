/**
 * The archive of settings and entitlement cells that moved into code
 * (`retired_settings_capture`, launch Phase 13, increment 6): the recovery
 * script puts each row back as it was, and deleting an account takes the
 * person out of the archive and leaves the rows. Rolled back after each case.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { pool } from "@workspace/db";
import { clearDeletedAccountFromArchive } from "../lib/accountDeletion.js";
import { restoreRetiredSettings } from "../lib/retiredSettingsRestore.js";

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
