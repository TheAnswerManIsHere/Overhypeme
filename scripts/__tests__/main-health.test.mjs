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

test("a push, which runs Build alone, can open the issue and never close it", () => {
  const skipped = { test: "skipped", ft: "skipped" };
  assert.equal(verdict(needs(skipped)).state, "unknown");
  assert.equal(verdict(needs({ ...skipped, build: "failure" })).state, "red");
});
