/**
 * Check every name help tells a reader to find against the control that renders
 * it: member help (#1933, Phase 1b) and the admin Manual's chapters and README
 * (Phase 1c). The rules are `doc-anchors.ts`'s; the entries are
 * `docs/doc-coverage/anchors.json`.
 *
 * Usage:  pnpm --filter @workspace/overhype-me run check:doc-anchors
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AppModel, checkAnchors, readDocs, type Manifest } from "./doc-anchors";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..", "..");
const SRC = resolve(__dirname, "..", "src");
const MANIFEST = resolve(ROOT, "docs", "doc-coverage", "anchors.json");

const model = new AppModel({ srcDir: SRC, appFile: resolve(SRC, "App.tsx"), tsconfig: resolve(__dirname, "..", "tsconfig.json") });
const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
// Member help is keyed `help/<page>.md`; the admin Manual (chapters and README) `manual/<file>.md`.
const docs = new Map([...readDocs(resolve(ROOT, "docs", "manual", "help"), "help"), ...readDocs(resolve(ROOT, "docs", "manual"), "manual")]);
const problems = checkAnchors({ model, docs, manifest, repoRoot: ROOT });

if (problems.length) {
  console.error(`\n✗ ${problems.length} help instruction(s) no longer match the screen they name:\n`);
  for (const p of problems) console.error(`  ${p.where}\n      ${p.message}\n`);
  console.error("Update help to what the screen now says, or the entry in docs/doc-coverage/anchors.json after checking the screen.\n");
  process.exit(1);
}
console.log(`check:doc-anchors — ${manifest.entries.length} help instruction(s) match their screens.`);
