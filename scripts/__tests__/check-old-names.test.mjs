// The name check of the rename (docs/plans/PLAN_OVERHYPE_RENAME.md, Testing Plan): it finds the old name in every shape a name takes, and lets each named exception through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEPT, SKIPPED, isSkipped, oldNames, scan } from "../check-old-names.mjs";

const FILE = "artifacts/overhype-me/src/pages/Anything.tsx";

test("fails on an identifier, a route, a SQL name, a key, a test id, a stored kind and an address in a pattern", () => {
  for (const line of [
    "const overhypeSlug = x;",
    "export class OverhypeRecord {}",
    "await loadOverhype(slug)",
    'router.get("/overhypes/:slug", h)',
    "fetch(`/api/overhypes/${slug}`)",
    "SELECT s.overhype_id FROM share_intents s",
    'if (kind === "overhype") return;',
    'data-testid="overhype-share"',
    'const DEFAULT_TAB = "overhypes";',
    "expect(url).toMatch(/\\/facts\\/\\d+\\/overhype$/i)",
    'import { x } from "../lib/overhypes";',
    "{ meme: 1, overhype: 2 }",
  ]) assert.equal(oldNames(FILE, line).length, 1, line);
});

test("a kept name covers only itself: an old one joined to it, or beside it, is still found", () => {
  assert.equal(oldNames(FILE, 'a("overhype.me"); b("overhypeId");').length, 1);
  assert.equal(oldNames(FILE, "https://overhype.me/overhypes/abc").length, 1);
  assert.equal(oldNames(FILE, "overhypeFit.overhypeSlug").length, 1);
});

test("a file's own path is read, the overhype-me directory apart", () => {
  const read = () => "nothing";
  assert.deepEqual(scan(["artifacts/overhype-me/src/pages/OverhypePage.tsx", "artifacts/api-server/src/lib/aiImages.ts", "artifacts/overhype-me/public/overhype-square.webp"], read).map((v) => v.name), ["src/pages/OverhypePage.tsx", "public/overhype-square.webp"]);
});

test("text a person reads is not a name", () => {
  for (const line of ["<h1>My Overhypes</h1>", 'label="Turn this into an Overhype"', "// An Overhype's page.", "getByRole(\"button\", { name: /make my overhype/i })", "getByText(/^overhype me$/i)", "`${n} Overhypes`"]) {
    assert.deepEqual(oldNames(FILE, line), [], line);
  }
});

test("the brand, the verb and the other named exceptions pass", () => {
  for (const [line, file = FILE] of [
    ["https://overhype.me/i/abc"], ['"@workspace/overhype-me"'], ["process.env.OVERHYPE_SOURCE_COMMIT"], ["enrichment.overhypeFit"], ["overhype_membership: tier"], ['localStorage.getItem("overhype.making.draft")'],
    ['data-testid="fact-card-overhype"'], ["`${prefix}-turn-into-overhype`"], ["user_ai_images.used_in_overhype_at"], ["// docs/plans/PLAN_PHASE7_OVERHYPES.md"], ['Host: "overhype-og-router"'],
    ['value: "overhype"', "artifacts/api-server/src/lib/stripeAppTag.ts"], ['"overhype", "overhypeme", "overhypes"', "lib/api-zod/src/handleRule.ts"], ['DB_NAME="overhype_test"', "scripts/setup-test-db.sh"],
  ]) assert.deepEqual(oldNames(file, line), [], line);
  assert.ok(isSkipped("lib/db/migrations/0177_overhypes.sql"));
  for (const e of [...KEPT, ...SKIPPED]) assert.ok(e.why, "every exception says why");
});
