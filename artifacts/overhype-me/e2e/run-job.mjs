#!/usr/bin/env node
/**
 * Run one browser job (CI Phase 2a, Issue #1971): its parallel lane, then its
 * serial lane, each one `playwright test` invocation over the job's specs as
 * `e2e/lanes.json` lists them. The serial lane runs after the parallel lane has
 * finished, one worker, so its specs have the stack to themselves.
 *
 * Both lanes always run, so a red job names every lane that broke; the exit
 * status is the first failure's. Each writes its traces and screenshots to
 * test-results/<job>/<lane>, so neither erases the other's. Arguments after the job name go to both
 * invocations (for example `--list`, or `--grep`).
 *
 *   node e2e/run-job.mjs smoke
 *   node e2e/run-job.mjs surfaces --list
 *   node e2e/run-job.mjs all          (every spec, each once: `pnpm e2e`)
 *
 * With E2E_JSON_REPORT_DIR set, each lane also writes Playwright's JSON report
 * to <dir>/<job>-<lane>.json beside the usual list output. CI sets it for the
 * acceptance job: those reports are the `acceptance-results` artifact the
 * review gate reads (the Shell, KITT #370), one per invocation, each test in
 * exactly one of them.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { E2E_DIR, loadLanes, specFilter, specsFor } from "./lanes.mjs";

const [job, ...rest] = process.argv.slice(2);
const lanes = loadLanes();
// `all` is every spec in lanes.json, each once, for a local run against one stack.
if (job === "all") for (const e of Object.values(lanes.specs)) e.jobs = [...e.jobs, "all"];
if (!job || !(job in lanes.jobs || job === "all")) {
  console.error(`usage: node e2e/run-job.mjs <job> [playwright args]\njobs: ${Object.keys(lanes.jobs).join(", ")}, all`);
  process.exit(2);
}

// The app's own Playwright, so the runner works with or without pnpm's PATH.
const PLAYWRIGHT = path.join(path.dirname(E2E_DIR), "node_modules", ".bin", "playwright");

const reportDir = process.env["E2E_JSON_REPORT_DIR"];
if (reportDir) fs.mkdirSync(reportDir, { recursive: true });

let status = 0;
for (const lane of /** @type {const} */ (["parallel", "serial"])) {
  const specs = specsFor(lanes, job, lane);
  if (specs.length === 0) continue;
  console.log(`\n[run-job] ${job}: the ${lane} lane, ${specs.length} spec file(s)`);
  // Each job and lane keeps its own output folder (traces, screenshots,
  // error context): Playwright empties its output folder at the start of
  // every run, so a shared one would lose a failed lane's evidence to the
  // lane, or the job, that runs next on the same runner (PR #1989, round 1).
  const output = path.join("test-results", job, lane);
  const report = reportDir ? ["--reporter=list,json"] : [];
  const env = reportDir
    ? { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: path.resolve(reportDir, `${job}-${lane}.json`) }
    : process.env;
  const r = spawnSync(PLAYWRIGHT, ["test", `--project=${lane}`, `--output=${output}`, ...report, ...rest, ...specs.map(specFilter)], {
    cwd: path.dirname(E2E_DIR),
    stdio: "inherit",
    shell: false,
    env,
  });
  const code = r.status ?? 1;
  if (code !== 0) console.error(`[run-job] ${job}: the ${lane} lane exited ${code}`);
  if (status === 0) status = code;
}
process.exit(status);
