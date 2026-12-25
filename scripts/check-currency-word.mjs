#!/usr/bin/env node
/**
 * The currency is Hypium everywhere a person reads it (Phase 17 plan 2, increment 1;
 * docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md, A1 and A3).
 * ────────────────────────────────────────────────────────────────────────────
 * Text a person reads says "Hypium" for the currency and "Hy" after a number.
 * This check fails the build when the word "credit" or "credits" appears in:
 *   - a string literal, a template literal's text or JSX text in the member and
 *     admin client, the shared words module and the API server;
 *   - the prose of member help, the Manual chapters admin help is built from,
 *     and the legal pages.
 *
 * THIS IS A DETECTOR FOR THE SHAPES A DEVELOPER WRITES BY HABIT, NOT A PROOF.
 * "A string a person reads" has no complete textual signature. Outside it by
 * construction: comments, identifiers (internal names keep "credit": tables,
 * columns, ledger kinds, routes, Stripe metadata keys, URL parameters), and:
 *   - a word joined to `-`, `_`, `/`, `.`, `'`, `$`, `{` or `}` (a test id, a
 *     route, a key, a column, a SQL alias's table);
 *   - a module specifier;
 *   - the text of a server log call (logger, console, req.log), read only by the team;
 *   - a `sql` tagged template, and a template literal's part with no space in it
 *     (a key or an address being built: `credits:${kind}:${id}`);
 *   - an exact lowercase "credit" or "credits" literal used as a key (a property
 *     name, an argument, a comparison, a case label). The same literal as a
 *     branch of a conditional, or joined into text, is still read: that is the
 *     habitual pluraliser, `n === 1 ? "credit" : "credits"`.
 *
 * Two senses of "credit" are not the currency and stay (plan A1), plus the
 * ordinary English sense of praise: each is named in ALLOWLIST against the
 * exact words on that line. An entry excuses those words, never the line, so
 * the currency beside them is still read.
 *
 * THE SAME READER HOLDS A SECOND WORD (docs/plans/PLAN_OVERHYPE_RENAME.md, "The
 * word check"): the finished, captioned thing is an Overhype and the bare AI
 * picture an AI Image, so text a person reads never says "meme". It is read more
 * closely, because no code uses it as a key any more (check-old-names.mjs holds
 * the names): a value in a map of nouns, a possessive ("a meme's page"),
 * hyphenated prose ("meme-facing") and a plural built round a substitution
 * (`meme${n === 1 ? "" : "s"}`) all count. Only a name on its own, joined to
 * something and with no space in the text (`meme-builder`, `/m/meme.jpg`), is
 * left to that check. It also reads the Manual's index, the privacy retention
 * rows, the pages served as plain HTML, and the Features screen's labels in the
 * migrations after the one that reworded them. Words sent to an AI model are
 * instructions, not text a person reads: MODEL_TEXT names each.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Code trees read, and what in them is left out (each with why). */
export const CODE_ROOTS = ["artifacts/overhype-me/src", "artifacts/api-server/src", "lib/api-zod/src"];
export const EXCLUDED = [
  { path: "artifacts/overhype-me/src/generated/", reason: "generated from the docs read below" },
  { path: "artifacts/api-server/src/testing/", reason: "test fixtures and their notes, read only by the team" },
  { path: "lib/api-zod/src/generated/", reason: "generated from the API spec: schema names, not text" },
];
/** Prose read: every line outside front matter and code spans. */
export const PROSE_ROOTS = ["docs/manual/help", "docs/legal"];
export const PROSE_FILES_RE = /^docs\/manual\/\d+-[^/]+\.md$/;

/** Words on a named line that use "credit" in a sense that is not the currency. */
export const ALLOWLIST = [
  {
    file: "artifacts/overhype-me/src/components/SubscriptionPanel.tsx",
    words: /^Credit: $/,
    sense: "Stripe's proration credit in the plan-switch preview, a sum of money (plan A1)",
  },
  {
    file: "artifacts/api-server/src/lib/costLedger/inventory.ts",
    words: /net of fee credits/,
    sense: "Stripe's fee credits on its own invoice, a sum of money (the Stripe-credit sense, plan A1)",
  },
  {
    file: "artifacts/overhype-me/src/lib/voiceLines.ts",
    words: /the credit stays yours|deserve credit/,
    sense: "praise or attribution for what you wrote, as in \"credited to a former member\" (plan A1)",
  },
];

/** Text sent to an AI model, which nobody reads and whose words change what it does. `words` narrows it where a file holds both. */
export const MODEL_TEXT = [
  { file: "artifacts/api-server/src/lib/factEnrichmentConfig.ts" },
  { file: "artifacts/api-server/src/lib/imagePromptConfig.ts" },
  { file: "artifacts/api-server/src/lib/readingConfig.ts" },
  { file: "artifacts/api-server/src/lib/referenceResearchConfig.ts" },
  { file: "artifacts/api-server/src/lib/visualConceptsConfig.ts" },
  { file: "artifacts/api-server/src/lib/sourceImageAnalysis/tier3AiVisionFallback.ts", words: /for meme protagonist routing/ },
  { file: "artifacts/api-server/src/routes/ai.ts", words: /for whoever the meme is about/ },
  { file: "lib/api-zod/src/imagePromptGeneration.ts", words: /full meme captions/ },
];

/** Old names and words that record where or what something was, not what it is called now. */
const RECORDS = [
  { file: "artifacts/api-server/src/lib/settingsRegistry.ts", words: /A meme of \{name\} on overhype\.me/ }, // what an old migration moved
  { file: "artifacts/api-server/src/lib/storageKeys.ts", words: /^memes$/ }, // the prefix files stored before the rename are still under
];
/** Reads a database in the names of before the rename. */
const OLD_DATABASE_TOOL = "artifacts/api-server/src/lib/retirementLosses.ts";

/** A word text a person reads must not say, how closely it is read, and what to say instead. */
export const CURRENCY = {
  word: /\bcredits?\b/gi,
  /** A cheap test that a text could hold the word at all, before any parse or rewrite. */
  mention: /credit/i,
  bareKey: /^credits?$/,
  allow: ALLOWLIST,
  extraRoots: [],
  say: "say Hypium (Hy after a number)",
};
export const FINISHED_THING = {
  word: /\bmemes?\b/gi,
  mention: /meme/i,
  /** No code uses the bare word as a key, so a bare literal is text. */
  bareKey: null,
  allow: [...MODEL_TEXT.filter((m) => m.words), ...RECORDS],
  skip: new Set([...MODEL_TEXT.filter((m) => !m.words).map((m) => m.file), OLD_DATABASE_TOOL]),
  extraRoots: ["lib/db/src/privacyRetention.ts", "lib/db/src/retentionSchedule.ts"],
  say: 'say Overhype for the finished thing, or AI Image for the bare picture',
};
/** The last migration that may hold the Features screen's old labels: it reworded them. */
const LABELS_REWORDED = 255;

const JOINED = /[-_/.'${}]/;
const LOG_CALLEE = /^(?:logger|log|console|req\.log|res\.log|this\.log|baseLogger)(?:\.\w+)*$/;

/** The word by itself, with the punctuation a sentence may put round it: a noun in a map, a branch, a heading. */
const ALONE = /^["'(·]*memes?(?:['’]s)?[.,:;!?)"'…]*$/i;

function hits(text, vocab) {
  const out = [];
  for (const m of text.matchAll(vocab.word)) {
    // Read closely: only a text that is one name, joined to something, is a name.
    if (!vocab.bareKey) { if (/\s/.test(text.trim()) || ALONE.test(text.trim())) out.push(m[0]); continue; }
    const before = text[m.index - 1] ?? "";
    const after = text[m.index + m[0].length] ?? "";
    const next = text[m.index + m[0].length + 1] ?? "";
    // A full stop after the word ends a sentence unless a name follows it (`credits.total`).
    if (JOINED.test(before) || (JOINED.test(after) && (after !== "." || /\w/.test(next)))) continue;
    out.push(m[0]);
  }
  return out;
}

function allowed(rel, text, vocab) {
  let rest = text;
  for (const a of vocab.allow) if (a.file === rel) rest = rest.replace(new RegExp(a.words.source, "g"), "");
  return rest;
}

export function isExcluded(rel) {
  return EXCLUDED.some((e) => rel.startsWith(e.path));
}

/** The same skips as the other member-copy checks (check-member-error-text.mjs): tests, stories, demos. */
function isTestFile(rel) {
  return /\.(test|draft\.test|stories)\.(ts|tsx)$/.test(rel) || /\/(__tests__|__mocks__|__demo__)\//.test(rel);
}

function calleeText(call) {
  return call.expression.getText().replace(/\s+/g, "");
}

/** Whether a string literal's position makes it a key rather than text. */
function isKeyPosition(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isConditionalExpression(p)) return false;
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken) return false;
  if (ts.isJsxExpression(p) || ts.isTemplateSpan(p) || ts.isJsxAttribute(p)) return false;
  return true;
}

function inLogCall(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isCallExpression(n)) return LOG_CALLEE.test(calleeText(n));
    if (ts.isBlock(n) || ts.isSourceFile(n)) return false;
  }
  return false;
}

function inSqlTag(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isTaggedTemplateExpression(n)) return /(^|\.)sql(\.\w+)?$/.test(n.tag.getText());
    if (ts.isBlock(n) || ts.isSourceFile(n)) return false;
  }
  return false;
}

function isModuleSpecifier(node) {
  const p = node.parent;
  if (!p) return false;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p)) return true;
  if (ts.isCallExpression(p) && (p.expression.kind === ts.SyntaxKind.ImportKeyword || /^(require|vi\.mock|vi\.doMock|jest\.mock)$/.test(calleeText(p)))) return true;
  return ts.isLiteralTypeNode(p) && ts.isImportTypeNode(p.parent);
}

const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.JsxText,
]);

/** Violations in one TypeScript source: `{ line, word, text }`. */
export function scanSource(rel, raw, vocab = CURRENCY) {
  const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : rel.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const visit = (node) => {
    if (TEXT_KINDS.has(node.kind) && vocab.mention.test(node.getText(sf))) {
      const text = node.kind === ts.SyntaxKind.JsxText ? node.getText() : node.text;
      // A template's text meets its substitutions at `${` and `}`: a word against one is joined, as in a key.
      const open = node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail ? "}" : "";
      const close = node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? "${" : "";
      // Read closely, a template's part is prose when the template has a space anywhere.
      const template = open ? node.parent.parent : node.parent;
      const read = vocab.bareKey ? `${open}${text}${close}`
        : (open || close) && [template.head, ...template.templateSpans.map((t) => t.literal)].some((t) => /\s/.test(t.text)) ? ` ${text} .` : text;
      const words = hits(allowed(rel, read, vocab), vocab);
      // A template part with no space in it is a key or an address being built (`credits:${kind}:${id}`), not words.
      const templateKey = vocab.bareKey && (open || close) && !/\s/.test(text);
      const exactKey = vocab.bareKey && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && vocab.bareKey.test(node.text) && isKeyPosition(node);
      if (words.length && !exactKey && !templateKey && !isModuleSpecifier(node) && !inLogCall(node) && !inSqlTag(node)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        out.push({ line, word: words[0], text: text.trim().slice(0, 120) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Violations in one Markdown source: every prose line outside front matter and code. */
export function scanProse(rel, raw, vocab = CURRENCY) {
  const out = [];
  const lines = raw.split("\n");
  let i = 0;
  if (lines[0] === "---") { i = 1; while (i < lines.length && lines[i] !== "---") i++; i++; }
  let fenced = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    // A line that is only an HTML comment (a page's support category, a guard marker) is not read by anyone.
    if (fenced || !vocab.mention.test(line) || /^\s*<!--[^]*-->\s*$/.test(line)) continue;
    const prose = allowed(rel, line.replace(/`[^`]*`/g, "").replace(/\]\([^)]*\)/g, "]"), vocab);
    const words = hits(prose, vocab);
    if (words.length) out.push({ line: i + 1, word: words[0], text: line.trim().slice(0, 120) });
  }
  return out;
}

/** Violations in a page served as plain HTML: its words, scripts included (they write some), without its comments. */
export function scanHtml(rel, raw, vocab) {
  const text = raw.replace(/<!--[^]*?-->/g, (c) => c.replace(/[^\n]/g, ""));
  return text.split("\n").flatMap((line, i) => {
    const [word] = vocab.mention.test(line) ? hits(line.replace(/[<>]/g, " $& "), vocab) : [];
    return word ? [{ line: i + 1, word, text: line.trim().slice(0, 120) }] : [];
  });
}

/** Violations in a migration that writes the Features screen's labels: the words in its string literals, its comments left out. */
export function scanLabels(rel, raw, vocab) {
  if (!/feature_flags/.test(raw)) return [];
  return raw.split("\n").flatMap((line, i) => [...line.replace(/--.*$/, "").matchAll(/'((?:[^']|'')*)'/g)]
    .flatMap((m) => hits(m[1], vocab).slice(0, 1).map((word) => ({ line: i + 1, word, text: m[1].slice(0, 120) }))));
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p, out); } else out.push(p);
  }
  return out;
}

export function scanTree(root = REPO_ROOT, vocab = CURRENCY) {
  const violations = [];
  const rel = (p) => relative(root, p).split(sep).join("/");
  const closely = !vocab.bareKey;
  for (const r of [...CODE_ROOTS, ...vocab.extraRoots]) {
    for (const p of r.endsWith(".ts") ? [join(root, r)] : walk(join(root, r))) {
      const f = rel(p);
      if (vocab.skip?.has(f) || !/\.(ts|tsx)$/.test(f) || f.endsWith(".d.ts") || isTestFile(f) || isExcluded(f)) continue;
      const raw = readFileSync(p, "utf8");
      // Most files never mention the word: skip the parse for them.
      if (!vocab.mention.test(raw)) continue;
      for (const v of scanSource(f, raw, vocab)) violations.push({ file: f, ...v });
    }
  }
  const prose = [
    ...PROSE_ROOTS.flatMap((r) => walk(join(root, r))),
    ...readdirSync(join(root, "docs/manual")).map((n) => join(root, "docs/manual", n)),
  ].filter((p) => p.endsWith(".md") && (PROSE_ROOTS.some((r) => rel(p).startsWith(`${r}/`)) || PROSE_FILES_RE.test(rel(p)) || (closely && rel(p) === "docs/manual/README.md")));
  for (const p of prose) for (const v of scanProse(rel(p), readFileSync(p, "utf8"), vocab)) violations.push({ file: rel(p), ...v });
  if (closely) {
    for (const n of readdirSync(join(root, "artifacts/overhype-me/public")).filter((n) => n.endsWith(".html"))) {
      const p = join(root, "artifacts/overhype-me/public", n);
      for (const v of scanHtml(rel(p), readFileSync(p, "utf8"), vocab)) violations.push({ file: rel(p), ...v });
    }
    for (const n of readdirSync(join(root, "lib/db/migrations")).filter((n) => /^\d{4}_.*\.sql$/.test(n) && Number(n.slice(0, 4)) > LABELS_REWORDED)) {
      const p = join(root, "lib/db/migrations", n);
      for (const v of scanLabels(rel(p), readFileSync(p, "utf8"), vocab)) violations.push({ file: rel(p), ...v });
    }
  }
  return violations;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let wrong = 0;
  for (const vocab of [CURRENCY, FINISHED_THING]) {
    for (const v of scanTree(REPO_ROOT, vocab)) {
      wrong += 1;
      console.error(`${v.file}:${v.line}: "${v.word}" in text a person reads — ${vocab.say}: ${v.text}`);
    }
  }
  if (wrong) {
    console.error(`\ncheck-currency-word: ${wrong} place(s) say "credit" for the currency or "meme" for an Overhype. See scripts/check-currency-word.mjs for what counts and what is allowed.`);
    process.exit(1);
  }
  console.log("check-currency-word: no text a person reads calls the currency \"credit\" or an Overhype a \"meme\".");
}
