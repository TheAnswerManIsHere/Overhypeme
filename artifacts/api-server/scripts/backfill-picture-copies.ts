/**
 * The member-upload screen-size copy backfill (plan docs/plans/PLAN_SCREEN_SIZE_COPIES.md, *Backfill*;
 * Issue #2017). A dry run counts and estimates only, and writes nothing. The write pass starts the
 * member-upload conversion (from then on the upload trigger, the hourly sweep and read-triggered repair
 * cover every upload, not only those stored since the release) and makes every missing copy through the
 * write order. Run the write pass only after the dry run's report has been given to David. A second
 * write pass makes nothing.
 *
 * Run (on the Repl):
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts                      # dry run
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts --check-storage      # dry run, also counting missing files
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts --write --by <who>   # the write pass
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import { fileURLToPath } from "node:url";
import { backfillMemberUploads, dryRunMemberUploads } from "../src/lib/pictureCopies/work.js";

async function main(): Promise<void> {
  const write = process.argv.includes("--write");
  if (!write) {
    const report = await dryRunMemberUploads({ checkStorage: process.argv.includes("--check-storage") });
    console.log(JSON.stringify({ mode: "dry-run", ...report }));
    process.exit(0);
  }
  const at = process.argv.indexOf("--by");
  const startedBy = at > -1 ? String(process.argv[at + 1] ?? "") : "";
  if (!startedBy) throw new Error("--write needs --by <who ran it>, recorded as who started the conversion");
  const lim = process.argv.indexOf("--limit");
  const limit = lim > -1 ? Number(process.argv[lim + 1]) : undefined;
  const result = await backfillMemberUploads({ startedBy, ...(limit ? { limit } : {}) });
  console.log(JSON.stringify({ mode: "write", ...result }));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
