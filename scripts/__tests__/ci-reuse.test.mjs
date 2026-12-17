import { test } from "node:test";
import assert from "node:assert/strict";
import { decideReuse, outputs } from "../ci-reuse.mjs";

const T = "a".repeat(40);
const ok = { tree: T, redOpen: false, pr: 7, recorded: T, runUrl: "https://example.test/run/9" };

test("reuses only when the PR's full green run tested exactly main's tree", () => {
  const d = decideReuse(ok);
  assert.equal(d.runHeavy, false);
  assert.equal(outputs(d), "run-heavy=false\nreused-run=https://example.test/run/9\n");
});

test("every other case runs everything", () => {
  const cases = [
    { recorded: "b".repeat(40) }, // main moved on before the merge
    { recorded: null }, // no full green run recorded a tree (docs-only, failed, expired)
    { redOpen: true }, // only a full run may clear a red main
    { redOpen: null }, // the issue lookup failed
    { pr: null }, // no single merged PR
    { tree: null }, // main's tree unreadable
    { tree: "not-a-sha" },
    { runUrl: null },
  ];
  for (const c of cases) {
    const d = decideReuse({ ...ok, ...c });
    assert.equal(d.runHeavy, true, JSON.stringify(c));
    assert.equal(outputs(d), "run-heavy=true\n");
  }
});
