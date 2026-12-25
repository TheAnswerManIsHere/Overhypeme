/**
 * The browser suite's lanes and jobs (CI Phase 2a, Issue #1971;
 * docs/plans/PLAN_CI_SPEED.md, Proposed Design 2a).
 *
 * `lanes.json` classifies every spec once:
 * - its lane: `parallel` (safe to run beside other specs on the same stack, each
 *   worker on its own copy of the ordinary accounts) or `serial` (it changes
 *   admin-owned or server-wide state, or reads state another spec writes, so it
 *   runs alone on its stack, one worker, after the parallel lane);
 * - the reason, in words;
 * - the jobs that run it. A job is one CI step's selection, run by
 *   `run-job.mjs <job>` (the `e2e:*` scripts in package.json); a spec may be in
 *   several jobs where the runs prove different things (`routeLoadSmoke` once
 *   caught a fault only Vite had, so it runs there and on the built site);
 * - for a spec added since 2026-12-25, `browserBecause`: one sentence saying
 *   what a cheaper test could not show, or that it only makes requests.
 *
 * playwright.config.ts builds its two projects from the same file, CI's
 * selection is derived from it, and `scripts/check-e2e-lanes.mjs` fails when a
 * spec is in no lane or no job, or a job is run nowhere. Nothing else lists
 * which spec runs where.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
export const LANES_FILE = path.join(E2E_DIR, "lanes.json");
export const LANES = /** @type {const} */ (["parallel", "serial"]);

/** @typedef {{ lane: "parallel" | "serial", reason: string, jobs: string[], browserBecause?: string }} SpecEntry */
/** @typedef {{ runs: string, ci: boolean }} JobEntry */
/** @typedef {{ jobs: Record<string, JobEntry>, specs: Record<string, SpecEntry> }} Lanes */

/** @returns {Lanes} */
export function loadLanes(file = LANES_FILE) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/**
 * Every spec file Playwright's default testMatch would collect under the e2e
 * directory, relative to it, with forward slashes, sorted.
 */
export function specFilesOnDisk(dir = E2E_DIR) {
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (ent.name === "node_modules") continue;
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/\.(spec|test)\.[cm]?[jt]sx?$/.test(ent.name)) out.push(path.relative(dir, p).split(path.sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

/** The specs of `job` in `lane`, sorted. */
export function specsFor(lanes, job, lane) {
  return Object.entries(lanes.specs)
    .filter(([, e]) => e.lane === lane && e.jobs.includes(job))
    .map(([f]) => f)
    .sort();
}

const escapeRegExp = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern matching exactly one spec (relative to the e2e directory) by its absolute path. */
export function specPattern(rel) {
  return new RegExp(`[\\\\/]e2e[\\\\/]${rel.split("/").map(escapeRegExp).join("[\\\\/]")}$`);
}

/** The same pattern as a command-line filter for `playwright test`. */
export function specFilter(rel) {
  return `e2e/${escapeRegExp(rel)}$`;
}

/**
 * Everything wrong with the classification, as sentences (empty when sound):
 * a spec on disk with no entry, an entry with no file, a lane outside the two,
 * a missing reason, a spec in no job or an undeclared one, a spec outside
 * `before` that does not say why it needs a browser, and a CI job that no
 * package script runs or that the workflow never runs.
 *
 * @param {Lanes} lanes
 * @param {{ files: string[], scripts: Record<string, string>, workflow: string, before: string[] }} world
 */
export function problems(lanes, { files, scripts, workflow, before }) {
  /** @type {string[]} */
  const out = [];
  const listed = new Set(Object.keys(lanes.specs));
  for (const f of files) if (!listed.has(f)) out.push(`${f} is in neither lane: give it an entry in e2e/lanes.json`);
  const onDisk = new Set(files);
  for (const [f, e] of Object.entries(lanes.specs)) {
    if (!onDisk.has(f)) out.push(`${f} is listed in e2e/lanes.json but is not a spec file on disk`);
    if (!LANES.includes(e.lane)) out.push(`${f}: lane ${JSON.stringify(e.lane)} is neither "parallel" nor "serial"`);
    if (typeof e.reason !== "string" || e.reason.trim().length < 10) out.push(`${f}: give the reason for its lane in words`);
    if (!before.includes(f) && (typeof e.browserBecause !== "string" || e.browserBecause.trim().length < 20)) {
      out.push(`${f}: say in "browserBecause" what a cheaper test could not show, or that it only makes requests (docs/tests/TESTING.md)`);
    }
    if (!Array.isArray(e.jobs) || e.jobs.length === 0) out.push(`${f} is in no job, so nothing would run it`);
    for (const j of e.jobs ?? []) if (!(j in lanes.jobs)) out.push(`${f}: job ${JSON.stringify(j)} is not declared under "jobs"`);
  }
  for (const f of before) if (!onDisk.has(f)) out.push(`${f} is gone: take it off the list of specs older than "browserBecause"`);
  for (const [j, def] of Object.entries(lanes.jobs)) {
    if (!Object.values(lanes.specs).some((e) => e.jobs?.includes(j))) out.push(`job ${j} runs no spec`);
    if (typeof def.runs !== "string" || !def.runs.trim()) out.push(`job ${j}: say where it runs`);
    if (!def.ci) continue;
    const command = `node e2e/run-job.mjs ${j}`;
    const script = Object.entries(scripts).find(([, v]) => v === command)?.[0];
    if (!script) {
      out.push(`job ${j}: no package.json script runs exactly \`${command}\``);
      continue;
    }
    if (!new RegExp(`run ${escapeRegExp(script)}(\\s|$)`, "m").test(workflow)) {
      out.push(`job ${j}: .github/workflows/build.yml never runs \`${script}\``);
    }
  }
  return out;
}
