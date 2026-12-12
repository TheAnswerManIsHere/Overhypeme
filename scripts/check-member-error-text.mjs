#!/usr/bin/env node
/**
 * No raw error reaches a member (Phase 17, increment 1; docs/plans/PLAN_PHASE17_UX_POLISH.md).
 * ────────────────────────────────────────────────────────────────────────────
 * The words a member reads when something fails come from one place,
 * `artifacts/overhype-me/src/lib/failure-copy.ts`: a table keyed by what a
 * machine can tell apart (no connection, the status class, a `code`), plus the
 * one declared member-facing field, `memberMessage`. Text taken from a response
 * body's `error`/`message`, an exception's message or a stringified exception
 * is never rendered, toasted or alerted; and member code opens no native
 * `alert`/`confirm`/`prompt` box, which is raw in presentation and leaves the app.
 *
 * THIS IS A DETECTOR FOR THE SHAPES A DEVELOPER WRITES BY HABIT, NOT A PROOF.
 * The class (any text derived from a response or an exception reaching the
 * screen) has no complete textual signature. What it catches:
 *   - `.error` / `.message` read off a name that conventionally holds a
 *     response body or an exception (`data`, `body`, `res`, `err`, `e`, …),
 *     including `(x as Error).message`, or destructured out of one;
 *   - `String(err)` and `${err}` on such a name;
 *   - a native `alert(`, `confirm(` or `prompt(` call.
 * The defence is architectural: `failureCopy(err, { fallback })` is the easy
 * path, and the tests drive real failure conditions through the surfaces.
 *
 * Excluded by path: admin screens, and the member-tree files only an admin
 * ever sees (each named below with why). A legitimate non-error read is named
 * line by line in ALLOWLIST, never by file.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND_SRC = "artifacts/overhype-me/src";

/** Paths outside the rule: admin, and files only an admin ever sees. */
export const EXCLUDED = [
  { path: "artifacts/overhype-me/src/pages/admin/", reason: "admin screens (out of scope by the plan)" },
  { path: "artifacts/overhype-me/src/components/admin/", reason: "admin components" },
  { path: "artifacts/overhype-me/src/components/supportViewing/", reason: "the bar shown only while an admin views as a member" },
  { path: "artifacts/overhype-me/src/lib/supportViewing.ts", reason: "an admin's sign-in-as-member credential" },
  { path: "artifacts/overhype-me/src/lib/supportViewingState.ts", reason: "an admin's sign-in-as-member state" },
  { path: "artifacts/overhype-me/src/lib/adminTakedown.ts", reason: "imported only by admin screens (member sheet, trace)" },
  { path: "artifacts/overhype-me/src/components/facts/example-mask/FaceMaskEditor.tsx", reason: "imported only by the admin gags panel" },
  { path: "artifacts/overhype-me/src/components/ui/SpendHistory.tsx", reason: "imported only by the admin member sheet's billing tab" },
  { path: "artifacts/overhype-me/src/components/profile/AdminNotificationsCard.tsx", reason: "rendered on Profile only for a real admin" },
  { path: "artifacts/overhype-me/src/lib/failure-copy.ts", reason: "the one module allowed to read a failure" },
  { path: "artifacts/overhype-me/src/generated/", reason: "generated code" },
];

/** Per-line exceptions: the read is not of a response or exception. Matched against the line's raw text. */
export const ALLOWLIST = [
  {
    file: "artifacts/overhype-me/src/components/ui/field.tsx",
    pattern: /errors\[0\]\.message|error\?\.message && <li key=\{index\}>\{error\.message\}/,
    reason: "form validation messages, written by the client's own schemas (vendored shadcn field)",
  },
  {
    file: "artifacts/overhype-me/src/components/ui/form.tsx",
    pattern: /String\(error\?\.message \?\? ""\)/,
    reason: "form validation messages, written by the client's own schemas (vendored shadcn form)",
  },
  {
    file: "artifacts/overhype-me/src/components/facts/example-mask/MaskedExample.tsx",
    pattern: /Sentry\.captureMessage/,
    reason: "sent to Sentry for the team, never shown",
  },
];

const HOLDERS = "e|err|error|ex|exc|exception|caught|cause|failure|errBody|body|data|json|payload|res|resp|response|parsed|b|d|j";

export const SHAPES = [
  {
    pattern: new RegExp(`(?<![\\w$])(?:${HOLDERS})\\??\\.(?:error|message|detail|error_description)\\b`, "g"),
    hint: "reads .error/.message off a response body or exception — use failureCopy(err, { fallback }) from @/lib/failure-copy",
  },
  {
    pattern: new RegExp(`\\{[^{}]*\\b(?:error|message)\\b[^{}]*\\}\\s*=\\s*(?:await\\s+)?\\(?\\s*(?:${HOLDERS})\\b`, "g"),
    hint: "destructures error/message out of a response body or exception — use failureCopy(err, { fallback }) from @/lib/failure-copy",
  },
  {
    pattern: /\bas\s+[A-Za-z]*Error\s*\)\??\.message\b/g,
    hint: "reads an exception's message — use failureCopy(err, { fallback }) from @/lib/failure-copy",
  },
  {
    pattern: new RegExp(`\\bString\\(\\s*(?:${HOLDERS})\\s*\\)|\\$\\{\\s*(?:e|err|error|ex|exception|caught)\\s*\\}`, "g"),
    hint: "stringifies an exception or body — use failureCopy(err, { fallback }) from @/lib/failure-copy",
  },
  {
    pattern: /(?<![\w$.]|function\s)(?:alert|confirm|prompt)\s*\(|\bwindow\s*\.\s*(?:alert|confirm|prompt)\s*\(/g,
    hint: "a native alert/confirm/prompt box — use an in-app dialog or toast",
  },
];

const SKIP_DIRS = new Set(["node_modules", "__tests__", "__demo__"]);
const SKIP_FILE = /\.(test|draft\.test|stories)\.(ts|tsx)$/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts") && !SKIP_FILE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Blanks comments, keeping newlines so line numbers hold. */
export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ""))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

export function isExcluded(rel) {
  return EXCLUDED.some((x) => (x.path.endsWith("/") ? rel.startsWith(x.path) : rel === x.path));
}

/** Violations in one file's source. `rel` is its repository-relative path. */
export function scanSource(rel, raw) {
  if (isExcluded(rel)) return [];
  const stripped = stripComments(raw);
  const rawLines = raw.split("\n");
  // Line starts, once per file, so each match's line is a binary search, not a re-split of the prefix.
  const starts = [0];
  for (let i = stripped.indexOf("\n"); i !== -1; i = stripped.indexOf("\n", i + 1)) starts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= index) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
  const allow = ALLOWLIST.filter((a) => a.file === rel);
  const out = [];
  for (const { pattern, hint } of SHAPES) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m;
    while ((m = re.exec(stripped)) !== null) {
      const line = lineOf(m.index);
      if (!allow.some((a) => a.pattern.test(rawLines[line - 1] ?? ""))) out.push({ file: rel, line, message: hint });
      if (re.lastIndex === m.index) re.lastIndex++;
    }
  }
  return out;
}

export function scanTree(root = REPO_ROOT) {
  const files = walk(join(root, FRONTEND_SRC));
  const violations = [];
  for (const file of files) {
    const rel = relative(root, file).split(sep).join("/");
    violations.push(...scanSource(rel, readFileSync(file, "utf8")));
  }
  return { files: files.length, violations };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, violations } = scanTree();
  if (violations.length > 0) {
    console.error("[check-member-error-text] FAILED\n");
    for (const v of violations) console.error(`  ${v.file}:${v.line}\n    ${v.message}\n`);
    console.error(
      "A member never reads a server's, network's or exception's own text. Words for a failure come from\n" +
        "artifacts/overhype-me/src/lib/failure-copy.ts. See docs/plans/PLAN_PHASE17_UX_POLISH.md, increment 1.\n",
    );
    process.exit(1);
  }
  console.log(`[check-member-error-text] OK: ${files} files checked, ${ALLOWLIST.length} declared exception(s), ${EXCLUDED.length} excluded path(s).`);
}
