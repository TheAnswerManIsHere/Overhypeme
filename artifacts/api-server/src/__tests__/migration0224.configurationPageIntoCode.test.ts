/**
 * Migration 0224 (Issue #1707): the Configuration page is removed, and the two
 * daily photo-upload caps and the AI spend allowed per credit move into code at
 * production's values. Each case runs in one transaction that is rolled back,
 * on production's rows as 0222 leaves them (its kept levers and running state,
 * values read 2026-12-07), and once on production's full rows with 0222 run
 * first, the order a publish applies them in.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";
import { MOVED_SETTINGS_0224, SETTINGS_LEVERS, RUNNING_STATE_KEYS } from "../lib/settingsRegistry.js";
import { CODE_SETTINGS } from "../lib/codeSettings.js";
import { ENTITLEMENT_GRID, FEATURE_KEYS, GRID_TIERS } from "../lib/featureAccess.js";
import { restoreRetiredSettings } from "../lib/retiredSettingsRestore.js";
import { PRODUCTION_CONFIG } from "./migration0222.settingsIntoCode.test.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.resolve(__dirname, "../../../../lib/db/migrations");
const SQL_0224 = readFileSync(path.join(MIGRATIONS, "0224_configuration_page_into_code.sql"), "utf8");
const SQL_0222 = readFileSync(path.join(MIGRATIONS, "0222_settings_into_code.sql"), "utf8");

const MOVED = Object.keys(MOVED_SETTINGS_0224);
/** What 0222 leaves on production: the five levers it kept and the running state production holds. */
const AFTER_0222 = Object.keys(PRODUCTION_CONFIG).filter(
  (k) => MOVED.includes(k) || SETTINGS_LEVERS.some((l) => l.key === k) || RUNNING_STATE_KEYS.includes(k),
);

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

/** Production's rows as 0222 leaves them, and no archive rows for the three keys. */
async function stage(c: PoolClient, overrides: Record<string, string | null> = {}): Promise<void> {
  await c.query("DELETE FROM admin_config");
  await c.query("DELETE FROM retired_settings_capture WHERE source = 'admin_config' AND item_key = ANY($1)", [MOVED]);
  for (const key of AFTER_0222) {
    const value = key in overrides ? overrides[key] : PRODUCTION_CONFIG[key]!;
    if (value === null) continue;
    await c.query("INSERT INTO admin_config (key, value, label) VALUES ($1, $2, $1)", [key, value]);
  }
}

async function migrate(c: PoolClient, sql = SQL_0224, prefix = "0224"): Promise<string[]> {
  const notices: string[] = [];
  const onNotice = (m: { message?: string }) => { if (m.message?.startsWith(prefix)) notices.push(m.message); };
  c.on("notice", onNotice);
  try {
    await c.query(sql);
  } finally {
    c.off("notice", onNotice);
  }
  return notices;
}

async function refusal(c: PoolClient): Promise<string> {
  await c.query("SAVEPOINT before_0224");
  try {
    await c.query(SQL_0224);
  } catch (err) {
    await c.query("ROLLBACK TO SAVEPOINT before_0224");
    return (err as Error).message;
  }
  throw new Error("0224 did not refuse");
}

const keys = async (c: PoolClient) =>
  (await c.query<{ key: string }>("SELECT key FROM admin_config ORDER BY key")).rows.map((r) => r.key);

describe("migration 0224: the Configuration page's three settings move into code", () => {
  it("holds production's values, which the code values equal", () => {
    assert.deepEqual(MOVED_SETTINGS_0224, {
      upload_rate_limit_registered_per_day: "20",
      upload_rate_limit_legendary_per_day: "200",
      budget_per_credit_ceiling_usd: "0.30",
    });
    for (const [key, value] of Object.entries(MOVED_SETTINGS_0224)) assert.equal(value, PRODUCTION_CONFIG[key], key);
    assert.equal(CODE_SETTINGS.uploadDailyLimitFree, 20);
    assert.equal(CODE_SETTINGS.uploadDailyLimitPaying, 200);
    assert.equal(CODE_SETTINGS.budgetPerCreditCeilingUsd, 0.3);
  });

  it("lists exactly the registry's moved keys, at the registry's values", () => {
    const pairs = [...SQL_0224.matchAll(/\('([a-z_]+)', '([^']*)'\)/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(Object.fromEntries(pairs), { ...MOVED_SETTINGS_0224 });
  });

  it("archives each row with its value, deletes it, and leaves every other row untouched", async () => {
    await inRolledBackTx(async (c) => {
      await stage(c);
      const [notice] = await migrate(c);
      assert.match(notice!, /settings moved into code 3; refused 0/);
      assert.deepEqual(await keys(c), AFTER_0222.filter((k) => !MOVED.includes(k)).sort());
      const archived = (await c.query<{ item_key: string; state: string; stored_value: string; code_value: string; row: { value: string } }>(
        "SELECT item_key, state, stored_value, code_value, row FROM retired_settings_capture WHERE source = 'admin_config' AND item_key = ANY($1)",
        [MOVED],
      )).rows;
      assert.equal(archived.length, 3);
      for (const r of archived) {
        assert.equal(r.state, "matched");
        assert.equal(r.stored_value, PRODUCTION_CONFIG[r.item_key]);
        assert.equal(r.code_value, MOVED_SETTINGS_0224[r.item_key]);
        assert.equal(r.row.value, PRODUCTION_CONFIG[r.item_key], "the whole row is kept");
      }
    });
  });

  it("refuses a stored value that differs from code, naming it, and changes nothing", async () => {
    await inRolledBackTx(async (c) => {
      await stage(c, { upload_rate_limit_registered_per_day: "25" });
      const before = await keys(c);
      const message = await refusal(c);
      assert.match(message, /0224: settings differ .*upload_rate_limit_registered_per_day \(stored '25', code '20'\)/);
      assert.deepEqual(await keys(c), before);
    });
  });

  it("refuses to delete a row whose value an older archive row does not hold", async () => {
    await inRolledBackTx(async (c) => {
      await stage(c);
      await c.query(`INSERT INTO retired_settings_capture (source, item_key, state, stored_value, code_value, row)
        VALUES ('admin_config', 'budget_per_credit_ceiling_usd', 'matched', '0.25', '0.25', '{}'::jsonb)`);
      const message = await refusal(c);
      assert.match(message, /0224: 1 settings rows were not archived; nothing deleted/);
      assert.equal((await c.query("SELECT 1 FROM admin_config WHERE key = 'budget_per_credit_ceiling_usd'")).rowCount, 1);
    });
  });

  it("moves nothing for an absent row, and the rest as usual", async () => {
    await inRolledBackTx(async (c) => {
      await stage(c, { budget_per_credit_ceiling_usd: null });
      const [notice] = await migrate(c);
      assert.match(notice!, /settings moved into code 2;/);
      assert.equal((await c.query("SELECT 1 FROM retired_settings_capture WHERE item_key = 'budget_per_credit_ceiling_usd'")).rowCount, 0);
    });
  });

  it("is idempotent: a second run finds nothing to move", async () => {
    await inRolledBackTx(async (c) => {
      await stage(c);
      await migrate(c);
      const after = await keys(c);
      const [notice] = await migrate(c);
      assert.match(notice!, /settings moved into code 0;/);
      assert.deepEqual(await keys(c), after);
    });
  });

  it("runs after 0222 on production's full rows, as a publish applies them, and the restore brings all three back", async () => {
    await inRolledBackTx(async (c) => {
      await c.query("DROP TABLE IF EXISTS retired_settings_capture");
      await c.query("DELETE FROM admin_config");
      await c.query("DELETE FROM tier_feature_permissions");
      for (const [key, value] of Object.entries(PRODUCTION_CONFIG)) {
        await c.query("INSERT INTO admin_config (key, value, label) VALUES ($1, $2, $1)", [key, value]);
      }
      // The grid as code holds it, which 0222 compares before it moves anything.
      for (const tier of GRID_TIERS) {
        for (const f of FEATURE_KEYS) {
          await c.query("INSERT INTO tier_feature_permissions (tier, feature_key, enabled) VALUES ($1, $2, $3)", [tier, f, ENTITLEMENT_GRID[tier].includes(f)]);
        }
      }
      await migrate(c, SQL_0222, "0222");
      const [notice] = await migrate(c);
      assert.match(notice!, /settings moved into code 3; refused 0/);
      assert.deepEqual(
        (await keys(c)).filter((k) => SETTINGS_LEVERS.some((l) => l.key === k)),
        SETTINGS_LEVERS.map((l) => l.key).sort(),
        "only the brake and Stripe live mode remain as levers",
      );
      await restoreRetiredSettings(c);
      for (const key of MOVED) {
        const { rows } = await c.query<{ value: string }>("SELECT value FROM admin_config WHERE key = $1", [key]);
        assert.equal(rows[0]?.value, PRODUCTION_CONFIG[key], `${key} is restored as it was`);
      }
    });
  });
});
