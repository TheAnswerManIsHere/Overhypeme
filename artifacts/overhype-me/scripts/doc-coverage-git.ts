/**
 * The covered documents and code at a past commit, and what a pull request has
 * confirmed since it left `main` (#1971; docs/doc-coverage/README.md,
 * *Confirmations*). No fingerprint of help, admin help or legal is kept on
 * `main`: the check fingerprints the commit the branch left `main` at, so two
 * pull requests that touch the same code never write the same file.
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { LEGAL_PAGES, AGENT_DIRS, TAG_RE, TAG_ROOTS, allSections, checkCoverage, confirmSections, declarationsOf, fingerprint, fsTree, isAgentKey, readCoveredDocs, sortLock, type Coverage, type Lock, type LockEntry, type Problem, type Reader, type Tree } from "./doc-coverage";

export const CONFIRMED_DIR = "docs/doc-coverage/confirmed";
export const LOCK_PATH = "docs/doc-coverage/coverage.lock.json";
export const COVERAGE_PATH = "docs/doc-coverage/coverage.json";

export const gitIn = (root: string) => (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });

/** File contents by blob id, shared across commits: most files are the same blob in every commit replayed. */
const blobs = new Map<string, string>();

/** Read many blobs in one `git cat-file --batch`, caching each. */
function loadBlobs(root: string, ids: string[]) {
  const want = [...new Set(ids)].filter((id) => !blobs.has(id));
  if (!want.length) return;
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd: root, input: want.join("\n") + "\n", maxBuffer: 1024 * 1024 * 1024 });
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
export function treeAt(root: string, commit: string): Tree & { load(paths: string[]): void } {
  const index = new Map<string, string>();
  for (const line of gitIn(root)("ls-tree", "-r", "--full-tree", commit).split("\n")) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(line);
    if (m) index.set(m[2], m[1]);
  }
  const paths = [...index.keys()].sort();
  const read: Reader = (path) => {
    const id = index.get(path);
    if (!id) return null;
    loadBlobs(root, [id]);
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
      loadBlobs(root, code.map((p) => index.get(p)!));
      for (const p of code) for (const m of blobs.get(index.get(p)!)!.matchAll(TAG_RE)) {
        const files = tags.get(m[1]) ?? [];
        if (!files.includes(p)) files.push(p);
        tags.set(m[1], files);
      }
    }
    return [...(tags.get(tag) ?? [])];
  };
  /** Read these files in one git process, so reading each later costs nothing. */
  const load = (want: string[]) => loadBlobs(root, want.flatMap((p) => index.get(p) ?? []));
  return { read, list, tagged, load };
}

export function docsAt(tree: Tree): Map<string, string> {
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

const parseLock = (text: string | null): Lock => (text === null ? { sections: {} } : (JSON.parse(text) as Lock));

/** The confirmation files in `tree` that `base` does not have: this pull request's own, by name. */
export function ownConfirmations(base: Tree, tree: Tree): string[] {
  const before = new Set(base.list(CONFIRMED_DIR));
  return tree.list(CONFIRMED_DIR).filter((p) => p.endsWith(".json") && !before.has(p));
}

/** What those files confirm, a later file's entry over an earlier one's. */
export function confirmedIn(tree: Tree, files: string[]): Record<string, LockEntry> {
  return Object.assign({}, ...files.map((p) => parseLock(tree.read(p)).sections)) as Record<string, LockEntry>;
}

/**
 * What each section of `tree` was last confirmed at, as `checkCoverage` reads it.
 * Help, admin help and legal: this pull request's own confirmation, else the
 * section as it stood at `base`, which merged only because it was confirmed.
 * Agent documents: `coverage.lock.json`, which only they still use.
 *
 * A pull request opened before #1971 confirmed help in the lock. An entry it
 * changed there still counts, so it need not confirm again.
 */
export function confirmedState(root: string, base: Tree & { load(paths: string[]): void }, tree: Tree, coverage: Coverage, sectionKeys: Set<string>): Lock {
  const lock = parseLock(tree.read(LOCK_PATH));
  const baseLock = parseLock(base.read(LOCK_PATH));
  const baseCoverage = JSON.parse(base.read(COVERAGE_PATH) ?? '{"sections":{}}') as Coverage;
  const decls = declarationsOf(baseCoverage);
  base.load(Object.values(baseCoverage.sections).flatMap((d) => ("covers" in d ? d.covers.map((s) => s.replace(/#.*$/, "")) : [])));
  const out: Lock = { sections: {} };
  for (const s of allSections(docsAt(base), baseCoverage)) {
    if (isAgentKey(s.key) || !decls[s.key]) continue;
    const { entry, problems } = fingerprint(root, s, decls[s.key], base);
    if (problems.length === 0) out.sections[s.key] = entry;
  }
  for (const [key, entry] of Object.entries(lock.sections)) {
    if (isAgentKey(key) || JSON.stringify(entry) !== JSON.stringify(baseLock.sections[key])) out.sections[key] = entry;
  }
  Object.assign(out.sections, confirmedIn(tree, ownConfirmations(base, tree)));
  // A section this pull request removed leaves nothing to confirm.
  const known = declarationsOf(coverage);
  for (const key of Object.keys(out.sections)) if (!isAgentKey(key) && !sectionKeys.has(key) && !(key in known)) delete out.sections[key];
  return out;
}

/** The commit this branch left `main` at: `DOC_COVERAGE_BASE` in CI, else the merge base with `origin/main`. */
export function baseCommit(root: string): string {
  const named = process.env.DOC_COVERAGE_BASE;
  if (named) return named;
  try {
    return gitIn(root)("merge-base", "origin/main", "HEAD").trim();
  } catch {
    throw new Error("cannot tell what this branch changed: no merge base with origin/main. Run `git fetch origin main` first.");
  }
}

/** A help, admin-help or legal section that its code or its own text has moved on from. */
const unconfirmed = (p: Problem) => !isAgentKey(p.key) && p.changed !== undefined;

/** The declarations' own mistakes, and the agent documents' worklist, as the checkout stands. */
export function checkoutProblems(root: string, coverage: Coverage, lock: Lock): Problem[] {
  const agent: Lock = { sections: Object.fromEntries(Object.entries(lock.sections).filter(([k]) => isAgentKey(k))) };
  return checkCoverage({ repoRoot: root, docs: readCoveredDocs(root), coverage, lock: agent }).filter((p) => !unconfirmed(p));
}

/** What this branch changed in help, admin help and legal and has not confirmed: `DOC_COVERAGE_HEAD` in CI, else the working tree. */
export function branchProblems(root: string): Problem[] {
  const head = process.env.DOC_COVERAGE_HEAD;
  const base = treeAt(root, baseCommit(root));
  const tree = head ? treeAt(root, head) : fsTree(root);
  // Agent documents are left out: `checkoutProblems` compares them with the lock.
  const docs = new Map([...(head ? docsAt(tree) : readCoveredDocs(root))].filter(([d]) => !isAgentKey(d)));
  const coverage: Coverage = { sections: (JSON.parse(tree.read(COVERAGE_PATH)!) as Coverage).sections };
  const keys = new Set(allSections(docs, coverage).map((s) => s.key));
  return checkCoverage({ repoRoot: root, docs, coverage, lock: confirmedState(root, base, tree, coverage, keys), tree }).filter(unconfirmed);
}

/**
 * Confirm the sections named, in the working tree. Agent documents go to the
 * lock; the rest go to this branch's own file, whose path is returned: a later
 * confirmation joins the first, and a second file is folded in.
 */
export function confirmOnBranch(root: string, keys: string[]): { errors: string[]; file: string | null } {
  const tree = fsTree(root);
  const at = (p: string) => resolve(root, p);
  const write = (p: string, lock: Lock) => writeFileSync(at(p), JSON.stringify(sortLock(lock), null, 2) + "\n");
  const coverage = JSON.parse(tree.read(COVERAGE_PATH)!) as Coverage;
  const { lock: named, errors } = confirmSections({ repoRoot: root, docs: readCoveredDocs(root), coverage, lock: { sections: {} }, keys, tree });
  if (errors.length) return { errors, file: null };
  const agent = keys.filter(isAgentKey);
  const rest = keys.filter((k) => !isAgentKey(k));
  let file: string | null = null;
  if (rest.length) {
    const own = ownConfirmations(treeAt(root, baseCommit(root)), tree);
    const sections = confirmedIn(tree, own);
    for (const k of rest) sections[k] = named.sections[k];
    file = own[0] ?? `${CONFIRMED_DIR}/${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}.json`;
    mkdirSync(at(CONFIRMED_DIR), { recursive: true });
    write(file, { sections });
    for (const extra of own.slice(1)) rmSync(at(extra));
  }
  if (agent.length) {
    const lock = parseLock(tree.read(LOCK_PATH));
    for (const k of agent) lock.sections[k] = named.sections[k];
    write(LOCK_PATH, lock);
  }
  return { errors, file };
}
