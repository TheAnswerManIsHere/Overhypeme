/**
 * @purpose Assembles e2e/a11y/baseline.json from the per-scan files a guard run with A11Y_OBSERVED_DIR=<dir> wrote (a11yGuard.spec.ts). The guard refuses any entry main's baseline does not already have, so once the guard has landed this can only ever remove entries. Run: `pnpm exec tsx e2e/a11y/writeBaseline.ts <dir>`.
 * @subsystem public-site
 */
import fs from "node:fs";
import path from "node:path";
import { BASELINE_PATH, keyOf, type BaselineEntry } from "./baseline";

const dir = process.argv[2];
if (!dir) { console.error("usage: pnpm exec tsx e2e/a11y/writeBaseline.ts <observed-dir>"); process.exit(1); }
const seen = new Map<string, BaselineEntry>();
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  for (const row of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as BaselineEntry[]) seen.set(keyOf(row), row);
}
const entries = [...seen.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
fs.writeFileSync(BASELINE_PATH, JSON.stringify({ entries }, null, 2) + "\n");
console.log(`wrote ${entries.length} entries to ${BASELINE_PATH}`);
