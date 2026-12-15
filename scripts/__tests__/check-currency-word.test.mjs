import test from "node:test";
import assert from "node:assert/strict";

import { scanSource, scanProse, scanTree, isExcluded, ALLOWLIST } from "../check-currency-word.mjs";

const MEMBER = "artifacts/overhype-me/src/pages/Example.tsx";
const SERVER = "artifacts/api-server/src/lib/example.ts";
const lines = (src, file = MEMBER) => [...new Set(scanSource(file, src).map((v) => v.line))];

test("the currency word is refused in every surface kind, singular and plural", () => {
  assert.deepEqual(lines('const a = "Buy credits";'), [1]);
  assert.deepEqual(lines("const a = `You have ${n} credits left`;"), [1]);
  assert.deepEqual(lines('const a = "Credits: 5";'), [1]);
  assert.deepEqual(lines('const a = "Nothing was taken from your credits.";'), [1]);
  assert.deepEqual(lines("const a = `${n} left, credit`;"), [1]);
  assert.deepEqual(lines("const x = <p>Your Credits</p>;"), [1]);
  assert.deepEqual(lines('const x = <Tip label="credits" />;'), [1]);
  assert.deepEqual(lines('res.status(400).json({ error: "No credit left." });', SERVER), [1]);
});

test("the habitual pluraliser is still read, though each branch is a bare word", () => {
  assert.deepEqual(lines('const w = n === 1 ? "credit" : "credits";'), [1]);
  assert.deepEqual(lines('const w = n + " " + "credits";'), [1]);
});

test("identifiers, keys, routes, test ids, module paths, logs, SQL and comments are outside it", () => {
  assert.deepEqual(lines('import { x } from "../credits/ledger";\nconst m = await import("./credits/pack");'), []);
  assert.deepEqual(lines('const t = <div data-testid="profile-credits-line" />;\nfetch("/api/me/credits?limit=1");'), []);
  assert.deepEqual(lines('const n = num(d, "credits");\nif (tab === "credits") go();\nconst y = d["credits"];'), []);
  assert.deepEqual(lines('logger.warn({ err }, "membership credits: invoice could not be read");', SERVER), []);
  assert.deepEqual(lines('console.error("credit pack failed");', SERVER), []);
  assert.deepEqual(lines("const q = sql`SELECT sum(c.credits) AS credit FROM credit_ledger c`;", SERVER), []);
  assert.deepEqual(lines("// Buy credits here\n/* credits */ const x = 1;"), []);
  assert.deepEqual(lines("const creditsWord = creditLedgerTable.credits;"), []);
  assert.deepEqual(lines("const key = `credits:${kind}:${id}`;", SERVER), []);
});

test("the named non-currency senses pass on their own lines, and only their words are excused", () => {
  const panel = "artifacts/overhype-me/src/components/SubscriptionPanel.tsx";
  assert.deepEqual(lines('const x = <span>{neg ? "Credit: " : ""}</span>;', panel), []);
  assert.deepEqual(lines('const x = <span>{neg ? "Credit: " : "credits"}</span>;', panel), [1]);
  assert.deepEqual(lines('const x = <span>{neg ? "Credit: " : ""}</span>;'), [1], "the entry names its file");
  const voice = "artifacts/overhype-me/src/lib/voiceLines.ts";
  assert.deepEqual(lines('const a = "Great lines deserve credit.";', voice), []);
  assert.deepEqual(lines('const a = "Great lines deserve credit. Buy credits.";', voice), [1]);
  assert.deepEqual(lines('const a = "Facts stay, credited to a former member.";'), [], "credited is another word");
  for (const a of ALLOWLIST) assert.ok(a.sense.length > 20, `${a.file} names its sense`);
});

test("help, Manual and legal prose is read outside front matter, code and link targets", () => {
  const prose = (src) => scanProse("docs/manual/help/example.md", src).map((v) => v.line);
  assert.deepEqual(prose("# Hypium\n\nCredits never expire."), [3]);
  assert.deepEqual(prose("---\ntitle: credits\n---\nAll Hypium."), []);
  assert.deepEqual(prose("See `credits` and [the page](credits-and-membership.md).\n```\ncredits\n```"), []);
  assert.deepEqual(prose("Facts stay, credited to a former member."), []);
  assert.deepEqual(prose("<!-- support-category: credits -->\n# Hypium"), [], "a comment-only line");
});

test("generated output and test fixtures are outside it", () => {
  assert.ok(isExcluded("artifacts/overhype-me/src/generated/memberHelp/tips.ts"));
  assert.ok(isExcluded("artifacts/api-server/src/testing/legacyFixture/allowlist.ts"));
  assert.ok(!isExcluded("artifacts/overhype-me/src/pages/Pricing.tsx"));
});

test("the repository passes", () => {
  assert.deepEqual(scanTree(), []);
});
