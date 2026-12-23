/**
 * Confirm the sections named, after reading each against the code it declares
 * (#1933, Phase 2). There is no wildcard and no "all".
 *
 * Help, admin help and legal are written to this branch's own file in
 * `docs/doc-coverage/confirmed/`, so no two pull requests write the same one
 * (#1971). Agent documents are written to `docs/doc-coverage/coverage.lock.json`.
 * Nothing else is written.
 *
 * Usage:  pnpm --filter @workspace/overhype-me run docs:confirm 'help/facts.md#How do comments work?' …
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { confirmOnBranch } from "./doc-coverage-git";

const __dirname = dirname(fileURLToPath(import.meta.url));
// DOC_COVERAGE_ROOT lets the tests run the command against a fixture repository.
const ROOT = process.env.DOC_COVERAGE_ROOT ?? resolve(__dirname, "..", "..", "..");
const keys = process.argv.slice(2).filter((a) => a !== "--");
const { errors, file } = confirmOnBranch(ROOT, keys);

if (errors.length) {
  console.error(`\n✗ nothing confirmed:\n`);
  for (const e of errors) console.error(`  ${e}`);
  console.error("");
  process.exit(1);
}
if (file) console.log(`docs:confirm — commit ${file} with your change.`);
console.log(`docs:confirm — ${keys.length} section(s) confirmed.`);
