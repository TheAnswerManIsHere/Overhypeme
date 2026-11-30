// #1376: a setup-node step that neither follows pnpm/action-setup in its job nor turns its
// package cache off fails once package.json pins pnpm, as the review gate did on 2026-11-30.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unsafeSetupNodeLines } from "../check-setup-node-cache.mjs";

const wf = (jobs) => `name: x\non: push\njobs:\n${jobs}`;

test("a setup-node step with no pnpm and no cache setting fails (the review gate's shape before KITT #342)", () => {
  const text = wf(`  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: '22'
      - run: node script.mjs
`);
  assert.deepEqual(unsafeSetupNodeLines(text), [8]);
});

test("package-manager-cache: false makes it safe, comments and blank lines in between included", () => {
  const text = wf(`  gate:
    steps:
      - uses: actions/setup-node@v5
        with:
          node-version: '22'
          # why it is off

          package-manager-cache: false
      - run: node script.mjs
`);
  assert.deepEqual(unsafeSetupNodeLines(text), []);
});

test("pnpm installed earlier in the same job makes it safe; in another job it does not", () => {
  const text = wf(`  build:
    steps:
      - uses: pnpm/action-setup@v6
      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: 22
  sync:
    steps:
      - name: Set up Node
        uses: actions/setup-node@v7
        with:
          node-version: 20
`);
  assert.deepEqual(unsafeSetupNodeLines(text), [14]);
});

test("a cache setting on the next step does not count for this one", () => {
  const text = wf(`  j:
    steps:
      - uses: actions/setup-node@v7
      - uses: actions/setup-node@v7
        with:
          package-manager-cache: false
`);
  assert.deepEqual(unsafeSetupNodeLines(text), [6]);
});
