#!/usr/bin/env node
/**
 * Browser tests route by pattern, never by function (Issue #1863).
 * ────────────────────────────────────────────────────────────────────────────
 * `page.route(predicate, …)` with a function cannot be handed to the browser,
 * so Playwright intercepts every request the page makes (every dev-server
 * module included) and asks Node whether each one matches. On a builder page
 * that is hundreds of intercepted requests, and under that load WebKit's
 * network process can crash: the page never finishes loading, and the
 * rendering check reads a 45-second timeout on a page that is not slow.
 * A string glob or a RegExp is matched in the browser, so only the requests
 * it names are intercepted. `pathIs(path)` in
 * artifacts/overhype-me/e2e/helpers/apiStubs.ts is the pattern for "this exact
 * path"; for anything else, write the RegExp.
 *
 * What it catches: a `.route(` call whose first
 * argument is an arrow function or a `function` expression, on a page or a
 * context, anywhere under the browser-test folder.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const E2E_DIR = "artifacts/overhype-me/e2e";

/** `.route(` then, after optional spaces, a function: `(url) =>`, `url =>`, `async (…) =>` or `function`. */
export const PREDICATE_ROUTE = /\.route\(\s*(?:async\s+)?(?:\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>|function\b)/g;

const HINT = "routes by a function, which intercepts every request the page makes — use a RegExp or glob (pathIs(path) for one exact path)";

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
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

/** Violations in one file's source. `rel` is its repository-relative path. */
export function scanSource(rel, raw) {
  const stripped = stripComments(raw);
  const out = [];
  for (const m of stripped.matchAll(new RegExp(PREDICATE_ROUTE.source, PREDICATE_ROUTE.flags))) {
    const line = stripped.slice(0, m.index).split("\n").length;
    out.push({ file: rel, line, message: HINT });
  }
  return out;
}

export function scanTree(root = REPO_ROOT) {
  const files = walk(join(root, E2E_DIR));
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
    console.error("[check-route-patterns] FAILED\n");
    for (const v of violations) console.error(`  ${v.file}:${v.line}\n    ${v.message}\n`);
    console.error("Route by pattern so the browser intercepts only what the test stubs. See scripts/check-route-patterns.mjs (Issue #1863).\n");
    process.exit(1);
  }
  console.log(`[check-route-patterns] OK: ${files} files checked.`);
}
