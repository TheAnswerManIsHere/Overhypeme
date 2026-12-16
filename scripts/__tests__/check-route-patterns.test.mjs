import test from "node:test";
import assert from "node:assert/strict";

import { scanSource, scanTree } from "../check-route-patterns.mjs";

const FILE = "artifacts/overhype-me/e2e/example.spec.ts";
const lines = (src) => scanSource(FILE, src).map((v) => v.line);

test("a route chosen by a function is refused, in every spelling", () => {
  assert.deepEqual(lines("await page.route((url) => url.pathname === image, (r) => r.abort());"), [1]);
  assert.deepEqual(lines("await page.route(url => url.pathname.endsWith('.png'), handler);"), [1]);
  assert.deepEqual(lines("await context.route( (u) => true, handler);"), [1]);
  assert.deepEqual(lines("await page.route(async (u) => true, handler);"), [1]);
  assert.deepEqual(lines("await page.route(function (u) { return true; }, handler);"), [1]);
  assert.deepEqual(lines("const a = 1;\nawait page.route(\n  (url) => url.pathname === p,\n  handler,\n);"), [2]);
});

test("a glob, a RegExp or pathIs passes, as do comments", () => {
  assert.deepEqual(lines('await page.route("**/api/config", (r) => r.abort());'), []);
  assert.deepEqual(lines("await page.route(/\\/api\\/facts(\\?.*)?$/, (route) => json(route, {}));"), []);
  assert.deepEqual(lines("await page.route(pathIs(image), (route) => route.fulfill({ body: PIXEL }));"), []);
  assert.deepEqual(lines("// page.route((url) => true, h) would intercept everything\n/* page.route(u => true, h) */"), []);
  assert.deepEqual(lines("await page.unroute(/x/);"), []);
});

test("today's tree passes", () => {
  const { files, violations } = scanTree();
  assert.ok(files > 50, `the browser-test folder was read (${files} files)`);
  assert.deepEqual(violations, []);
});
