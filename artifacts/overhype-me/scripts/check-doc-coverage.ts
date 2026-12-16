/**
 * Check every section of member help, admin help and the legal pages against
 * the code it declares (#1933, Phase 2). The rules are `doc-coverage.ts`'s; the
 * declarations are `docs/doc-coverage/coverage.json`, the fingerprints
 * `coverage.lock.json`.
 *
 * Usage:  pnpm --filter @workspace/overhype-me run check:doc-coverage
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkCoverage, confirmCommand, readCoveredDocs, type Coverage, type Lock } from "./doc-coverage";

const __dirname = dirname(fileURLToPath(import.meta.url));
// DOC_COVERAGE_ROOT lets the tests run the command against a fixture repository.
const ROOT = process.env.DOC_COVERAGE_ROOT ?? resolve(__dirname, "..", "..", "..");
const DIR = resolve(ROOT, "docs", "doc-coverage");

const coverage = JSON.parse(readFileSync(resolve(DIR, "coverage.json"), "utf8")) as Coverage;
const lockPath = resolve(DIR, "coverage.lock.json");
const lock = existsSync(lockPath) ? (JSON.parse(readFileSync(lockPath, "utf8")) as Lock) : { sections: {} };
const docs = readCoveredDocs(ROOT);
const problems = checkCoverage({ repoRoot: ROOT, docs, coverage, lock });

if (problems.length) {
  console.error(`\n✗ ${problems.length} help or legal section(s) need attention:\n`);
  for (const p of problems) {
    console.error(`  ${p.key}\n      ${p.message}`);
    for (const c of p.changed ?? []) console.error(`        · ${c}`);
    console.error("");
  }
  const stale = problems.filter((p) => p.changed).map((p) => p.key);
  if (stale.length) {
    console.error("Read each section against the change. If it is still true, confirm it by name; if not, correct it, then confirm:\n");
    console.error(`  ${confirmCommand(stale)}\n`);
  }
  process.exit(1);
}
console.log(`check:doc-coverage — ${Object.keys(coverage.sections).length} section(s) match the code they declare.`);
