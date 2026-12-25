/**
 * The screen-size copy backfill for one kind (plan docs/plans/PLAN_SCREEN_SIZE_COPIES.md, *Backfill*;
 * Issue #2017): `member_upload` (the default, Phase 1), `overhype_bake` or `ai_image` (Phase 2). A dry run
 * counts and estimates only, and writes nothing. The write pass starts that kind's conversion (from then on
 * its trigger, the hourly sweep and read-triggered repair cover every picture of the kind, not only those
 * stored since its release) and makes every missing copy through the write order. Run a kind's write pass
 * only after its dry run's report has been given to David. A second write pass makes nothing.
 *
 * Run (on the Repl):
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts --kind overhype_bake                     # dry run
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts --kind overhype_bake --check-storage     # dry run, also counting missing files
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-picture-copies.ts --kind overhype_bake --write --by <who>  # the write pass
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import { fileURLToPath } from "node:url";
import { backfill, dryRun } from "../src/lib/pictureCopies/work.js";
import type { SourceKind } from "../src/lib/pictureCopies/sizes.js";

const KINDS: readonly SourceKind[] = ["member_upload", "overhype_bake", "ai_image"];

async function main(): Promise<void> {
  const k = process.argv.indexOf("--kind");
  const kind = (k > -1 ? String(process.argv[k + 1] ?? "") : "member_upload") as SourceKind;
  if (!KINDS.includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(", ")}`);
  const write = process.argv.includes("--write");
  if (!write) {
    const report = await dryRun(kind, { checkStorage: process.argv.includes("--check-storage") });
    console.log(JSON.stringify({ mode: "dry-run", ...report }));
    process.exit(0);
  }
  const at = process.argv.indexOf("--by");
  const startedBy = at > -1 ? String(process.argv[at + 1] ?? "") : "";
  if (!startedBy) throw new Error("--write needs --by <who ran it>, recorded as who started the conversion");
  const lim = process.argv.indexOf("--limit");
  const limit = lim > -1 ? Number(process.argv[lim + 1]) : undefined;
  const result = await backfill(kind, { startedBy, ...(limit ? { limit } : {}) });
  console.log(JSON.stringify({ mode: "write", ...result }));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
