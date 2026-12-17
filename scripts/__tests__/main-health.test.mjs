import { test } from "node:test";
import assert from "node:assert/strict";
import { verdict, decide } from "../main-health.mjs";

const needs = (r) => ({
  build: { result: r.build ?? "success" },
  test: { result: r.test ?? "success" },
  "frontend-test": { result: r.ft ?? "success" },
  "e2e-smoke": { result: r.e2e ?? "success" },
});

test("a failed job makes main red and is named as the check is named", () => {
  assert.deepEqual(verdict(needs({ e2e: "failure", test: "failure" })), { state: "red", failed: ["Test", "E2E Smoke"] });
});

test("every job passing is green; a cancelled or skipped job is neither", () => {
  assert.equal(verdict(needs({})).state, "green");
  assert.equal(verdict(needs({ test: "cancelled" })).state, "unknown");
  assert.equal(verdict(needs({ e2e: "skipped" })).state, "unknown");
  assert.equal(verdict(needs({ test: "cancelled", build: "failure" })).state, "red");
  assert.equal(verdict({}).state, "unknown");
});

test("red opens the issue once and comments after that", () => {
  assert.equal(decide({ state: "red" }, null, true), "open");
  assert.equal(decide({ state: "red" }, 12, true), "comment");
  assert.equal(decide({ state: "red" }, null, false), "open");
});

test("only a green run of the newest commit closes the issue", () => {
  assert.equal(decide({ state: "green" }, 12, true), "close");
  assert.equal(decide({ state: "green" }, 12, false), "none");
  assert.equal(decide({ state: "green" }, null, true), "none");
  assert.equal(decide({ state: "unknown" }, 12, true), "none");
});

// Issue #1971, Q5: a push to `main` that reused the merged PR's full green
// run skips Test and Frontend Test on purpose.
const reusedNeeds = (r = {}) => ({
  changes: { result: r.changes ?? "success", outputs: { "run-heavy": "false", "reused-run": r.run ?? "https://example.test/run/1" } },
  build: { result: r.build ?? "success" },
  test: { result: "skipped" },
  "frontend-test": { result: "skipped" },
  "e2e-smoke": { result: r.e2e ?? "success" },
});

test("a deliberate reuse is a pass with its evidence, never unknown", () => {
  const v = verdict(reusedNeeds());
  assert.equal(v.state, "green");
  assert.equal(v.reused, "https://example.test/run/1");
});

test("a skip without the reuse evidence stays unknown", () => {
  assert.equal(verdict(reusedNeeds({ run: "" })).state, "unknown");
  assert.equal(verdict(reusedNeeds({ changes: "failure" })).state, "unknown");
  const n = reusedNeeds();
  delete n.changes;
  assert.equal(verdict(n).state, "unknown");
});

test("reuse never excuses a failure, nor a skipped Build or E2E Smoke", () => {
  assert.equal(verdict(reusedNeeds({ build: "failure" })).state, "red");
  assert.equal(verdict(reusedNeeds({ build: "skipped" })).state, "unknown");
  assert.equal(verdict(reusedNeeds({ e2e: "skipped" })).state, "unknown");
});

test("the changes job is never counted as a required check", () => {
  const n = needs({});
  n.changes = { result: "failure", outputs: {} };
  assert.equal(verdict(n).state, "green");
});

test("a reused result never closes the main-is-red issue", () => {
  assert.equal(decide(verdict(reusedNeeds()), 12, true), "none");
  assert.equal(decide(verdict(needs({})), 12, true), "close");
});
