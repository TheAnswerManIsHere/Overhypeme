// Assembles e2e/a11y/baseline.json from the per-scan files a run with
// A11Y_OBSERVED_DIR=<dir> wrote (see a11yGuard.spec.ts). The guard refuses any
// entry main's baseline does not already have, so after the guard has landed
// this can only ever remove entries.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = process.argv[2];
if (!dir) { console.error("usage: node e2e/a11y/writeBaseline.mjs <observed-dir>"); process.exit(1); }
const seen = new Map();
for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  for (const row of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"))) {
    seen.set(`${row.entry} | ${row.state} | ${row.rule} | ${row.element}`, row);
  }
}
const entries = [...seen.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "baseline.json");
fs.writeFileSync(out, JSON.stringify({ entries }, null, 2) + "\n");
console.log(`wrote ${entries.length} entries to ${out}`);
