import { test } from "node:test";
import assert from "node:assert/strict";
import { ogShellPath, ogShellUrl, namesRecipient } from "../src/ogShellPath.ts";

const shell = (u: string) => ogShellUrl(new URL(u, "https://overhype.me"))?.toString() ?? null;

test("a meme's and an Overhype's permalinks route crawlers to their own OG shells (plan PLAN_PHASE7_OVERHYPES.md §2)", () => {
  assert.equal(ogShellPath("/m/AbC123xyz0"), "/api/og/m/AbC123xyz0");
  assert.equal(ogShellPath("/o/AbC123xyz0/"), "/api/og/o/AbC123xyz0");
  assert.equal(shell("/m/AbC123xyz0?x=1"), "https://overhype.me/api/og/m/AbC123xyz0");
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
  for (const p of ["/", "/facts", "/facts/", "/facts/abc", "/facts/12/comments", "/o", "/o/", "/o/a/b", "/x/AbC123", "/api/og/o/AbC"]) {
    assert.equal(shell(p), null, p);
  }
});

test("a URL names a recipient only when a name or pronouns are given", () => {
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1")), false);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?displayName=")), false);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?displayName=Sam")), true);
  assert.equal(namesRecipient(new URL("https://overhype.me/api/og/facts/1?pronouns=he%2Fhim")), true);
});
