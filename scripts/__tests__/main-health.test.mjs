import { test } from "node:test";
import assert from "node:assert/strict";
import { verdicts, decide, isCurrent, ISSUES } from "../main-health.mjs";

const needs = (r) => ({
  build: { result: r.build ?? "success" },
  test: { result: r.test ?? "success" },
  "frontend-test": { result: r.ft ?? "success" },
  "e2e-smoke": { result: r.e2e ?? "success" },
});

test("a failed Build and a failed suite are two issues, each named as its check is", () => {
  const v = verdicts(needs({ e2e: "failure", test: "failure", build: "failure" }));
  assert.deepEqual(v.build, { state: "red", failed: ["Build"] });
  assert.deepEqual(v.suites, { state: "red", failed: ["Test", "E2E Smoke"] });
});

test("only a failed Build notifies the owner", () => {
  assert.equal(ISSUES.build.notify, true);
  assert.equal(ISSUES.suites.notify, false);
  assert.notEqual(ISSUES.build.label, ISSUES.suites.label);
});

test("Build recovers on its own, whatever the suites say", () => {
  const v = verdicts(needs({ e2e: "failure" }));
  assert.equal(v.build.state, "green");
  assert.equal(v.suites.state, "red");
});

test("a skipped or cancelled suite is neither, so a push never speaks for them", () => {
  assert.equal(verdicts(needs({})).suites.state, "green");
  assert.equal(verdicts(needs({ test: "cancelled" })).suites.state, "unknown");
  assert.equal(verdicts(needs({ test: "skipped", ft: "skipped" })).suites.state, "unknown");
  assert.deepEqual(Object.values(verdicts({})).map((v) => v.state), ["unknown", "unknown"]);
});

test("red opens the issue once and comments after that", () => {
  assert.equal(decide({ state: "red" }, null, true), "open");
  assert.equal(decide({ state: "red" }, 12, true), "comment");
  assert.equal(decide({ state: "red" }, null, false), "open");
});

test("only a green run that is still current closes the issue", () => {
  assert.equal(decide({ state: "green" }, 12, true), "close");
  assert.equal(decide({ state: "green" }, 12, false), "none");
  assert.equal(decide({ state: "green" }, null, true), "none");
  assert.equal(decide({ state: "unknown" }, 12, true), "none");
});

test("a complete run closes its issue though main has moved, unless a newer one failed", () => {
  // Run 51885000520 passed every suite on 2026-12-26, two merges behind by the
  // time it ended, and left the issue open.
  assert.equal(isCurrent("suites", { isTip: false, runNumber: 20, failedRuns: [18, 19] }), true);
  assert.equal(isCurrent("suites", { isTip: true, runNumber: 20, failedRuns: [21] }), false);
  assert.equal(isCurrent("build", { isTip: false, runNumber: 20, failedRuns: [] }), false);
});
