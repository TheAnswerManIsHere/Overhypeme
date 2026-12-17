#!/usr/bin/env node
// A broken `main` is loud (Issue #1857). Run by the `Main health` job in
// .github/workflows/build.yml on every push to `main`, after the required
// jobs: when one failed it opens the single `main is red` issue (or comments
// on it when it is already open), and when all passed on the newest commit
// it closes that issue. It reports; it fixes nothing and blocks nothing.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LABEL = "main-red";

const NAMES = {
  build: "Build",
  test: "Test",
  "frontend-test": "Frontend Test",
  "e2e-smoke": "E2E Smoke",
};

// The suites a push to `main` may skip by reusing the merged PR's run.
const REUSABLE = new Set(["test", "frontend-test"]);

/**
 * `needs` as GitHub gives it: { job: { result, outputs } }. The `changes`
 * job is read only for its `reused-run` output (Issue #1971, Q5): when it
 * says the merged PR's full green run tested exactly this tree, the suites
 * it skipped deliberately count as passed, with that run as the evidence.
 * Any other skipped or cancelled job says nothing about `main` either way.
 */
export function verdict(needs) {
  const reused = needs.changes?.result === "success" ? needs.changes?.outputs?.["reused-run"] || null : null;
  const results = Object.entries(needs)
    .filter(([job]) => job !== "changes")
    .map(([job, v]) => [job, v?.result]);
  const failed = results.filter(([, r]) => r === "failure").map(([job]) => NAMES[job] ?? job);
  if (failed.length > 0) return { state: "red", failed };
  const passed = ([job, r]) => r === "success" || (reused && REUSABLE.has(job) && r === "skipped");
  if (results.length > 0 && results.every(passed)) {
    const usedReuse = results.some(([, r]) => r === "skipped");
    return usedReuse ? { state: "green", failed, reused } : { state: "green", failed };
  }
  return { state: "unknown", failed };
}

/**
 * What to do. `openIssue` is the open issue's number or null; `isTip` is
 * whether this run's commit is still the newest on `main`. A green run of an
 * older commit closes nothing: runs finish out of order, and a newer commit's
 * red run may have opened the issue.
 */
export function decide({ state, reused }, openIssue, isTip) {
  if (state === "red") return openIssue ? "comment" : "open";
  // A reused result never closes the issue: only a full run on `main` does.
  if (state === "green" && !reused && openIssue && isTip) return "close";
  return "none";
}

function gh(args, input) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

function main() {
  const { NEEDS, REPO, OWNER, SHA, RUN_URL, COMMIT_TITLE = "" } = process.env;
  const v = verdict(JSON.parse(NEEDS));
  const open = JSON.parse(gh([`repos/${REPO}/issues?state=open&labels=${LABEL}&per_page=1`]));
  const openIssue = open[0]?.number ?? null;
  const isTip = gh([`repos/${REPO}/commits/main`, "--jq", ".sha"]).trim() === SHA;
  const action = decide(v, openIssue, isTip);
  const short = SHA.slice(0, 7);
  const title = COMMIT_TITLE.split("\n")[0];
  console.log(`main at ${short}: ${v.state}${v.failed.length ? ` (${v.failed.join(", ")})` : ""}${v.reused ? `; suites reused from ${v.reused}` : ""}; action: ${action}`);

  const post = (path, body, method = "POST") => gh([path, "-X", method, "--input", "-"], JSON.stringify(body));
  const red = `\`main\` failed its checks at ${short} (${title}).\n\nFailed: ${v.failed.join(", ")}.\nRun: ${RUN_URL}`;
  if (action === "open") {
    try {
      post(`repos/${REPO}/labels`, { name: LABEL, color: "b60205", description: "main failed its required checks" });
    } catch {
      // The label already exists.
    }
    post(`repos/${REPO}/issues`, {
      title: "main is red",
      body: `${red}\n\nOpened by the \`Main health\` job. It closes itself when the newest commit on \`main\` passes; each later failure is a comment here.`,
      labels: [LABEL],
      assignees: [OWNER],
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
