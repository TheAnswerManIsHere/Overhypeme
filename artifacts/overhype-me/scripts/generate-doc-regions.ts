/**
 * Rewrite, or with --check verify, every derived region in `docs/manual/`
 * (#1933, Phase 1a). The rules are `doc-regions.ts`'s.
 *
 * Usage:  pnpm --filter @workspace/overhype-me run generate:doc-regions
 *         pnpm --filter @workspace/overhype-me run check:doc-regions
 */

import { writeFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyRegions, checkDocuments, readManual } from "./doc-regions";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MANUAL_DIR = resolve(__dirname, "..", "..", "..", "docs", "manual");
const check = process.argv.includes("--check");

const docs = readManual(MANUAL_DIR);

if (!check) {
  let written = 0;
  for (const [file, text] of docs) {
    const { text: next, problems } = applyRegions(file, text);
    if (problems.length) continue; // reported by the check below
    if (next !== text) {
      writeFileSync(join(MANUAL_DIR, file), next);
      docs.set(file, next);
      written++;
    }
  }
  console.log(`generate:doc-regions — ${written} document(s) rewritten.`);
}

const problems = checkDocuments(docs);
if (problems.length) {
  console.error(`\n✗ ${problems.length} derived-region problem(s) in docs/manual/:\n`);
  for (const p of problems) console.error(`  docs/manual/${p.file}${p.line ? `:${p.line}` : ""} — ${p.message}`);
  console.error(`\nRegenerate with: pnpm --filter @workspace/overhype-me run generate:doc-regions\n`);
  process.exit(1);
}
if (check) console.log("check:doc-regions — every derived region matches its source.");
