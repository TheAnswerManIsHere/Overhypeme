// The name check of the rename (docs/plans/PLAN_OVERHYPE_RENAME.md, Testing Plan): it finds the old name in every shape a name takes, and lets each named exception through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEPT, SKIPPED, isSkipped, oldNames, scan } from "../check-old-names.mjs";

const FILE = "artifacts/overhype-me/src/pages/Anything.tsx";

test("fails on an identifier, a route, a SQL name, a key, a test id, a stored kind and an address in a pattern", () => {
  for (const line of [
    "const memeSlug = x;",
    "export class MemeRecord {}",
    "await loadMeme(slug)",
    'router.get("/memes/:slug", h)',
    "fetch(`/api/memes/${slug}`)",
    "SELECT s.meme_id FROM share_intents s",
    "SELECT 1 FROM memes",
    'if (kind === "meme") return;',
    'data-testid="meme-share"',
    'const DEFAULT_TAB = "memes";',
    "expect(url).toMatch(/\\/facts\\/\\d+\\/meme$/i)",
    'import { x } from "../lib/memes";',
    "{ overhype: 1, meme: 2 }",
    "const MEME_LIMIT = 3;",
  ]) assert.equal(oldNames(FILE, line).length, 1, line);
});

test("a kept name covers only itself, and only in its own file: an old one beside it, or the same one elsewhere, is still found", () => {
  assert.equal(oldNames(FILE, 'a("internet_meme"); b("memeId");').length, 1);
  assert.equal(oldNames(FILE, "internet_meme.memeSlug").length, 1);
  assert.deepEqual(oldNames("artifacts/api-server/src/lib/storageKeys.ts", 'const LEGACY_PREFIX = "memes";'), []);
  assert.equal(oldNames(FILE, 'const LEGACY_PREFIX = "memes";').length, 1);
});

test("a file's own path is read, a picture's too", () => {
  const read = () => "nothing";
  assert.deepEqual(scan(["artifacts/overhype-me/src/pages/MemePage.tsx", "artifacts/api-server/src/lib/aiImages.ts", "artifacts/overhype-me/public/meme-square.webp"], read).map((v) => v.name), ["artifacts/overhype-me/src/pages/MemePage.tsx", "artifacts/overhype-me/public/meme-square.webp"]);
});

test("text a person reads, and the letters where two words meet, are not a name", () => {
  for (const line of ["<h1>My memes</h1>", 'label="Turn this into a meme"', "// A meme's page.", 'getByRole("button", { name: /make my meme/i })', "`${n} memes`", "const isOneTimeMembership = true;"]) {
    assert.deepEqual(oldNames(FILE, line), [], line);
  }
});

test("the named exceptions pass", () => {
  for (const [line, file = FILE] of [
    ['kind: "internet_meme"'], ["// docs/plans/PLAN_PHASE17_MEME_MAXIT.md"], ["// lib/db/migrations/0051_memes_created_by_index.sql"],
    ["potentialMeme: true", "artifacts/api-server/src/lib/ncmec/report.ts"],
  ]) assert.deepEqual(oldNames(file, line), [], line);
  assert.ok(isSkipped("lib/db/migrations/0051_memes_created_by_index.sql"));
  for (const e of [...KEPT, ...SKIPPED]) assert.ok(e.why, "every exception says why");
});
