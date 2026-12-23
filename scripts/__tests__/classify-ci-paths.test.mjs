import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { READ_BY_SUITES, isInertPath, needsHeavyJobs } from "../classify-ci-paths.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

test("docs, .agents, .claude, and top-level prose are inert", () => {
  assert.equal(isInertPath("docs/ai-context/decisions.md"), true);
  assert.equal(isInertPath("docs/PR334_fixes_UAT.md"), true);
  // #446-era reorg (docs/tests/Replit/, docs/tests/UAT/) — still inert, since
  // the match is a broad docs/ prefix, not anchored to the old root location.
  assert.equal(isInertPath("docs/tests/UAT/PR425_admin_permissions_core_UAT.md"), true);
  assert.equal(isInertPath("docs/tests/Replit/PR425_admin_permissions_core_TEST_RUN.md"), true);
  assert.equal(isInertPath(".agents/metrics/loop-ledger.md"), true);
  assert.equal(isInertPath(".claude/skills/status-all/SKILL.md"), true);
  assert.equal(isInertPath(".claude/guard.sh"), true); // exercised by Build, not the heavy jobs
  assert.equal(isInertPath("CLAUDE.md"), true);
  assert.equal(isInertPath("README.md"), true);
  assert.equal(isInertPath("LICENSE"), true);
});

test("workflows, scripts, product code, and package configs are never inert", () => {
  assert.equal(isInertPath(".github/workflows/build.yml"), false);
  assert.equal(isInertPath(".github/pull_request_template.md"), false); // .github stays heavy wholesale
  assert.equal(isInertPath("scripts/sync-project-fields.mjs"), false);
  assert.equal(isInertPath("scripts/__tests__/classify-ci-paths.test.mjs"), false);
  assert.equal(isInertPath("artifacts/api-server/src/index.ts"), false);
  assert.equal(isInertPath("lib/api-zod/src/index.ts"), false);
  assert.equal(isInertPath("package.json"), false);
  assert.equal(isInertPath("pnpm-lock.yaml"), false);
});

test("the generated admin field reference is heavy despite living in docs/", () => {
  // fieldDocs.test.ts (Frontend Test) asserts byte-parity between this
  // committed file and renderAdminFieldReference() — an edit to it is
  // exactly what the heavy suite exists to catch, and Build never checks it.
  assert.equal(isInertPath("docs/ADMIN_FIELD_REFERENCE.md"), false);
  // ...while its neighbors stay inert.
  assert.equal(isInertPath("docs/ADMIN_FIELD_REFERENCE_notes.md"), true);
});

test("the documents the suites read are heavy", () => {
  for (const p of ["docs/legal/privacy.md", "docs/plans/gag-prompt-LOCKED.md", "docs/ai-context/dev-site.md"]) assert.equal(isInertPath(p), false, p);
  assert.equal(isInertPath("docs/plans/PLAN_CI_SPEED.md"), true);
  for (const p of READ_BY_SUITES) assert.ok(existsSync(join(ROOT, p)), `${p} no longer exists: remove it from READ_BY_SUITES`);
});

test("every document a suite's test file reads is heavy", () => {
  // Confirmations: the suites read them only in fixture repositories; the real
  // ones are Build's to check. The manual: see READ_BY_SUITES.
  const elsewhere = (p) => ["docs/doc-coverage", "docs/doc-coverage/confirmed", "docs/doc-coverage/coverage.lock.json"].includes(p) || /^docs\/manual(\/|$)/.test(p);
  const files = execFileSync("git", ["ls-files", "artifacts", "lib"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n").filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f));
  assert.ok(files.length > 500, "the suites' test files were found");
  const missed = [];
  let found = 0;
  for (const f of files) {
    for (const line of readFileSync(join(ROOT, f), "utf8").split("\n")) {
      if (!/\b(readFile|readFileSync|readdir|readdirSync|resolve|join|URL)\(/.test(line)) continue;
      // A path in one string, or in pieces: "docs", "manual", "help".
      const named = [...line.matchAll(/["'`](?:\.\.?\/)*(docs\/[\w./-]+)/g)].map((m) => m[1]);
      for (const m of line.matchAll(/["']docs["']((?:,\s*["'][\w.-]+["'])+)/g)) named.push(["docs", ...[...m[1].matchAll(/["']([\w.-]+)["']/g)].map((x) => x[1])].join("/"));
      for (const p of named) {
        const path = p.replace(/\/$/, "");
        if (!existsSync(join(ROOT, path)) || elsewhere(path)) continue;
        found += 1;
        if (isInertPath(path) && isInertPath(`${path}/`)) missed.push(`${f} reads ${path}`);
      }
    }
  }
  assert.ok(found >= 5, `the scan still recognises how tests read documents (found ${found})`);
  assert.deepEqual([...new Set(missed)], [], "add each to READ_BY_SUITES in scripts/classify-ci-paths.mjs");
});

test("the acceptance manifests are heavy despite living in .agents/", () => {
  // The review gate owes a PR that changes a manifest the head's acceptance
  // results, which only the acceptance shard of E2E Smoke writes (KITT #370).
  assert.equal(isInertPath(".agents/acceptance/some-feature.json"), false);
  assert.equal(needsHeavyJobs([".agents/acceptance/some-feature.json"]), true);
  // ...while the rest of .agents/ stays inert.
  assert.equal(isInertPath(".agents/acceptance.md"), true);
  assert.equal(isInertPath(".agents/memory/acceptance-notes.md"), true);
});

test("a nested markdown file outside an inert directory is not inert", () => {
  // Only TOP-LEVEL prose gets the extension-based pass; a stray .md deep in
  // the tree rides with its directory's classification.
  assert.equal(isInertPath("artifacts/overhype-me/README.md"), false);
});

test("needsHeavyJobs is false only when every file is inert", () => {
  assert.equal(needsHeavyJobs(["docs/ai-context/decisions.md", "CLAUDE.md"]), false);
  assert.equal(needsHeavyJobs([".claude/skills/pr-watch/SKILL.md"]), false);
});

test("one non-inert file among many inert ones forces the full suite", () => {
  assert.equal(
    needsHeavyJobs(["docs/ai-context/decisions.md", "scripts/sync-project-fields.mjs", "CLAUDE.md"]),
    true,
  );
});

test("an empty change list fails safe to the full suite", () => {
  // An empty list means the file-listing API call failed or returned
  // nothing — "unknown" must never classify as "skippable."
  assert.equal(needsHeavyJobs([]), true);
});

test("only an explicit run-heavy=false skips the heavy jobs", () => {
  // A classifier that succeeds and says nothing, or something else, must run
  // everything: a skipped required job reports success.
  const workflow = readFileSync(join(ROOT, ".github/workflows/build.yml"), "utf8");
  const jobs = workflow.match(/^ {4}if: \$\{\{ !cancelled\(\) && \(needs\.changes\.result != 'success' \|\| .*$/gm) ?? [];
  assert.equal(jobs.length, 3);
  for (const line of jobs) assert.match(line, /needs\.changes\.outputs\.run-heavy != 'false'\) \}\}$/);
  assert.match(workflow, /\[ "\$RUN_HEAVY" = "false" \] && \[ "\$SHARDS" = "skipped" \]/);
});
