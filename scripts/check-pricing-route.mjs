#!/usr/bin/env node
/**
 * A Pricing or checkout address is written in one place in member code
 * (docs/plans/PLAN_UPGRADE_RETURN.md; decisions.md, 2026-12-22: an upgrade
 * never costs a member their place or their work).
 * ────────────────────────────────────────────────────────────────────────────
 * Every way in carries the page the member is on, so buying, or not buying,
 * ends back there. `lib/pricingRoute.ts` builds those addresses; one typed by
 * hand would carry nothing and strand the member on Profile or Pricing, with
 * no test to notice. So a string that begins with `/pricing` or `/checkout`
 * fails the build anywhere else, whatever it is used for: a link, a router
 * call, a full-page call, a template string, or a base address with the path
 * added to it.
 *
 * Generated help is Markdown and keeps its plain link; `MemberHelpView` sends
 * it through the module as it is pressed. An API path (`/api/stripe/checkout`)
 * and an import path do not begin that way and are not matched.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND_SRC = "artifacts/overhype-me/src";

/** Files where the address is written, each with why. */
export const EXCLUDED = [
  { path: "artifacts/overhype-me/src/lib/pricingRoute.ts", reason: "the one place the addresses are built" },
  { path: "artifacts/overhype-me/src/generated/", reason: "generated help: MemberHelpView sends its Pricing link through the module" },
  { path: "artifacts/overhype-me/src/pages/admin/", reason: "admin screens (out of scope by the plan)" },
  { path: "artifacts/overhype-me/src/components/admin/", reason: "admin components" },
];

/** Single lines that name the path without sending anyone there. */
export const DECLARATIONS = [
  { file: "artifacts/overhype-me/src/App.tsx", pattern: /<Route path="\/(?:pricing|checkout)" component=/, reason: "the two routes themselves, which other checks read as text" },
];

export const SHAPES = [
  // "/pricing", '/pricing#credits', `/checkout?${…}`, "/pricing/": the path itself, never a longer word.
  /["'`]\/(?:pricing|checkout)(?=["'`?#/]|\$\{)/,
  // `${BASE_URL}pricing`, `${base}/checkout?…`: a base with the path added.
  /\$\{[^}]*\}\/?(?:pricing|checkout)(?=["'`?#/]|\$\{)/,
  // BASE_URL + "pricing"
  /\+\s*["'`](?:pricing|checkout)(?=["'`?#/])/,
];

const HINT = "writes a Pricing or checkout address by hand — use PricingLink, useGoToPricing, pricingHrefHere or checkoutHref, so the member comes back to this page";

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
  return stripComments(raw).split("\n").flatMap((text, i) =>
    (SHAPES.some((shape) => shape.test(text)) && !DECLARATIONS.some((d) => d.file === rel && d.pattern.test(text)) ? [{ file: rel, line: i + 1, message: HINT }] : []));
}

export function scanTree(root = REPO_ROOT) {
  const files = walk(join(root, FRONTEND_SRC));
  return {
    files: files.length,
    violations: files.flatMap((file) => scanSource(relative(root, file).split(sep).join("/"), readFileSync(file, "utf8"))),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, violations } = scanTree();
  if (violations.length > 0) {
    console.error("[check-pricing-route] FAILED\n");
    for (const v of violations) console.error(`  ${v.file}:${v.line}\n    ${v.message}\n`);
    console.error("Addresses are built in artifacts/overhype-me/src/lib/pricingRoute.ts. See docs/plans/PLAN_UPGRADE_RETURN.md.\n");
    process.exit(1);
  }
  console.log(`[check-pricing-route] OK: ${files} files checked, ${EXCLUDED.length} excluded path(s), ${DECLARATIONS.length} route declaration(s).`);
}
