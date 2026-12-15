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

const WORD = /\bcredits?\b/gi;
/** A cheap test that a text could hold the word at all, before any parse or rewrite. */
const MENTION = /credit/i;
const JOINED = /[-_/.'${}]/;
const LOG_CALLEE = /^(?:logger|log|console|req\.log|res\.log|this\.log|baseLogger)(?:\.\w+)*$/;

function hits(text) {
  const out = [];
  for (const m of text.matchAll(WORD)) {
    const before = text[m.index - 1] ?? "";
    const after = text[m.index + m[0].length] ?? "";
    const next = text[m.index + m[0].length + 1] ?? "";
    // A full stop after the word ends a sentence unless a name follows it (`credits.total`).
    if (JOINED.test(before) || (JOINED.test(after) && (after !== "." || /\w/.test(next)))) continue;
    out.push(m[0]);
  }
  return out;
}

const ALLOWED_WORDS = ALLOWLIST.map((a) => ({ file: a.file, re: new RegExp(a.words.source, "g") }));

function allowed(rel, text) {
  let rest = text;
  for (const a of ALLOWED_WORDS) if (a.file === rel) rest = rest.replace(a.re, "");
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
export function scanSource(rel, raw) {
  const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : rel.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const visit = (node) => {
    if (TEXT_KINDS.has(node.kind) && MENTION.test(node.getText(sf))) {
      const text = node.kind === ts.SyntaxKind.JsxText ? node.getText() : node.text;
      // A template's text meets its substitutions at `${` and `}`: a word against one is joined, as in a key.
      const open = node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail ? "}" : "";
      const close = node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle ? "${" : "";
      const words = hits(allowed(rel, `${open}${text}${close}`));
      // A template part with no space in it is a key or an address being built (`credits:${kind}:${id}`), not words.
      const templateKey = (open || close) && !/\s/.test(text);
      const exactKey = (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /^credits?$/.test(node.text) && isKeyPosition(node);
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
export function scanProse(rel, raw) {
  const out = [];
  const lines = raw.split("\n");
  let i = 0;
  if (lines[0] === "---") { i = 1; while (i < lines.length && lines[i] !== "---") i++; i++; }
  let fenced = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    // A line that is only an HTML comment (a page's support category, a guard marker) is not read by anyone.
    if (fenced || !MENTION.test(line) || /^\s*<!--[^]*-->\s*$/.test(line)) continue;
    const prose = allowed(rel, line.replace(/`[^`]*`/g, "").replace(/\]\([^)]*\)/g, "]"));
    const words = hits(prose);
    if (words.length) out.push({ line: i + 1, word: words[0], text: line.trim().slice(0, 120) });
  }
  return out;
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p, out); } else out.push(p);
  }
  return out;
}

export function scanTree(root = REPO_ROOT) {
  const violations = [];
  const rel = (p) => relative(root, p).split(sep).join("/");
  for (const r of CODE_ROOTS) {
    for (const p of walk(join(root, r))) {
      const f = rel(p);
      if (!/\.(ts|tsx)$/.test(f) || f.endsWith(".d.ts") || isTestFile(f) || isExcluded(f)) continue;
      const raw = readFileSync(p, "utf8");
      // Most files never mention the word: skip the parse for them.
      if (!MENTION.test(raw)) continue;
      for (const v of scanSource(f, raw)) violations.push({ file: f, ...v });
    }
  }
  const prose = [
    ...PROSE_ROOTS.flatMap((r) => walk(join(root, r))),
    ...readdirSync(join(root, "docs/manual")).map((n) => join(root, "docs/manual", n)),
  ].filter((p) => p.endsWith(".md") && (PROSE_ROOTS.some((r) => rel(p).startsWith(`${r}/`)) || PROSE_FILES_RE.test(rel(p))));
  for (const p of prose) for (const v of scanProse(rel(p), readFileSync(p, "utf8"))) violations.push({ file: rel(p), ...v });
  return violations;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const violations = scanTree();
  if (violations.length) {
    for (const v of violations) console.error(`${v.file}:${v.line}: "${v.word}" in text a person reads — say Hypium (Hy after a number): ${v.text}`);
    console.error(`\ncheck-currency-word: ${violations.length} place(s) still call the currency "credit". See scripts/check-currency-word.mjs for what counts and the allowlist.`);
    process.exit(1);
  }
  console.log("check-currency-word: no text a person reads calls the currency \"credit\".");
}
