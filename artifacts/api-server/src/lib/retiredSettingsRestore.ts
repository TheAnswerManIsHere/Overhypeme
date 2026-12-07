/**
 * Recovery for migration 0222 (launch Phase 13, increment 6: settings into
 * code): re-creates every `admin_config` and `tier_feature_permissions` row the
 * migration deleted, from the archive it wrote first (`retired_settings_capture`),
 * as each row was. A row that exists again is left alone, so it is safe to run
 * twice; an updater whose account has since been deleted restores as nobody.
 * Audit history was never deleted, so it is not restored. The caller owns the
 * transaction (`scripts/restore-retired-settings.ts`).
 *
 * @purpose Re-create the settings and entitlement rows migration 0222 retired, from its archive.
 * @subsystem admin
 */
import type { PoolClient } from "pg";

export async function restoreRetiredSettings(client: PoolClient): Promise<{ settings: number; cells: number }> {
  const settings = await client.query(
    `INSERT INTO admin_config
       SELECT (jsonb_populate_record(NULL::admin_config,
                CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id = r.row->>'updated_by_id') THEN r.row
                     ELSE jsonb_set(r.row, '{updated_by_id}', 'null') END)).*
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
  return { settings: settings.rowCount ?? 0, cells: cells.rowCount ?? 0 };
}
