#!/usr/bin/env node
/**
 * Every `actions/setup-node` step in a workflow must survive the root
 * package.json naming a pnpm `packageManager` (#1376).
 * ────────────────────────────────────────────────────────────────────────────
 * setup-node (v5 and later) turns dependency caching on by itself when
 * package.json names a `packageManager`, and then fails with "Unable to locate
 * executable file: pnpm" in any job that has not installed pnpm. On
 * 2026-11-30 that stopped the review gate posting on every pull request, and
 * no pull request's own CI could show it, because the gate reads `main`.
 *
 * So a setup-node step passes only when it either
 *   1. sets `package-manager-cache: false` in its `with:` block, or
 *   2. follows a `pnpm/action-setup` step in the same job.
 * Failures name the workflow file and line.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOWS = join(ROOT, ".github", "workflows");

/** The 1-based line numbers of setup-node steps in `text` that would fail on a pnpm `packageManager` pin. */
export function unsafeSetupNodeLines(text) {
  const lines = text.split("\n");
  const indentOf = (l) => l.length - l.trimStart().length;
  const bad = [];
  let jobsIndent = null; // indent of the `jobs:` key
  let jobHasPnpm = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^jobs:\s*$/.test(line)) { jobsIndent = 0; continue; }
    // A job key: one level under `jobs:` (any indent deeper than 0, ending in a colon, nothing after it).
    if (jobsIndent !== null && indentOf(line) > 0 && indentOf(line) <= 4 && /^[A-Za-z0-9_-]+:\s*$/.test(trimmed)) {
      jobHasPnpm = false;
      continue;
    }
    if (/uses:\s*pnpm\/action-setup@/.test(trimmed)) { jobHasPnpm = true; continue; }
    if (!/uses:\s*actions\/setup-node@/.test(trimmed)) continue;
    if (jobHasPnpm) continue;
    // The step's own lines: until the next step (`- ` at the step's dash indent or shallower) or a shallower key.
    const stepIndent = trimmed.startsWith("- ") ? indentOf(line) : indentOf(line) - 2;
    let cacheOff = false;
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (!next.trim() || next.trim().startsWith("#")) continue;
      if (indentOf(next) <= stepIndent) break;
      if (/^package-manager-cache:\s*false\b/.test(next.trim())) cacheOff = true;
    }
    if (!cacheOff) bad.push(i + 1);
  }
  return bad;
}

function main() {
  const failures = [];
  for (const name of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const file = join(".github", "workflows", name);
    for (const line of unsafeSetupNodeLines(readFileSync(join(ROOT, file), "utf8"))) failures.push(`${file}:${line}`);
  }
  if (failures.length) {
    console.error("setup-node steps that fail once package.json pins pnpm (set `package-manager-cache: false`, or install pnpm first in the same job; #1376):");
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log("✓ setup-node: every step either installs pnpm first or turns its package cache off.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
