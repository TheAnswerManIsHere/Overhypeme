#!/usr/bin/env node
/**
 * Nothing opens a new tab or window in member code (Phase 17, increment 4;
 * docs/plans/PLAN_PHASE17_UX_POLISH.md; decisions.md, 2026-12-10, the in-app rule).
 * ────────────────────────────────────────────────────────────────────────────
 * A member stays inside the product, as they will in the installed phone app:
 * a picture, a detail or a choice opens in a modal or a sheet, never a new
 * browser tab. The one exception is a step that must leave the product — an
 * outside payment page, a sign-in provider, a share target, another site —
 * and each such exit is named below, line by line, with why it may leave and
 * how it says so. Anything else that opens a tab or a window fails the build.
 *
 * What it catches: `target="_blank"` (and `target={"_blank"}`, `target='_blank'`)
 * and every `window.open(`. Admin screens are outside the rule (the plan's scope).
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND_SRC = "artifacts/overhype-me/src";

/** Paths outside the rule. */
export const EXCLUDED = [
  { path: "artifacts/overhype-me/src/pages/admin/", reason: "admin screens (out of scope by the plan)" },
  { path: "artifacts/overhype-me/src/components/admin/", reason: "admin components" },
  { path: "artifacts/overhype-me/src/generated/", reason: "generated code" },
];

/** The permitted exits: each leaves the product on purpose and says so. Matched against the line's raw text. */
export const EXITS = [
  {
    file: "artifacts/overhype-me/src/components/StripeLink.tsx",
    pattern: /target="_blank"/,
    reason: "a payment record in Stripe, outside the product; its title says \"in Stripe\" and it carries the leaving icon",
  },
  {
    file: "artifacts/overhype-me/src/components/SubscriptionInfo.tsx",
    pattern: /target="_blank"/,
    reason: "a payment receipt, served by Stripe; its label says it opens Stripe",
  },
  {
    file: "artifacts/overhype-me/src/components/share/ShareOptions.tsx",
    pattern: /window\.open\(url, "_blank"/,
    reason: "a share target (another site's share page), opened by the member's own Share choice",
  },
  {
    file: "artifacts/overhype-me/src/components/help/MemberHelpPanel.tsx",
    pattern: /target="_blank"/,
    reason: "the recovery when help's own code failed to download: a fresh tab is the one way that always works, and it leaves a typed draft on this page alone (review round 1, Codex 4805508708); the link says \"Open help in a new tab\"",
  },
  {
    file: "artifacts/overhype-me/src/pages/Login.tsx",
    pattern: /window\.open\($/,
    reason: "the Google or Apple sign-in window on a desktop; the button names the provider",
  },
  {
    file: "artifacts/overhype-me/src/components/account/SignInAgainDialog.tsx",
    pattern: /window\.open\(reSignInUrl\(/,
    reason: "the Sign in again dialog's Google or Apple sign-in window to confirm it's you (changing your email, connecting a sign-in method); the control names the provider",
  },
];

export const SHAPES = [
  { pattern: /\btarget\s*=\s*(?:\{\s*)?["'`]_blank["'`]/g, hint: "opens a new tab — keep the member in the product: an in-app link, or a modal or sheet" },
  { pattern: /\bwindow\s*\.\s*open\s*\(/g, hint: "opens a new window — keep the member in the product: an in-app link, or a modal or sheet" },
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
  const strippedLines = stripped.split("\n");
  const rawLines = raw.split("\n");
  const exits = EXITS.filter((x) => x.file === rel);
  const out = [];
  strippedLines.forEach((text, i) => {
    for (const { pattern, hint } of SHAPES) {
      const re = new RegExp(pattern.source, pattern.flags);
      if (re.test(text) && !exits.some((x) => x.pattern.test(rawLines[i] ?? ""))) out.push({ file: rel, line: i + 1, message: hint });
    }
  });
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
    console.error("[check-no-new-tab] FAILED\n");
    for (const v of violations) console.error(`  ${v.file}:${v.line}\n    ${v.message}\n`);
    console.error(
      "A member stays inside the product: nothing opens a new tab or window except a permitted exit\n" +
        "(payment, a sign-in provider, a share target, another site), each named in scripts/check-no-new-tab.mjs\n" +
        "with how it says it is leaving. See docs/plans/PLAN_PHASE17_UX_POLISH.md, increment 4.\n",
    );
    process.exit(1);
  }
  console.log(`[check-no-new-tab] OK: ${files} files checked, ${EXITS.length} permitted exit(s), ${EXCLUDED.length} excluded path(s).`);
}
