#!/usr/bin/env node
/**
 * Every area that scrolls is made by one component, which shows a fade and an
 * arrow wherever there is more (David, walk item W15, 2026-12-22: "a universal
 * 'obviously scrollable' rule in CI"; docs/plans/PLAN_MAKING_PAGES.md).
 * ────────────────────────────────────────────────────────────────────────────
 * A phone hides scrollbars, so an area made to scroll by hand gives no sign
 * that it does, and no test would notice. So a scrolling style fails the build
 * anywhere but in `components/ui/Scroller.tsx`, on member and admin screens
 * alike: a utility class, with any variant (`md:overflow-x-auto`,
 * `[&_pre]:overflow-auto`) or written out (`[overflow:auto]`), an inline or
 * script-set style, and a stylesheet rule. Hiding one axis alone fails too:
 * the browser then scrolls the other.
 *
 * It reads what is written, not what scrolls. The browser sweep
 * (artifacts/overhype-me/e2e/scrollCues.spec.ts) reads the screens themselves.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND = "artifacts/overhype-me";
export const OWNER = `${FRONTEND}/src/components/ui/Scroller.tsx`;

/** Single lines that scroll by design, each with why. */
export const DECLARATIONS = [
  { file: `${FRONTEND}/src/components/admin/AdminLayout.tsx`, pattern: /data-page-scroll=""/, reason: "the admin page's own scroll: its shell is fixed to the screen and this pane fills it" },
];

const SCROLLS = "(?:auto|scroll|overlay)";
export const SHAPES = [
  // overflow-auto, md:overflow-x-scroll, [&_pre]:overflow-y-auto, !overflow-auto
  new RegExp(`(?<![\\w-])overflow-(?:[xy]-)?${SCROLLS}(?![\\w-])`),
  // [overflow:auto], [overflow-x:scroll]; overflow-y: auto; in a stylesheet or a style string
  new RegExp(`overflow(?:-[xy]|-inline|-block)?\\s*:\\s*["'\`]?(?:hidden\\s+|visible\\s+)?${SCROLLS}\\b`),
  // style={{ overflowY: "auto" }}, el.style.overflow = "scroll", setProperty("overflow-x", "auto")
  new RegExp(`overflow(?:[XY]|Inline|Block)?\\s*(?::|=(?!=))\\s*[^,;}\\n]*["'\`]${SCROLLS}["'\`]`),
  new RegExp(`["'\`]overflow(?:-[xy])?["'\`]\\s*,\\s*["'\`]${SCROLLS}`),
  // overflow-x-hidden without its other axis: the browser makes the other one scroll
  /(?<![\w-])overflow-[xy]-hidden(?![\w-])/,
  /overflow[XY]\s*(?::|=(?!=))\s*["'`]hidden/,
  /overflow-[xy]\s*:\s*hidden/,
];

const HINT = "makes an area scroll by hand — use Scroller (components/ui/Scroller.tsx), or `scrolls` on a dialog, so it shows there is more. To cut content off, use overflow-hidden or overflow-x-clip.";

const SKIP_DIRS = new Set(["node_modules", "__tests__", "__demo__", "generated"]);
const SKIP_FILE = /\.(test|draft\.test|stories)\.(ts|tsx)$/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, out);
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name) && !entry.name.endsWith(".d.ts") && !SKIP_FILE.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Blanks comments, keeping newlines so line numbers hold. */
export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (block) => block.replace(/[^\n]/g, ""))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Violations in one file's source. `rel` is its repository-relative path. */
export function scanSource(rel, raw) {
  if (rel === OWNER) return [];
  return stripComments(raw).split("\n").flatMap((text, i) =>
    (SHAPES.some((shape) => shape.test(text)) && !DECLARATIONS.some((d) => d.file === rel && d.pattern.test(text)) ? [{ file: rel, line: i + 1, message: HINT }] : []));
}

export function scanTree(root = REPO_ROOT) {
  const files = [...walk(join(root, FRONTEND, "src")), ...walk(join(root, FRONTEND, "public")), join(root, FRONTEND, "index.html")];
  return {
    files: files.length,
    violations: files.flatMap((file) => scanSource(relative(root, file).split(sep).join("/"), readFileSync(file, "utf8"))),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, violations } = scanTree();
  if (violations.length > 0) {
    console.error("[check-scroll-areas] FAILED\n");
    for (const v of violations) console.error(`  ${v.file}:${v.line}\n    ${v.message}\n`);
    process.exit(1);
  }
  console.log(`[check-scroll-areas] OK: ${files} files checked, ${DECLARATIONS.length} named exception(s).`);
}
