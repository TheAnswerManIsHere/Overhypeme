import test from "node:test";
import assert from "node:assert/strict";
import { parseOg, shellFailures, imageFailures, targets, decodeEntities } from "../check-share-previews.mjs";

const shell = (title, image) => `<meta property="og:title" content="${title}" />\n<meta property="og:image" content="${image}" />`;

test("reads og:title and og:image from a shell, decoding the escaper's entities", () => {
  const og = parseOg(shell("O&#39;Brien &amp; friends", "https://overhype.me/api/overhypes/a/image"));
  assert.equal(og["og:title"], "O'Brien & friends");
  assert.equal(og["og:image"], "https://overhype.me/api/overhypes/a/image");
  assert.equal(decodeEntities("&lt;b&gt;&quot;&#x27;"), "<b>\"'");
});

test("an item's own card passes; a fact card must name its recipient", () => {
  assert.deepEqual(shellFailures("overhype", 200, parseOg(shell("Sam — Sam fought a bear", "https://overhype.me/api/overhypes/a/image"))), []);
  const fact = parseOg(shell("Raena once outran her own shadow.", "https://overhype.me/api/member-pictures/examples/9/image"));
  assert.deepEqual(shellFailures("fact", 200, fact, { titleIncludes: "Raena" }), []);
  assert.match(shellFailures("fact", 200, fact, { titleIncludes: "Sam" })[0], /does not name Sam/);
});

test("the generic card fails, by its title or its image", () => {
  assert.match(shellFailures("m", 404, parseOg(shell("Not found · overhype.me", "https://overhype.me/og-default.png"))).join(), /404.*generic.*generic/);
  assert.match(shellFailures("f", 200, parseOg(shell("Raena is great", "https://overhype.me/og-default.png")), { titleIncludes: "Raena" }).join(), /generic site card/);
  assert.equal(shellFailures("x", 200, {}).length, 2);
});

test("the advertised image must answer 200 as an image", () => {
  assert.deepEqual(imageFailures("m", 200, "image/png"), []);
  assert.match(imageFailures("m", 404, "text/html")[0], /answered 404/);
  assert.match(imageFailures("m", 200, "text/html")[0], /not an image/);
});

test("the permalinks come from the command line, a fact's carrying the recipient", () => {
  const t = targets(["--overhype", "abc", "--fact", "12", "--name", "Sam", "--base", "https://dev.example/"]);
  assert.deepEqual(t.map((x) => x.url), ["https://dev.example/o/abc", "https://dev.example/facts/12?displayName=Sam&pronouns=she%2Fher"]);
  assert.deepEqual(t[1].expect, { titleIncludes: "Sam" });
  assert.deepEqual(targets([]), []);
});

test("an item's image that sets a cookie fails; the home page's is allowed one (launch Phase 17, increment 7)", () => {
  assert.match(imageFailures("fact", 200, "image/png", "GAESA=x; path=/")[0], /sets a cookie/);
  assert.deepEqual(imageFailures("home", 200, "image/png", "GAESA=x; path=/", true), []);
  assert.match(imageFailures("home", 404, "text/html", null, true)[0], /answered 404/);
});

test("--home checks the home page, whose card is the site card", () => {
  const t = targets(["--home", "--base", "https://dev.example/"]);
  assert.deepEqual(t, [{ label: "home page", url: "https://dev.example/", expect: { home: true } }]);
  const site = parseOg(`<meta property="og:title" content="Overhype.me" /><meta property="og:image" content="https://overhype.me/og-default.png" />`);
  assert.deepEqual(shellFailures("home", 200, site, { home: true }), []);
  assert.equal(shellFailures("home", 200, {}, { home: true }).length, 2);
});
