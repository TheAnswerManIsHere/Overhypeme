/**
 * Replay the current coverage declarations over past merged pull requests:
 * for each squash commit named, which sections would `check:doc-coverage` have
 * asked that pull request to confirm (#1933, Phase 2, *Granularity is
 * measured*). A section is asked for when its own text or any declared source
 * differs between the commit's parent and the commit, as `docs:confirm` would
 * fingerprint them; a section that exists on one side only is asked for too.
 * Agent-facing documents (Phase 3) are replayed the same way; their lines
 * are the worklist items the commit would have added. Reads git only; writes
 * nothing.
 *
 * Usage:  pnpm --filter @workspace/overhype-me exec tsx scripts/replay-doc-coverage.ts <sha>… [--json]
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_DIRS, LEGAL_PAGES, TAG_RE, TAG_ROOTS, allSections, declarationsOf, fingerprint, isAgentDoc, type Coverage, type Reader, type Tree } from "./doc-coverage";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..", "..", "..");
const coverage = JSON.parse(readFileSync(resolve(ROOT, "docs", "doc-coverage", "coverage.json"), "utf8")) as Coverage;

const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

/** File contents by blob id, shared across commits: most files are the same blob in every commit replayed. */
const blobs = new Map<string, string>();

/** Read many blobs in one `git cat-file --batch`, caching each. */
function loadBlobs(ids: string[]) {
  const want = [...new Set(ids)].filter((id) => !blobs.has(id));
  if (!want.length) return;
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd: ROOT, input: want.join("\n") + "\n", maxBuffer: 1024 * 1024 * 1024 });
  let at = 0;
  for (const id of want) {
    const nl = out.indexOf(0x0a, at);
    const header = out.subarray(at, nl).toString("utf8").split(" ");
    if (header[1] === "missing") { blobs.set(id, ""); at = nl + 1; continue; }
    const size = Number(header[2]);
    blobs.set(id, out.subarray(nl + 1, nl + 1 + size).toString("utf8"));
    at = nl + 1 + size + 1;
  }
}

/** The repository at a past commit: files, directories and `@subsystem` tags, read from git through the blob cache. */
function treeAt(commit: string): Tree {
  const index = new Map<string, string>();
  for (const line of git("ls-tree", "-r", "--full-tree", commit).split("\n")) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m) index.set(m[2], m[1]);
  }
  const paths = [...index.keys()].sort();
  const read: Reader = (path) => {
    const id = index.get(path);
    if (!id) return null;
    loadBlobs([id]);
    return blobs.get(id)!;
  };
  const list = (dir: string) => {
    const d = dir.replace(/\/+$/, "");
    return paths.filter((p) => p.startsWith(`${d}/`));
  };
  let tags: Map<string, string[]> | undefined;
  const tagged = (tag: string) => {
    if (!tags) {
      tags = new Map();
      const code = paths.filter((p) => TAG_ROOTS.some((r) => p.startsWith(`${r}/`)) && /\.(c|m)?[jt]sx?$/.test(p));
      loadBlobs(code.map((p) => index.get(p)!));
      for (const p of code) for (const m of blobs.get(index.get(p)!)!.matchAll(TAG_RE)) {
        const files = tags.get(m[1]) ?? [];
        if (!files.includes(p)) files.push(p);
        tags.set(m[1], files);
      }
    }
    return [...(tags.get(tag) ?? [])];
  };
  return { read, list, tagged };
}

function docsAt(tree: Tree): Map<string, string> {
  const docs = new Map<string, string>();
  const add = (dir: string, prefix: string, keep: (f: string) => boolean) => {
    for (const p of tree.list(dir)) {
      const f = p.slice(dir.length + 1);
      if (f.includes("/") || !f.endsWith(".md") || !keep(f)) continue;
      const t = tree.read(p);
      if (t !== null) docs.set(`${prefix}/${f}`, t);
    }
  };
  add("docs/manual/help", "help", () => true);
  add("docs/manual", "manual", () => true);
  add("docs/legal", "legal", (f) => LEGAL_PAGES.includes(f));
  for (const [dir, prefix] of AGENT_DIRS) add(dir, prefix, () => true);
  return docs;
}

function fingerprints(commit: string): Map<string, string> {
  const tree = treeAt(commit);
  const decls = declarationsOf(coverage);
  const out = new Map<string, string>();
  for (const s of allSections(docsAt(tree), coverage)) {
    const decl = decls[s.key];
    // An agent document the current declarations do not name (since deleted, or not yet written) is not replayed.
    if (!decl && isAgentDoc(s.doc)) continue;
    if (!decl) { out.set(s.key, `undeclared:${s.text}`); continue; }
    const { entry, problems } = fingerprint(ROOT, s, decl, tree);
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
    const agent = r.asked.filter((a) => isAgentDoc(a.key.split("#")[0]));
    console.log(`${r.commit.slice(0, 7)}  ${r.asked.length - agent.length} section(s) to confirm; ${agent.length} agent-doc worklist item(s)`);
    for (const a of r.asked) console.log(`    ${isAgentDoc(a.key.split("#")[0]) ? "◦" : "✗"} ${a.key}  ← ${a.why.join("; ")}`);
  }
}
