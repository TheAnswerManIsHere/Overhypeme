#!/usr/bin/env node
// check-slow-tests.mjs <ceiling_ms> <durations.jsonl>...
//
// Reads the lines slow-test-reporter.mjs wrote for each shard, prints the
// slowest tests, and exits 1 when any single test took longer than the ceiling.
// A test that slow is almost always waiting on a real production timer with no
// test clock installed; the fix is the module's test seam, never a higher
// ceiling. Exit 2 means it could not read what it was given.
import { readFileSync } from "node:fs";
import path from "node:path";

const [ceilingArg, ...files] = process.argv.slice(2);
const ceiling = Number(ceilingArg);
if (!Number.isFinite(ceiling) || ceiling <= 0 || files.length === 0) {
  console.error("[slow-tests] usage: check-slow-tests.mjs <ceiling_ms> <durations.jsonl>...");
  process.exit(2);
}

const rows = [];
for (const f of files) {
  let text;
  try {
    text = readFileSync(f, "utf8");
  } catch (err) {
    console.error(`[slow-tests] could not read ${f}: ${err.message}`);
    process.exit(2);
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      console.error(`[slow-tests] unreadable line in ${f}: ${line.slice(0, 200)}`);
      process.exit(2);
    }
  }
}

const label = (r) => `${(r.ms / 1000).toFixed(1).padStart(6)}s  ${r.file ? path.basename(r.file) : "?"} › ${r.name}`;
rows.sort((a, b) => b.ms - a.ms);
console.log(`[slow-tests] ${rows.length} tests; the slowest (ceiling ${(ceiling / 1000).toFixed(0)}s):`);
for (const r of rows.slice(0, 10)) console.log(`[slow-tests] ${label(r)}`);

const over = rows.filter((r) => r.ms > ceiling);
if (over.length > 0) {
  console.error(`[slow-tests] FAIL: ${over.length} test(s) took longer than ${(ceiling / 1000).toFixed(0)}s:`);
  for (const r of over) console.error(`[slow-tests]   ${label(r)}`);
  console.error("[slow-tests] A test this slow is usually waiting on a real timer. Install the module's test clock (for example __setRecoveryClockForTest) rather than raising the ceiling.");
  process.exit(1);
}
