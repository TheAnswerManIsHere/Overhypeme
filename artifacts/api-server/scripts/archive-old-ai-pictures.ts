/**
 * Copy the old AI pictures (`user_ai_images` types `reference` and `generic`,
 * made by the styling launch Phase 4 retired) into the private archive folder
 * `_archive/old-ai-pictures/`, before migration 0248 removes the originals
 * (David, 2026-12-23, Issue #1566, walk item W24). It reads the database and
 * writes only into that folder; it removes nothing and is safe to run again.
 *
 * Every old picture is copied, the few an Overhype still uses included, so the
 * folder is the whole set. Exits 1, with no manifest, unless every picture was
 * copied and checked.
 *
 * Prints totals and the folder, never whose picture is whose: the manifest
 * holds that.
 *
 * Run: pnpm --filter @workspace/api-server exec tsx scripts/archive-old-ai-pictures.ts [--dry-run]
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import pg from "pg";
import { archivePictures, type PictureToArchive } from "../src/lib/pictureArchive.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(2);
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
const { rows } = await client.query<{ id: number; storage_path: string; details: Record<string, unknown> }>(`
  SELECT u.id, u.storage_path,
         json_build_object('imageType', u.image_type, 'ownerId', u.user_id, 'factId', u.fact_id, 'fact', f.text,
                           'gender', u.gender, 'createdAt', u.created_at) AS details
    FROM user_ai_images u LEFT JOIN facts f ON f.id = u.fact_id
   WHERE u.image_type IN ('reference', 'generic')
   ORDER BY u.id`);
await client.end();
const pictures: PictureToArchive[] = rows.map((r) => ({ id: r.id, storagePath: r.storage_path, details: r.details }));

if (process.argv.includes("--dry-run")) {
  console.log(JSON.stringify({ dryRun: true, found: pictures.length }));
  process.exit(0);
}

const result = await archivePictures("old-ai-pictures", pictures);
console.log(JSON.stringify({
  found: pictures.length,
  archivedAndChecked: result.archived.length,
  failed: result.failed,
  bytes: result.archived.reduce((n, p) => n + p.bytes, 0),
  folder: result.folder,
  manifest: result.manifest,
}, null, 2));
process.exit(result.failed.length === 0 ? 0 : 1);
