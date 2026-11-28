import { test } from "node:test";
import assert from "node:assert/strict";
import { ogShellPath } from "../src/ogShellPath.ts";

test("a meme's and an Overhype's permalinks route crawlers to their own OG shells (plan PLAN_PHASE7_OVERHYPES.md §2)", () => {
  assert.equal(ogShellPath("/m/AbC123xyz0"), "/api/og/m/AbC123xyz0");
  assert.equal(ogShellPath("/o/AbC123xyz0/"), "/api/og/o/AbC123xyz0");
});

test("every other path passes through", () => {
  for (const p of ["/", "/facts/12", "/o", "/o/", "/o/a/b", "/x/AbC123", "/api/og/o/AbC"]) assert.equal(ogShellPath(p), null, p);
});
