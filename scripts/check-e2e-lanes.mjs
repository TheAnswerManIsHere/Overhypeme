#!/usr/bin/env node
/**
 * Every browser spec is in a lane and a job, and every job runs somewhere
 * (CI Phase 2a, Issue #1971; docs/plans/PLAN_CI_SPEED.md, Proposed Design 2a, item 4).
 * ────────────────────────────────────────────────────────────────────────────
 * The browser suite runs several workers at once. A spec that changes
 * admin-owned or server-wide state runs alone, in the serial lane; every other
 * spec runs in the parallel lane. `artifacts/overhype-me/e2e/lanes.json` holds
 * that classification, with each spec's reason and the jobs (CI steps) that run
 * it, and is the only list of what runs where: playwright.config.ts and
 * e2e/run-job.mjs derive from it.
 *
 * This fails when a spec file on disk has no entry (a new spec nobody
 * classified, which no job would run), an entry names no file, a lane or reason
 * is missing, a spec is in no job, or a job meant for CI is run by no
 * package.json script or no step of build.yml. The rules live in
 * e2e/lanes.mjs `problems()`, tested in scripts/__tests__/check-e2e-lanes.test.mjs.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadLanes, problems, specFilesOnDisk } from "../artifacts/overhype-me/e2e/lanes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function check() {
  const scripts = JSON.parse(readFileSync(resolve(ROOT, "artifacts/overhype-me/package.json"), "utf8")).scripts;
  const workflow = readFileSync(resolve(ROOT, ".github/workflows/build.yml"), "utf8");
  return problems(loadLanes(), { files: specFilesOnDisk(), scripts, workflow });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = check();
  if (found.length) {
    console.error(`check-e2e-lanes: ${found.length} problem(s) with artifacts/overhype-me/e2e/lanes.json:\n${found.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log("check-e2e-lanes: every browser spec is in a lane and a job, and every CI job runs");
}
