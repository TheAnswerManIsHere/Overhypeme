#!/usr/bin/env node
// Whether a push to `main` may reuse the merged pull request's test results
// instead of running the heavy suites again (Issue #1971, plan
// PLAN_CI_SPEED.md, Phase 1 item 4; David, Q5, 2026-12-17).
//
// A pull request's run tests GitHub's test-merge commit: the PR's head merged
// into `main` as `main` stood then. A full, green run records that commit's
// tree (the `verified-tree` artifact, written by build.yml's `Record tested
// tree` job). When the squash commit that lands on `main` has exactly that
// tree, the code on `main` is byte for byte the code that passed, and running
// the suites again tests nothing new. Anything else runs everything: a tree
// that differs (main moved on between the last run and the merge), no such
// run, an open `main is red` issue, or any lookup that did not succeed.
//
// Run by build.yml's `changes` job on a push to `main`. Prints the job's
// outputs, `run-heavy=…` and, when reusing, `reused-run=<run URL>`.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ARTIFACT = "verified-tree";
export const RED_LABEL = "main-red";

/**
 * The decision, from what the lookups found. Every field is required to
 * reuse; a missing one means a lookup failed or found nothing, and runs
 * everything.
 *
 * - `tree`: `main`'s new tree.
 * - `redOpen`: whether a `main is red` issue is open (null if the lookup failed).
 * - `pr`: the merged pull request's number (null if none or not exactly one).
 * - `recorded`: the tree the PR's last full green run recorded (null if none).
 * - `runUrl`: that run's address.
 */
export function decideReuse({ tree, redOpen, pr, recorded, runUrl }) {
  const full = (reason) => ({ runHeavy: true, reason });
  if (!isSha(tree)) return full("main's tree could not be read");
  if (redOpen !== false) return full(redOpen === true ? "main is red: only a full run may clear it" : "the main-is-red lookup failed");
  if (!Number.isInteger(pr)) return full("no single merged pull request for this commit");
  if (!isSha(recorded)) return full(`PR #${pr} has no full green run that recorded its tested tree`);
  if (!runUrl) return full("the run's address is missing");
  if (recorded !== tree) return full(`PR #${pr}'s last full green run tested a different tree (main moved on before the merge)`);
  return { runHeavy: false, reason: `PR #${pr}'s last full green run tested exactly this tree`, runUrl };
}

export function outputs(d) {
  return d.runHeavy ? "run-heavy=true\n" : `run-heavy=false\nreused-run=${d.runUrl}\n`;
}

function isSha(s) {
  return typeof s === "string" && /^[0-9a-f]{40}$/.test(s);
}

function gh(args, opts = {}) {
  return execFileSync("gh", ["api", ...args], { encoding: opts.encoding ?? "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function tryOr(fallback, fn) {
  try {
    return fn();
  } catch (e) {
    console.error(`lookup failed: ${e.message.split("\n")[0]}`);
    return fallback;
  }
}

/** The newest successful run's recorded tree for this PR head, or nulls. */
function lookupRecorded(repo, headSha) {
  const runs = JSON.parse(
    gh([`repos/${repo}/actions/workflows/build.yml/runs?event=pull_request&head_sha=${headSha}&status=success&per_page=20`]),
  ).workflow_runs;
  for (const run of runs.sort((a, b) => b.run_number - a.run_number)) {
    const arts = JSON.parse(gh([`repos/${repo}/actions/runs/${run.id}/artifacts?name=${ARTIFACT}`])).artifacts ?? [];
    const art = arts.find((a) => !a.expired);
    if (!art) continue;
    const dir = mkdtempSync(join(tmpdir(), "ci-reuse-"));
    try {
      const zip = join(dir, "a.zip");
      writeFileSync(zip, gh([`repos/${repo}/actions/artifacts/${art.id}/zip`], { encoding: "buffer" }));
      execFileSync("unzip", ["-q", "-o", zip, "-d", dir]);
      return { recorded: readFileSync(join(dir, "tree.txt"), "utf8").trim(), runUrl: run.html_url };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return { recorded: null, runUrl: null };
}

function main() {
  const { REPO, SHA } = process.env;
  const tree = tryOr(null, () => execFileSync("git", ["rev-parse", `${SHA}^{tree}`], { encoding: "utf8" }).trim());
  const redOpen = tryOr(null, () => JSON.parse(gh([`repos/${REPO}/issues?state=open&labels=${RED_LABEL}&per_page=1`])).length > 0);
  const pulls = tryOr([], () => JSON.parse(gh([`repos/${REPO}/commits/${SHA}/pulls`])).filter((p) => p.merged_at));
  const pr = pulls.length === 1 ? pulls[0].number : null;
  const found = pr ? tryOr({ recorded: null, runUrl: null }, () => lookupRecorded(REPO, pulls[0].head.sha)) : {};
  const d = decideReuse({ tree, redOpen, pr, ...found });
  console.error(`${d.runHeavy ? "full run" : "reusing"}: ${d.reason}${d.runUrl ? ` (${d.runUrl})` : ""}`);
  process.stdout.write(outputs(d));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    // Fail-safe: whatever went wrong, run everything.
    console.error(`ci-reuse failed, running everything: ${e.message}`);
    process.stdout.write("run-heavy=true\n");
  }
}
