/**
 * The Seed progress report (launch Phase 18, increment 3;
 * src/lib/seedProgress.ts): how many facts count toward Seed's 50, and which.
 * Read-only. Run through the Replit connector against the database the app
 * uses, with the roster from the workstream issue (Issue #1705): the invite
 * ids sent in waves one and two, minus any David marked as his or a test.
 *
 * Run (on the Repl, or with DATABASE_URL pointing at production read-only):
 *   pnpm --filter @workspace/api-server exec tsx scripts/seed-progress-report.ts --roster "12,13,14" [--out <report.json>]
 *
 * Exit 0 with the report printed; 2 when it could not run.
 */

import { installStdioGuard } from "../src/lib/stdioGuard.js";
installStdioGuard();

import fs from "node:fs";

import { parseRoster, seedProgress } from "../src/lib/seedProgress.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

try {
  const roster = parseRoster(arg("roster") ?? "");
  const report = await seedProgress(roster);
  const text = `${JSON.stringify(report, null, 2)}\n`;
  const out = arg("out");
  if (out) fs.writeFileSync(out, text);
  process.stdout.write(text);
  process.exit(0);
} catch (err) {
  process.stderr.write(`Seed progress report could not run: ${(err as Error)?.message ?? err}\n`);
  process.exit(2);
}
