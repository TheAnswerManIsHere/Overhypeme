#!/usr/bin/env node
// A broken `main` is loud (Issue #1857). Run by the `Main health` job in
// .github/workflows/build.yml after every run on `main`. It keeps two issues,
// because two different people act on them (David, 2026-12-25):
//
// - `main is red`: `Build` failed. Every session is stopped, so it is assigned
//   to the repository's owner, which notifies them, and is fixed first.
// - `The next release waits`: a suite failed in a complete run. It holds the
//   next release and nothing else, and is assigned to nobody.
//
// The first closes when `Build` passes on the newest commit; the second when a
// complete run passes, unless a newer one has failed. This reports; it fixes
// and blocks nothing.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// The events that run every suite.
const FULL_RUNS = ["schedule", "workflow_dispatch"];

export const ISSUES = {
  build: {
    label: "main-red",
    title: "main is red",
    notify: true,
    says: "`Build` failed on `main`, which stops every session. It is fixed before anything else merges, and this closes when `Build` passes on the newest commit.",
  },
  suites: {
    label: "release-red",
    title: "The next release waits: a complete run failed",
    notify: false,
    says: "This holds the next release and no merge. It closes when a later complete run on `main` passes. A release still needs one green on its own commit.",
  },
};

const NAMES = {
  build: "Build",
  test: "Test",
  "frontend-test": "Frontend Test",
  "e2e-smoke": "E2E Smoke",
};

/**
 * What a run says about each issue. `needs` is GitHub's `{ job: { result } }`.
 * A skipped or cancelled job says nothing either way, so a push, which runs
 * `Build` alone, never speaks for the suites.
 */
export function verdicts(needs) {
  const of = (jobs) => {
    const results = jobs.map((job) => [job, needs[job]?.result]);
    const failed = results.filter(([, r]) => r === "failure").map(([job]) => NAMES[job] ?? job);
    if (failed.length > 0) return { state: "red", failed };
    return { state: results.length > 0 && results.every(([, r]) => r === "success") ? "green" : "unknown", failed };
  };
  return { build: of(["build"]), suites: of(Object.keys(needs).filter((job) => job !== "changes" && job !== "build")) };
}

/**
 * What to do. `openIssue` is the open issue's number or null; `current` is
 * whether this run is still the latest word (`isCurrent`).
 */
export function decide({ state }, openIssue, current) {
  if (state === "red") return openIssue ? "comment" : "open";
  if (state === "green" && openIssue && current) return "close";
  return "none";
}

/**
 * Whether a green run may close its issue. Runs finish out of order, so an
 * older one must not close what a newer one opened. For `Build` that is the
 * newest commit. A complete run takes 25 minutes and `main` moves in most of
 * them, so for the suites it is that the issue reports no newer run's failure. A
 * re-run keeps its id, so its pass answers its own earlier failure.
 */
export function isCurrent(kind, { isTip, runId, failed }) {
  return kind === "build" ? isTip : failed.every((id) => id <= runId);
}

/**
 * The ids of the runs an issue's text reports as failed. GitHub's ids only
 * grow, so a higher one is a later run. The issue is asked, not the list of
 * failed runs: a run reports here before GitHub calls it finished.
 */
export function failuresIn(text) {
  return [...text.matchAll(/^Failed at [^\n]*\nRun: \S*\/actions\/runs\/(\d+)/gm)].map((m) => Number(m[1]));
}

function gh(args, input) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

function report(kind, v, { REPO, OWNER, SHA, RUN_URL, RUN_ID, COMMIT_TITLE = "", EVENT = "" }) {
  const { label, title, notify, says } = ISSUES[kind];
  const open = JSON.parse(gh([`repos/${REPO}/issues?state=open&labels=${label}&per_page=1`]));
  const openIssue = open[0]?.number ?? null;
  const isTip = gh([`repos/${REPO}/commits/main`, "--jq", ".sha"]).trim() === SHA;
  const reported = openIssue && kind === "suites" && v.state === "green"
    ? `${open[0].body}\n${gh([`repos/${REPO}/issues/${openIssue}/comments?per_page=100`, "--paginate", "--jq", ".[].body"])}`
    : "";
  const action = decide(v, openIssue, isCurrent(kind, { isTip, runId: Number(RUN_ID), failed: failuresIn(reported) }));
  const short = SHA.slice(0, 7);
  const commit = COMMIT_TITLE.split("\n")[0];
  console.log(`${kind} at ${short}: ${v.state}${v.failed.length ? ` (${v.failed.join(", ")})` : ""}; action: ${action}`);

  const post = (path, body, method = "POST") => gh([path, "-X", method, "--input", "-"], JSON.stringify(body));
  // The merges a complete run's failure could have come from: everything since
  // the last complete run that passed.
  let since = "";
  if (kind === "suites" && v.state === "red" && FULL_RUNS.includes(EVENT)) {
    const runs = FULL_RUNS.flatMap((e) => JSON.parse(gh([`repos/${REPO}/actions/workflows/build.yml/runs?branch=main&event=${e}&status=success&per_page=1`])).workflow_runs);
    const last = runs.sort((a, b) => b.run_number - a.run_number)[0];
    if (last && last.head_sha !== SHA) since = `\nMerged since the last complete run that passed: https://github.com/${REPO}/compare/${last.head_sha.slice(0, 10)}...${SHA.slice(0, 10)}`;
  }
  const at = `${short}${commit ? ` (${commit})` : ""}`;
  const red = `Failed at ${at}: ${v.failed.join(", ")}.\nRun: ${RUN_URL}${since}`;
  if (action === "open") {
    try {
      post(`repos/${REPO}/labels`, { name: label, color: "b60205", description: title });
    } catch {
      // The label already exists.
    }
    post(`repos/${REPO}/issues`, { title, body: `${red}\n\n${says}`, labels: [label], assignees: notify ? [OWNER] : [] });
  } else if (action === "comment") {
    post(`repos/${REPO}/issues/${openIssue}/comments`, { body: red });
  } else if (action === "close") {
    post(`repos/${REPO}/issues/${openIssue}/comments`, { body: `Passed at ${at}.\nRun: ${RUN_URL}` });
    post(`repos/${REPO}/issues/${openIssue}`, { state: "closed" }, "PATCH");
  }
}

function main() {
  for (const [kind, v] of Object.entries(verdicts(JSON.parse(process.env.NEEDS)))) report(kind, v, process.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
