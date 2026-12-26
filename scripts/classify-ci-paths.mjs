#!/usr/bin/env node
/**
 * Two questions about a set of changed paths.
 *
 * - `needsDatabaseTests`: does a pull request run the `Test` job before it
 *   merges? Only when the database's own code changes. Everything else a pull
 *   request can break before launch is fixed after the merge, and the complete
 *   run before a release finds it; data a migration destroys is not
 *   (David, 2026-12-25; decisions.md). build.yml's `changes` job asks.
 * - `isInertPath`: can this file change what any suite does? The turn-end check
 *   asks (`turn-end-check.mjs`). An allowlist, so a file it has never heard of
 *   is not inert.
 *
 * The caller passes both sides of a rename: a migration moved out of its
 * directory is a change to the database too.
 */

import { pathToFileURL } from "node:url";

/**
 * Documents the heavy suites read, so a change to one can fail a test that the
 * always-on Build job never runs. A directory ends in `/`. The classifier's own
 * test finds every document a test file names and fails when one is missing here.
 * `docs/manual/` needs no entry: a change to it changes the committed help modules
 * under `artifacts/`, which Build refuses to let go stale, and those are heavy.
 */
export const READ_BY_SUITES = [
  "docs/ADMIN_FIELD_REFERENCE.md", // generated; fieldDocs.test.ts asserts byte-parity
  "docs/legal/",
  "docs/doc-coverage/anchors.json",
  "docs/doc-coverage/coverage.json",
  "docs/ai-context/dev-site.md",
  "docs/plans/gag-prompt-LOCKED.md",
  // What the locked tests of PLAN_SDLC.md hold the build to.
  "docs/plans/PLAN_SDLC.md",
  "docs/ai-context/launch-definition.md",
  "docs/ai-context/overlay-declarations.md",
];

/**
 * True if this one file cannot affect the outcome of the heavy jobs.
 * "Cannot affect" is judged against what Test / Frontend Test / E2E Smoke
 * actually execute (artifacts/**, lib/**, package configs, lockfile — via
 * pnpm install + the suites), NOT against whether the file matters to CI at
 * all: the scripts and docs the always-on Build job exercises can change
 * freely without re-running the suites that never read them.
 *
 * Deliberately NOT inert, even though some individual files would be safe:
 *   - `.github/**` — workflow edits define the jobs themselves, and carving
 *     out the PR template alone isn't worth the extra rule.
 *   - `scripts/**` — repo tooling is tested by Build, but pretest/migration
 *     glue lives near enough to the suites that the conservative call wins.
 */
export function isInertPath(path) {
  if (READ_BY_SUITES.some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p))) return false;
  if (path.startsWith("docs/")) return true;
  // The acceptance manifests decide what the locked tests must show.
  if (path.startsWith(".agents/acceptance/")) return false;
  if (path.startsWith(".agents/")) return true;
  if (path.startsWith(".claude/")) return true;
  // Top-level prose only (README.md, CLAUDE.md, AGENTS.md, LICENSE) — a
  // markdown file nested anywhere else stays heavy unless its directory is
  // already inert above.
  if (/^[^/]+\.md$/.test(path)) return true;
  if (path === "LICENSE") return true;
  return false;
}

/**
 * `true` when a change can alter the schema or how migrations run. An empty
 * list means the lookup failed, so it runs them.
 */
export function needsDatabaseTests(paths) {
  return paths.length === 0 || paths.some((p) => p.startsWith("lib/db/"));
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const paths = chunks.join("").split("\n").map((l) => l.trim()).filter(Boolean);
  // `key=value`, so the workflow step can append it to $GITHUB_OUTPUT.
  console.log(`run-db=${needsDatabaseTests(paths)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`classify-ci-paths failed (${err.message}): running the database tests`);
    console.log("run-db=true");
  });
}
