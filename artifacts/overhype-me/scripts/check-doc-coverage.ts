/**
 * Check every section of member help, admin help and the legal pages against
 * the code it declares (#1933, Phase 2), and list the agent-facing docs whose
 * declared code has changed since they were last confirmed (Phase 3). The rules
 * are `doc-coverage.ts`'s; the declarations are `docs/doc-coverage/coverage.json`.
 *
 * Help, admin help and legal are compared with the commit the branch left `main`
 * at, and what the branch changed must be confirmed in a file of its own
 * (`doc-coverage-git.ts`). Agent documents are compared with `coverage.lock.json`.
 *
 * A stale help, admin-help or legal section fails the check. A stale agent
 * document is a worklist item for the weekly doc-currency pass
 * (`docs/engineering/doc-currency.md`): it is listed and fails nothing.
 *
 * Usage:  pnpm --filter @workspace/overhype-me run check:doc-coverage [-- --worklist] [-- --json]
 *   --worklist  print the agent-doc worklist only (still exits 1 on a blocking problem)
 *   --json      print { blocking, worklist } as JSON
 *   --declarations-only  check the declarations, not the confirmations: a push to
 *                        `main`, whose pull request already confirmed what it changed
 *
 * In CI the checkout is the pull request merged into `main`. DOC_COVERAGE_BASE and
 * DOC_COVERAGE_HEAD name the commits to compare, so another pull request's change
 * to the same code never asks this one to confirm again. Without them, the working
 * tree is compared with its merge base with `origin/main`.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { blockingOf, confirmCommand, declarationsOf, worklistOf, type Coverage, type Lock, type Problem } from "./doc-coverage";
import { branchProblems, checkoutProblems } from "./doc-coverage-git";

const __dirname = dirname(fileURLToPath(import.meta.url));
// DOC_COVERAGE_ROOT lets the tests run the command against a fixture repository.
const ROOT = process.env.DOC_COVERAGE_ROOT ?? resolve(__dirname, "..", "..", "..");
const DIR = resolve(ROOT, "docs", "doc-coverage");
const args = process.argv.slice(2);

const coverage = JSON.parse(readFileSync(resolve(DIR, "coverage.json"), "utf8")) as Coverage;
const lockPath = resolve(DIR, "coverage.lock.json");
const lock = existsSync(lockPath) ? (JSON.parse(readFileSync(lockPath, "utf8")) as Lock) : { sections: {} };

// The declarations and the agent documents, as the checkout stands.
const problems = checkoutProblems(ROOT, coverage, lock);
if (!args.includes("--declarations-only")) problems.push(...branchProblems(ROOT));
const blocking = blockingOf(problems);
const worklist = worklistOf(problems);

/**
 * The commit at which a worklist item's source (or text) was last confirmed: the latest commit
 * that changed how often its locked fingerprint appears in the lock. Diffing the source from there
 * shows the weekly pass exactly what changed. Null outside a git checkout or for a source never locked.
 */
function since(key: string, change: string): string | null {
  const entry = lock.sections[key];
  if (!entry) return null;
  const hash = /own text/.test(change) ? entry.text : entry.sources[change];
  if (!hash) return null;
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%h", `-S${hash}`, "--", "docs/doc-coverage/coverage.lock.json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out || null;
  } catch { return null; }
}

const withSince = (p: Problem) => ({ ...p, since: Object.fromEntries((p.changed ?? []).map((c) => [c, since(p.key, c)])) });

const print = (p: Problem & { since?: Record<string, string | null> }) => {
  console.error(`  ${p.key}\n      ${p.message}`);
  for (const c of p.changed ?? []) {
    const at = p.since?.[c];
    const path = c.replace(/#.*$/, "").replace(/^@subsystem:.*$/, "");
    console.error(`        · ${c}${at ? `  (confirmed at ${at}${path && !/own text/.test(c) ? `: git diff ${at} -- ${path}` : ""})` : ""}`);
  }
  console.error("");
};

if (args.includes("--json")) {
  console.log(JSON.stringify({ blocking, worklist: worklist.map(withSince) }, null, 2));
  process.exit(blocking.length ? 1 : 0);
}

if (worklist.length) {
  console.error(`\n◦ Agent-doc worklist — ${worklist.length} document(s) to re-read at the weekly doc-currency pass (docs/engineering/doc-currency.md). These fail nothing:\n`);
  worklist.map(withSince).forEach(print);
  console.error("Re-read each against what changed, correct it if it is wrong, then confirm it by name:\n");
  console.error(`  ${confirmCommand(worklist.map((p) => p.key))}\n`);
} else if (args.includes("--worklist")) {
  console.log("Agent-doc worklist — empty: every declared agent document matches the code it covers.");
}

if (blocking.length) {
  console.error(`\n✗ ${blocking.length} problem(s) need attention before this can merge:\n`);
  blocking.forEach(print);
  const stale = blocking.filter((p) => p.changed).map((p) => p.key);
  if (stale.length) {
    console.error("Read each section against the change. If it is still true, confirm it by name; if not, correct it, then confirm:\n");
    console.error(`  ${confirmCommand(stale)}\n`);
  }
  process.exit(1);
}
if (!args.includes("--worklist")) {
  const n = Object.keys(declarationsOf(coverage)).length;
  console.log(`check:doc-coverage — ${n} section(s) declared; help, admin help and legal match the code they declare${worklist.length ? `; ${worklist.length} agent document(s) on the worklist` : ""}.`);
}
