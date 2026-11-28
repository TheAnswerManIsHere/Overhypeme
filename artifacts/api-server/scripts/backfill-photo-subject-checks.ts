/**
 * The one-time photo check backfill (plan docs/plans/PLAN_PHASE7_OVERHYPES.md
 * §1, Issue #1346): every live photo with no current subject verdict is
 * checked once, at about $0.002 a photo. A dry run counts and prices only; an
 * apply refuses when the estimate reaches the allowance (default $10, the
 * paid-run rule's stop). A second run checks only what the first left.
 *
 * Run (on the Repl):
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-photo-subject-checks.ts                       # dry run
 *   pnpm --filter @workspace/api-server exec tsx scripts/backfill-photo-subject-checks.ts --apply --allowance 10 # checks
 */
import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import { fileURLToPath } from "node:url";
import { backfillSubjectChecks } from "../src/lib/memberPictures/photoCheckJob.js";

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const at = process.argv.indexOf("--allowance");
  const allowanceUsd = at > -1 ? Number(process.argv[at + 1]) : 10;
  if (!Number.isFinite(allowanceUsd) || allowanceUsd <= 0) throw new Error("--allowance must be a positive number of dollars");
  const counts = await backfillSubjectChecks({ apply, allowanceUsd });
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", allowanceUsd, ...counts }));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
