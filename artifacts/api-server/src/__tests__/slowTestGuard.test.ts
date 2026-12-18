/**
 * @purpose The api-server runner fails any single test that takes longer than
 * its ceiling (Issue #1971). A test that reaches a real production timer with
 * no test clock installed passes, so nothing else catches it: one such wait in
 * phase17.maxIt.test.ts added six minutes to every `Test` run. These tests run
 * the runner's own reporter and check on a throwaway test file, so the ceiling
 * is proven without a slow test in the suite.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/lib");
const REPORTER = path.join(LIB, "slow-test-reporter.mjs");
const CHECK = path.join(LIB, "check-slow-tests.mjs");

let dir = "";
let durations = "";

describe("the slow-test check", () => {
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "slow-test-guard-"));
    const fixture = path.join(dir, "fixture.test.mjs");
    fs.writeFileSync(fixture, [
      'import { describe, it } from "node:test";',
      "const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
      'describe("a suite whose tests are quick", () => {',
      '  it("quick one", () => wait(150));',
      '  it("quick two", () => wait(150));',
      "});",
      'it("slow leaf", () => wait(400));',
      "",
    ].join("\n"));
    durations = path.join(dir, "durations.jsonl");
    // Spawned outside this run's test context (a child of `node --test` that
    // inherits NODE_TEST_CONTEXT reports to its parent, not to its reporters),
    // with the reporter pair the runner uses.
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: "" };
    delete env["NODE_TEST_CONTEXT"];
    const run = spawnSync(process.execPath, [
      "--test",
      "--test-reporter=tap", "--test-reporter-destination=stdout",
      `--test-reporter=${REPORTER}`, `--test-reporter-destination=${durations}`,
      fixture,
    ], { encoding: "utf8", env });
    assert.equal(run.status, 0, `the fixture's own tests pass:\n${run.stdout}\n${run.stderr}`);
    assert.match(run.stdout, /^ok \d+ - slow leaf$/m, "the TAP output is still printed beside the durations");
  });
  after(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("records each test and never a describe block", () => {
    const rows = fs.readFileSync(durations, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { name: string; ms: number });
    assert.deepEqual(rows.map((r) => r.name).sort(), ["quick one", "quick two", "slow leaf"]);
    assert.ok(rows.every((r) => r.ms > 0), "every row carries its duration");
  });

  it("fails a run in which one test took longer than the ceiling, naming it", () => {
    const res = spawnSync(process.execPath, [CHECK, "300", durations], { encoding: "utf8" });
    assert.equal(res.status, 1);
    assert.match(res.stderr, /1 test\(s\) took longer than/);
    assert.match(res.stderr, /fixture\.test\.mjs › slow leaf/);
    assert.doesNotMatch(res.stderr, /quick one|quick two|a suite whose tests are quick/, "a describe's total never counts as one test");
  });

  it("passes when every test is under the ceiling, and still lists the slowest", () => {
    const res = spawnSync(process.execPath, [CHECK, "5000", durations], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /3 tests; the slowest/);
    assert.match(res.stdout, /slow leaf/);
  });

  it("refuses to pass when it cannot read a shard's durations", () => {
    const missing = spawnSync(process.execPath, [CHECK, "60000", path.join(dir, "absent.jsonl")], { encoding: "utf8" });
    assert.equal(missing.status, 2);
    const bad = path.join(dir, "bad.jsonl");
    fs.writeFileSync(bad, "not json\n");
    assert.equal(spawnSync(process.execPath, [CHECK, "60000", bad], { encoding: "utf8" }).status, 2);
    assert.equal(spawnSync(process.execPath, [CHECK, "0", durations], { encoding: "utf8" }).status, 2, "a ceiling that is not a positive number is refused");
  });
});
