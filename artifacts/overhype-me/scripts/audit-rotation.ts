/**
 * The weekly audit's rotation (#1933, Phase 3; `docs/engineering/doc-currency.md`, step 2):
 * which three documents the next pass reads cold, drawn in turn from the four trees.
 *
 * `docs/doc-coverage/audit-rotation.json` keeps the position: for each tree, the
 * last document audited, and the tree the next pick comes from. A pick takes the
 * next tree in turn and, within it, the first document after its last one in
 * sorted order, wrapping round. The position moves only when a pass completes
 * (`--advance`), so an omitted week skips nothing; a document added since is
 * reached in its sorted place, and one removed is simply passed over.
 *
 * The trees: member help (`help/…`), admin help (`manual/…`), legal (the four
 * published pages) and the agent-facing docs (`ai-context/…`, `engineering/…`,
 * those coverage.json declares; excluded documents are out of scope).
 *
 * Usage:  pnpm --filter @workspace/overhype-me run docs:audit-next [-- --advance]
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isAgentDoc, readCoveredDocs, type Coverage } from "./doc-coverage";

export const TREES = ["agent", "member", "admin", "legal"] as const;
export type TreeName = (typeof TREES)[number];
export interface Rotation { next: TreeName; last: Record<TreeName, string | null>; passes: { date: string; audited: string[] }[] }

export const treeOf = (doc: string): TreeName | null =>
  isAgentDoc(doc) ? "agent" : doc.startsWith("help/") ? "member" : doc.startsWith("manual/") ? "admin" : doc.startsWith("legal/") ? "legal" : null;

/** The documents each tree holds now, sorted. */
export function treeDocs(docs: Iterable<string>, coverage: Coverage): Record<TreeName, string[]> {
  const out: Record<TreeName, string[]> = { agent: [], member: [], admin: [], legal: [] };
  const excluded = coverage.agent?.excluded ?? {};
  for (const d of docs) {
    const t = treeOf(d);
    if (t && !(t === "agent" && d in excluded)) out[t].push(d);
  }
  for (const t of TREES) out[t].sort();
  return out;
}

/** The next `n` documents and the rotation as it stands once they are read. */
export function pick(rotation: Rotation, trees: Record<TreeName, string[]>, n = 3): { docs: string[]; after: Rotation } {
  const after: Rotation = { next: rotation.next, last: { ...rotation.last }, passes: rotation.passes };
  const docs: string[] = [];
  let tree = TREES.indexOf(after.next);
  for (let guard = 0; docs.length < n && guard < n * TREES.length * 2; guard++) {
    const name = TREES[tree];
    const list = trees[name].filter((d) => !docs.includes(d));
    tree = (tree + 1) % TREES.length;
    if (!list.length) continue;
    const last = after.last[name];
    const nextDoc = list.find((d) => last === null || d > last) ?? list[0];
    docs.push(nextDoc);
    after.last[name] = nextDoc;
  }
  after.next = TREES[tree];
  return { docs, after };
}

const __dirname = dirname(fileURLToPath(import.meta.url));
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = process.env.DOC_COVERAGE_ROOT ?? resolve(__dirname, "..", "..", "..");
  const DIR = resolve(ROOT, "docs", "doc-coverage");
  const path = resolve(DIR, "audit-rotation.json");
  const coverage = JSON.parse(readFileSync(resolve(DIR, "coverage.json"), "utf8")) as Coverage;
  const rotation: Rotation = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { next: "agent", last: { agent: null, member: null, admin: null, legal: null }, passes: [] };
  const { docs, after } = pick(rotation, treeDocs(readCoveredDocs(ROOT).keys(), coverage));
  if (process.argv.includes("--advance")) {
    after.passes = [...rotation.passes, { date: new Date().toISOString().slice(0, 10), audited: docs }];
    writeFileSync(path, JSON.stringify(after, null, 2) + "\n");
    console.log(`docs:audit-next — rotation advanced past: ${docs.join(", ")}`);
  } else {
    console.log(`docs:audit-next — this pass reads, cold:\n${docs.map((d) => `  ${d}`).join("\n")}\nWhen the pass is complete, advance the rotation:  pnpm --filter @workspace/overhype-me run docs:audit-next -- --advance`);
  }
}
