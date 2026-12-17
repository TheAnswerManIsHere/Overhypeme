/**
 * Re-confirm the sections named, after reading each against the code it declares
 * (#1933, Phase 2). Writes only `docs/doc-coverage/coverage.lock.json`; there is
 * no wildcard and no "all".
 *
 * Usage:  pnpm --filter @workspace/overhype-me run docs:confirm 'help/facts.md#How do comments work?' …
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { confirmSections, readCoveredDocs, type Coverage, type Lock } from "./doc-coverage";

const __dirname = dirname(fileURLToPath(import.meta.url));
// DOC_COVERAGE_ROOT lets the tests run the command against a fixture repository.
const ROOT = process.env.DOC_COVERAGE_ROOT ?? resolve(__dirname, "..", "..", "..");
const DIR = resolve(ROOT, "docs", "doc-coverage");

const coverage = JSON.parse(readFileSync(resolve(DIR, "coverage.json"), "utf8")) as Coverage;
const lockPath = resolve(DIR, "coverage.lock.json");
const lock = existsSync(lockPath) ? (JSON.parse(readFileSync(lockPath, "utf8")) as Lock) : { sections: {} };
const keys = process.argv.slice(2).filter((a) => a !== "--");
const { lock: next, errors } = confirmSections({ repoRoot: ROOT, docs: readCoveredDocs(ROOT), coverage, lock, keys });

if (errors.length) {
  console.error(`\n✗ nothing confirmed:\n`);
  for (const e of errors) console.error(`  ${e}`);
  console.error("");
  process.exit(1);
}
writeFileSync(lockPath, JSON.stringify(next, null, 2) + "\n");
console.log(`docs:confirm — ${keys.length} section(s) confirmed.`);
