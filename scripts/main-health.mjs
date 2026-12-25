#!/usr/bin/env node
// A broken `main` is loud (Issue #1857). Run by the `Main health` job in
// .github/workflows/build.yml on every push to `main`, and after the complete
// run there, nightly or before a release: when a required job failed it opens
// the single `main is red` issue (or comments on it when it is already open),
// and when every one of them ran and passed on the newest commit it closes that
// issue. A push runs Build alone, so it can open the issue and never close it.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LABEL = "main-red";

// The events that run every suite.
const FULL_RUNS = ["schedule", "workflow_dispatch"];

const NAMES = {
  build: "Build",
  test: "Test",
  "frontend-test": "Frontend Test",
  "e2e-smoke": "E2E Smoke",
};

/**
 * `needs` as GitHub gives it: { job: { result } }. A skipped or cancelled job
 * says nothing about `main` either way.
 */
export function verdict(needs) {
  const results = Object.entries(needs)
    .filter(([job]) => job !== "changes")
    .map(([job, v]) => [job, v?.result]);
  const failed = results.filter(([, r]) => r === "failure").map(([job]) => NAMES[job] ?? job);
  if (failed.length > 0) return { state: "red", failed };
  return { state: results.length > 0 && results.every(([, r]) => r === "success") ? "green" : "unknown", failed };
}

/**
 * What to do. `openIssue` is the open issue's number or null; `isTip` is
 * whether this run's commit is still the newest on `main`. A green run of an
 * older commit closes nothing: runs finish out of order, and a newer commit's
 * red run may have opened the issue.
 */
export function decide({ state }, openIssue, isTip) {
  if (state === "red") return openIssue ? "comment" : "open";
  if (state === "green" && openIssue && isTip) return "close";
  return "none";
}

function gh(args, input) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

function main() {
  const { NEEDS, REPO, OWNER, SHA, RUN_URL, COMMIT_TITLE = "", EVENT = "" } = process.env;
  const v = verdict(JSON.parse(NEEDS));
  const open = JSON.parse(gh([`repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=1`]));
  const openIssue = open[0]?.number ?? null;
  const isTip = gh([`repos/${REPO}/commits/main`, "--jq", ".sha"]).trim() === SHA;
  const action = decide(v, openIssue, isTip);
  const short = SHA.slice(0, 7);
  const title = COMMIT_TITLE.split("\n")[0];
  console.log(`main at ${short}: ${v.state}${v.failed.length ? ` (${v.failed.join(", ")})` : ""}; action: ${action}`);

  const post = (path, body, method = "POST") => gh([path, "-X", method, "--input", "-"], JSON.stringify(body));
  // The merges a complete run's failure could have come from: everything since
  // the last complete run that passed.
  let since = "";
  if (action !== "none" && FULL_RUNS.includes(EVENT)) {
    const runs = FULL_RUNS.flatMap((e) => JSON.parse(gh([`repos/${REPO}/actions/workflows/build.yml/runs?branch=main&event=${e}&status=success&per_page=1`])).workflow_runs);
    const last = runs.sort((a, b) => b.run_number - a.run_number)[0];
    if (last && last.head_sha !== SHA) since = `\nMerged since the last complete run that passed: https://github.com/${REPO}/compare/${last.head_sha.slice(0, 10)}...${SHA.slice(0, 10)}`;
  }
  const red = `\`main\` failed its checks at ${short} (${title}).\n\nFailed: ${v.failed.join(", ")}.\nRun: ${RUN_URL}${since}`;
  if (action === "open") {
    try {
      post(`repos/${REPO}/labels`, { name: LABEL, color: "b60205", description: "main failed its required checks" });
    } catch {
      // The label already exists.
    }
    post(`repos/${REPO}/issues`, {
      title: "main is red",
      body: `${red}\n\nOpened by the \`Main health\` job. It closes when a complete run passes on the newest commit on \`main\`; each later failure is a comment here. A failed Build is fixed before anything else merges. Any other failure holds the next release, and no merge.`,
      labels: [LABEL],
      // Only a Build failure stops work now, so only that notifies the owner.
      assignees: v.failed.includes("Build") ? [OWNER] : [],
    });
  } else if (action === "comment") {
    post(`repos/${REPO}/issues/${openIssue}/comments`, { body: red });
  } else if (action === "close") {
    post(`repos/${REPO}/issues/${openIssue}/comments`, { body: `\`main\` passed its checks at ${short} (${title}).\nRun: ${RUN_URL}` });
    post(`repos/${REPO}/issues/${openIssue}`, { state: "closed" }, "PATCH");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
