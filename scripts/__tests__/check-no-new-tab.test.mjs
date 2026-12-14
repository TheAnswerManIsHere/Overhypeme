import test from "node:test";
import assert from "node:assert/strict";

import { scanSource, scanTree, EXITS } from "../check-no-new-tab.mjs";

const MEMBER = "artifacts/overhype-me/src/pages/Example.tsx";
const lines = (src, file = MEMBER) => scanSource(file, src).map((v) => v.line);

test("a new tab or window in member code is refused, in every spelling", () => {
  assert.deepEqual(lines('<a href="/x" target="_blank">x</a>'), [1]);
  assert.deepEqual(lines("<a href={u} target={\"_blank\"}>x</a>"), [1]);
  assert.deepEqual(lines("<a target='_blank' href={u}>"), [1]);
  assert.deepEqual(lines('window.open(src, "_blank", "noopener");'), [1]);
  assert.deepEqual(lines("const w = window . open(u);"), [1]);
});

test("in-app links, comments and admin screens pass", () => {
  assert.deepEqual(lines('<Link href="/facts/1">x</Link>\n// window.open is never used here\n/* target="_blank" */'), []);
  assert.deepEqual(lines('<a target="_blank">', "artifacts/overhype-me/src/pages/admin/Thing.tsx"), []);
  assert.deepEqual(lines('<a target="_self" href="/x">'), []);
});

test("a permitted exit passes only on its own line, never elsewhere in its file", () => {
  const share = "artifacts/overhype-me/src/components/share/ShareOptions.tsx";
  assert.deepEqual(lines('  window.open(url, "_blank", "width=600");', share), []);
  assert.deepEqual(lines('  window.open(other, "_blank");', share), [1]);
  for (const x of EXITS) assert.ok(x.reason.length > 20, `${x.file} says why it may leave`);
});

test("today's tree passes", () => {
  const { violations } = scanTree();
  assert.deepEqual(violations, []);
});
