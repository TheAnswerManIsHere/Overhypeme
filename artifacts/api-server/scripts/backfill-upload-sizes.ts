/**
 * The one-time size backfill for photos recorded as 0 × 0 (plan
 * docs/plans/PLAN_MIN_PHOTO_SIZE.md, Data Model; workstream #2018): older
 * profile photos, so the minimum photo size can be read for them. A dry run
 * counts only and writes nothing. An apply writes width and height on rows
 * still 0 × 0 and nothing else; a second run writes nothing. Applying it to a
 * shared database needs David's go-ahead at the moment it runs (Q4).
 *
 * Run (on the Repl):
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-upload-sizes.ts           # dry run
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-upload-sizes.ts --apply   # writes
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import { fileURLToPath } from "node:url";
import { backfillUploadSizes } from "../src/lib/photoSize.js";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const counts = await backfillUploadSizes({ apply });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...counts }));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
