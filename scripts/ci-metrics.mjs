#!/usr/bin/env node
// CI time and cost over a window, one line for Issue #1971 (plan
// PLAN_CI_SPEED.md, Phase 1 item 1 and its Testing Plan).
//
// - Push feedback / full gate: one `Build` run on a pull request, from the
//   run's creation to its last job's completion. While every suite runs on
//   every push the two are the same number. Queue time (creation to first job
//   start) is reported apart from it.
// - Superseded and cancelled runs are counted apart; their minutes stay in
//   the cost.
// - Cost: billable minutes are each job's duration rounded UP to a whole
//   minute, as GitHub bills. Build, Rendering and Acceptance are read job by
//   job; every other workflow's run is ESTIMATED as one job lasting from the
//   run's start to its end, which saves an API call per run on the many
//   small runs (a run whose job was skipped may be over-counted by a
//   minute). The price is the private-repository rate for
//   a standard 2-CPU Linux runner, and it is labelled a FORECAST: the minutes
//   were measured on the 4-CPU runners a public repository gets.
//
// Usage: node scripts/ci-metrics.mjs [--days 7] [--post <issue number>]
// Needs `gh` signed in with read access to Actions (and issues: write to post).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const RATE_PER_MIN = 0.006; // USD, private repo, Linux 2-CPU standard runner
export const INCLUDED_USD = 18; // GitHub Pro's monthly Actions allowance, in USD
const JOB_LEVEL = new Set(["Build", "Rendering", "Acceptance"]);

/** Nearest-rank percentile of a numeric array. */
export function pct(xs, p) {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

const ms = (a, b) => Date.parse(b) - Date.parse(a);

/** Billable minutes of jobs: each job rounded up to a whole minute; jobs that never started bill nothing. */
export function billableMinutes(jobs) {
  return jobs
    .filter((j) => j.started_at && j.completed_at && ms(j.started_at, j.completed_at) > 0)
    .reduce((sum, j) => sum + Math.ceil(ms(j.started_at, j.completed_at) / 60000), 0);
}

/** Wall-clock and queue for one run, from its jobs. Null when nothing ran. */
export function runTiming(run, jobs) {
  const started = jobs.map((j) => j.started_at).filter(Boolean).sort();
  const done = jobs.map((j) => j.completed_at).filter(Boolean).sort();
  if (!started.length || !done.length) return null;
  return { wallMin: ms(run.created_at, done[done.length - 1]) / 60000, queueMin: ms(run.created_at, started[0]) / 60000 };
}

/** One summary line from measured runs. */
export function summarize({ days, prBuilds, mainBuilds, superseded, minutesByWorkflow }) {
  const f = (x) => (x == null ? "n/a" : x.toFixed(1));
  const wall = prBuilds.map((r) => r.wallMin);
  const queue = prBuilds.map((r) => r.queueMin);
  const total = Object.values(minutesByWorkflow).reduce((a, b) => a + b, 0);
  const monthly = (total * 30) / days;
  const usd = Math.max(0, monthly * RATE_PER_MIN - INCLUDED_USD);
  const top = Object.entries(minutesByWorkflow)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([w, m]) => `${w} ${m}`)
    .join(", ");
  return (
    `**CI, last ${days} days:** PR Build feedback p50 ${f(pct(wall, 50))} / p90 ${f(pct(wall, 90))} / max ${f(pct(wall, 100))} min ` +
    `(queue p50 ${f(pct(queue, 50))}, p90 ${f(pct(queue, 90))}; ${wall.length} completed PR runs, ${superseded} superseded or cancelled; ` +
    `${mainBuilds} main runs). Billable ${total} min (${top}); ` +
    `forecast once private ≈ $${usd.toFixed(0)}/month after Pro's allowance (2-CPU rate on minutes measured on public 4-CPU runners).`
  );
}

function gh(path) {
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 64 << 20 }));
}

function pages(path, key) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const got = gh(`${path}${sep}per_page=100&page=${page}`)[key] ?? [];
    out.push(...got);
    if (got.length < 100) break;
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const days = Number(args[args.indexOf("--days") + 1]) || 7;
  const post = args.includes("--post") ? args[args.indexOf("--post") + 1] : null;
  const repo = process.env.REPO || execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"], { encoding: "utf8" }).trim();
  // GitHub returns at most 1,000 runs for any one filtered query, and this
  // repository makes more than that in a week, so the window is read one
  // workflow and one day at a time. A slice at the cap is refused rather
  // than silently undercounted.
  const workflows = gh(`repos/${repo}/actions/workflows?per_page=100`).workflows;
  const runs = [];
  for (let d = days; d >= 1; d--) {
    const day = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    for (const w of workflows) {
      const got = pages(`repos/${repo}/actions/workflows/${w.id}/runs?created=${day}&status=completed`, "workflow_runs");
      if (got.length >= 1000) throw new Error(`${w.name} on ${day} has 1,000+ runs, more than one query returns`);
      runs.push(...got);
    }
  }

  const minutesByWorkflow = {};
  const prBuilds = [];
  let mainBuilds = 0;
  let superseded = 0;
  for (const run of runs) {
    const name = run.name;
    let minutes;
    if (JOB_LEVEL.has(name)) {
      const jobs = pages(`repos/${repo}/actions/runs/${run.id}/jobs?filter=all`, "jobs");
      minutes = billableMinutes(jobs);
      if (name === "Build" && run.event === "pull_request") {
        if (run.conclusion === "cancelled") superseded++;
        else {
          const t = runTiming(run, jobs);
          if (t) prBuilds.push(t);
        }
      }
      if (name === "Build" && run.event === "push") mainBuilds++;
    } else {
      minutes = billableMinutes([{ started_at: run.run_started_at, completed_at: run.updated_at }]);
    }
    minutesByWorkflow[name] = (minutesByWorkflow[name] ?? 0) + minutes;
  }

  const line = summarize({ days, prBuilds, mainBuilds, superseded, minutesByWorkflow });
  console.log(line);
  if (post) {
    execFileSync("gh", ["api", `repos/${repo}/issues/${post}/comments`, "-f", `body=${line}`], { stdio: "ignore" });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
