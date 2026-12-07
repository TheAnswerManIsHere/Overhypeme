/**
 * Recovery for migration 0222 (launch Phase 13, increment 6: settings into
 * code). Re-creates every `admin_config` and `tier_feature_permissions` row the
 * migration deleted, from the archive it wrote first (`retired_settings_capture`),
 * exactly as each row was. The previous release then reads them as it did.
 *
 * Dry run by default: it prints what it would restore. `--apply` writes, in one
 * transaction, and never overwrites a row that exists again (ON CONFLICT DO
 * NOTHING), so it is safe to run twice. Audit history was never deleted, so it
 * is not restored.
 *
 *   pnpm --filter @workspace/api-server exec tsx scripts/restore-retired-settings.ts [--apply]
 *
 * Reads DATABASE_URL.
 */
import { pool } from "@workspace/db";

const apply = process.argv.includes("--apply");

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const settings = await client.query(
      `INSERT INTO admin_config
         SELECT (jsonb_populate_record(NULL::admin_config, r.row)).*
           FROM retired_settings_capture r
          WHERE r.source = 'admin_config'
       ON CONFLICT (key) DO NOTHING
       RETURNING key`,
    );
    const cells = await client.query(
      `INSERT INTO tier_feature_permissions
         SELECT (jsonb_populate_record(NULL::tier_feature_permissions, r.row)).*
           FROM retired_settings_capture r
          WHERE r.source = 'tier_feature_permissions'
       ON CONFLICT (tier, feature_key) DO NOTHING
       RETURNING tier`,
    );
    process.stdout.write(
      `${apply ? "Restored" : "Would restore"} ${settings.rowCount} settings rows and ${cells.rowCount} entitlement rows.\n`,
    );
    await client.query(apply ? "COMMIT" : "ROLLBACK");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
