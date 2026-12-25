import { test } from "node:test";
import assert from "node:assert/strict";
import { ogShellPath, ogShellUrl, namesRecipient } from "../src/ogShellPath.ts";

const shell = (u: string) => ogShellUrl(new URL(u, "https://overhype.me"))?.toString() ?? null;

test("an Overhype's and an AI Image's permalinks route crawlers to their own OG shells (plan PLAN_PHASE7_OVERHYPES.md §2)", () => {
  assert.equal(ogShellPath("/o/AbC123xyz0"), "/api/og/o/AbC123xyz0");
  assert.equal(ogShellPath("/i/AbC123xyz0/"), "/api/og/i/AbC123xyz0");
  assert.equal(shell("/o/AbC123xyz0?x=1"), "https://overhype.me/api/og/o/AbC123xyz0");
});

test("a fact's permalink routes to its shell, carrying the recipient and nothing else (launch Phase 6)", () => {
  assert.equal(shell("/facts/12"), "https://overhype.me/api/og/facts/12");
  assert.equal(shell("/facts/12/?utm_source=x"), "https://overhype.me/api/og/facts/12");
  assert.equal(
    shell("/facts/12?utm=1&displayName=Raena&pronouns=she%2Fher"),
    "https://overhype.me/api/og/facts/12?displayName=Raena&pronouns=she%2Fher",
  );
  assert.equal(shell("/facts/12?displayName=%20%20"), "https://overhype.me/api/og/facts/12");
});

test("every other path passes through", () => {
  for (const p of ["/", "/facts", "/facts/", "/facts/abc", "/facts/12/comments", "/i", "/i/", "/i/a/b", "/x/AbC123", "/api/og/i/AbC"]) {
    assert.equal(shell(p), null, p);
  }
});

test("a URL names a recipient only when a name or pronouns are given", () => {
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1")), false);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?displayName=")), false);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?displayName=Sam")), true);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?pronouns=he%2Fhim")), true);
});

test("a creator page's shell is keyed on its lowercase handle, and nothing else passes", () => {
  assert.equal(shell("/@chucknorris"), "https://overhype.me/api/og/creators/chucknorris");
  assert.equal(shell("/@Chuck_Norris.2/"), "https://overhype.me/api/og/creators/chuck_norris.2");
  assert.equal(shell("/@chuck?displayName=X"), "https://overhype.me/api/og/creators/chuck");
  assert.equal(shell("/@"), null);
  assert.equal(shell("/@a/b"), null);
  assert.equal(shell("/@bad%20name"), null);
  assert.equal(shell("/@" + "a".repeat(21)), null);
});
