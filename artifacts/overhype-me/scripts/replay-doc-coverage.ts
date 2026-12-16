/**
 * Replay the current coverage declarations over past merged pull requests:
 * for each squash commit named, which sections would `check:doc-coverage` have
 * asked that pull request to confirm (#1933, Phase 2, *Granularity is
 * measured*). A section is asked for when its own text or any declared source
 * differs between the commit's parent and the commit, as `docs:confirm` would
 * fingerprint them; a section that exists on one side only is asked for too.
 * Reads git only; writes nothing.
 *
 * Usage:  pnpm --filter @workspace/overhype-me exec tsx scripts/replay-doc-coverage.ts <sha>… [--json]
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { LEGAL_PAGES, allSections, fingerprint, type Coverage, type Reader } from "./doc-coverage";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..", "..");
const coverage = JSON.parse(readFileSync(resolve(ROOT, "docs", "doc-coverage", "coverage.json"), "utf8")) as Coverage;

const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

function readerAt(commit: string): Reader {
  const cache = new Map<string, string | null>();
  return (path) => {
    if (!cache.has(path)) {
      try { cache.set(path, git("show", `${commit}:${path}`)); } catch { cache.set(path, null); }
    }
    return cache.get(path)!;
  };
}

function docsAt(commit: string, read: Reader): Map<string, string> {
  const docs = new Map<string, string>();
  const list = (dir: string) => git("ls-tree", "--name-only", `${commit}:${dir}`).split("\n").filter((f) => f.endsWith(".md"));
  const add = (dir: string, prefix: string, keep: (f: string) => boolean) => {
    let files: string[] = [];
    try { files = list(dir); } catch { return; }
    for (const f of files.sort()) if (keep(f)) { const t = read(`${dir}/${f}`); if (t !== null) docs.set(`${prefix}/${f}`, t); }
  };
  add("docs/manual/help", "help", () => true);
  add("docs/manual", "manual", () => true);
  add("docs/legal", "legal", (f) => LEGAL_PAGES.includes(f));
  return docs;
}

function fingerprints(commit: string): Map<string, string> {
  const read = readerAt(commit);
  const out = new Map<string, string>();
  for (const s of allSections(docsAt(commit, read), coverage)) {
    const decl = coverage.sections[s.key];
    if (!decl) { out.set(s.key, `undeclared:${s.text}`); continue; }
    const { entry, problems } = fingerprint(ROOT, s, decl, read);
    // A source missing on one side and present on the other is a change; missing on both is none.
    out.set(s.key, JSON.stringify({ text: entry.text, sources: entry.sources, missing: problems.sort() }));
  }
  return out;
}

export interface Replayed { commit: string; asked: { key: string; why: string[] }[] }

export function replay(commit: string): Replayed {
  const before = fingerprints(`${commit}^`);
  const after = fingerprints(commit);
  const asked: { key: string; why: string[] }[] = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key);
    const b = after.get(key);
    if (a === b) continue;
    if (a === undefined || b === undefined) { asked.push({ key, why: [a === undefined ? "section added" : "section removed"] }); continue; }
    const why: string[] = [];
    if (a.startsWith("undeclared:") || b.startsWith("undeclared:")) why.push("the section's own text");
    else {
      const pa = JSON.parse(a), pb = JSON.parse(b);
      if (pa.text !== pb.text) why.push("the section's own text");
      for (const src of new Set([...Object.keys(pa.sources), ...Object.keys(pb.sources)])) if (pa.sources[src] !== pb.sources[src]) why.push(src);
    }
    asked.push({ key, why });
  }
  return { commit, asked: asked.sort((x, y) => x.key.localeCompare(y.key)) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const shas = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const results = shas.map(replay);
  if (process.argv.includes("--json")) console.log(JSON.stringify(results, null, 2));
  else for (const r of results) {
    console.log(`${r.commit.slice(0, 7)}  ${r.asked.length} section(s)`);
    for (const a of r.asked) console.log(`    ${a.key}  ← ${a.why.join("; ")}`);
  }
}
