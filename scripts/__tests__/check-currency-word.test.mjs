import test from "node:test";
import assert from "node:assert/strict";

import { scanSource, scanProse, scanHtml, scanLabels, scanTree, isExcluded, ALLOWLIST, CURRENCY, FINISHED_THING, MODEL_TEXT } from "../check-currency-word.mjs";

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

// ── The second word: the finished thing is an Overhype ──────────────────

const meme = (src, file = MEMBER) => [...new Set(scanSource(file, src, FINISHED_THING).map((v) => v.line))];

test("\"meme\" is refused in every shape a person reads", () => {
  for (const src of [
    'const a = "Make a meme";',
    "const x = <h1>My Memes</h1>;",
    'const x = <Tip label="Your memes" />;',
    "const a = `${n} meme${n === 1 ? \"\" : \"s\"}`;", // a plural built round a substitution
    'const w = n === 1 ? "meme" : "memes";',
    'const NOUN = { overhype: "meme", ai_image: "AI Image" };', // a map of nouns
    'const KIND = { overhype: "Meme" };',
    "const a = \"This meme's page\";",
    "const x = <b>Meme's</b>;",
    'const a = "The only meme-facing screen";', // hyphenated prose
    "const a = `The ${kind} meme-maker`;",
    'res.status(404).json({ error: "No live or restorable meme with that link" });',
  ]) assert.deepEqual(meme(src), [1], src);
});

test("a name, a comment, a log, a module path and a person's own words are outside it", () => {
  for (const src of [
    'const t = <div data-testid="meme-builder" />;', "const a = `/m/meme-${slug}.jpg`;", "const a = `memes/${slug}.jpg`;",
    "// a meme\nconst x = 1;", 'import x from "../memes";', 'logger.info("meme baked");', "const f = <p>{fact.text}</p>;",
  ]) assert.deepEqual(meme(src), [], src);
});

test("a model instruction is outside it, and where a file holds both, only its own words are", () => {
  const vision = "artifacts/api-server/src/lib/sourceImageAnalysis/tier3AiVisionFallback.ts";
  assert.deepEqual(meme('const a = "Classify the main visual subject of this image for meme protagonist routing.";', vision), []);
  assert.deepEqual(meme('const a = "Your meme failed";', vision), [1]);
  assert.ok(MODEL_TEXT.filter((m) => !m.words).every((m) => FINISHED_THING.skip.has(m.file)));
});

test("help, the Manual's index, plain HTML pages and the Features labels are read for it, code and comments left out", () => {
  const prose = (raw) => scanProse("docs/manual/README.md", raw, FINISHED_THING).map((v) => v.line);
  assert.deepEqual(prose("# Making memes\n\nA meme's page\n\nThe `memes` table\n\n[link](./6-meme-studio.md)"), [1, 3]);
  const html = (raw) => scanHtml("x.html", raw, FINISHED_THING).map((v) => v.line);
  assert.deepEqual(html("<!-- a meme\n meme -->\n<li>your pictures and memes</li>\n<li>memes</li>"), [3, 4]);
  const labels = (raw) => scanLabels("0300_x.sql", raw, FINISHED_THING).map((v) => v.line);
  assert.deepEqual(labels("-- a meme\nINSERT INTO feature_flags VALUES ('k', 'Private memes', 'It''s a meme');"), [2, 2]);
  assert.deepEqual(labels("SELECT 'a meme';"), []);
});

test("the repository says Overhype", () => {
  assert.deepEqual(scanTree(undefined, FINISHED_THING), []);
  assert.notEqual(CURRENCY.word, FINISHED_THING.word);
});
