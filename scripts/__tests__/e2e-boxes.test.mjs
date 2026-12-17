// Issue #1862: a browser test measures an element only once it is laid out.
// `boundingBox()` answers null for an element not rendered yet; `(await x.boundingBox())!`
// then crashes on `null.y` when the element arrives late. Box reads go through
// `boxOf` (artifacts/overhype-me/e2e/helpers/box.ts), which waits for the element.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const E2E = join(ROOT, "artifacts/overhype-me/e2e");

/** A box read whose null is asserted away rather than waited for. */
const ASSERTED_BOX = /\.boundingBox\(\s*\)\s*\)\s*!/g;

export function assertedBoxes(source) {
  const out = [];
  for (const m of source.matchAll(ASSERTED_BOX)) out.push(source.slice(0, m.index).split("\n").length);
  return out;
}

function files(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) out.push(p);
  }
  return out;
}

test("a non-null-asserted box read is found, in every spacing", () => {
  assert.deepEqual(assertedBoxes("const a = (await page.getByTestId('x').boundingBox())!;"), [1]);
  assert.deepEqual(assertedBoxes("x;\nconst b = (await card.boundingBox() )!.y;"), [2]);
  assert.deepEqual(assertedBoxes("const c = (await boxOf(card));"), []);
  assert.deepEqual(assertedBoxes("await expect.poll(async () => (await c.boundingBox())?.width ?? 0)"), []);
  assert.deepEqual(assertedBoxes("const box = await l.boundingBox();\nif (!box) return false;"), []);
});

test("no browser test asserts a box exists instead of waiting for it", () => {
  const all = files(E2E);
  assert.ok(all.length > 50, `the browser tests were read (${all.length} files)`);
  const found = all.flatMap((f) => assertedBoxes(readFileSync(f, "utf8")).map((l) => `${relative(ROOT, f)}:${l}`));
  assert.deepEqual(found, []);
});
