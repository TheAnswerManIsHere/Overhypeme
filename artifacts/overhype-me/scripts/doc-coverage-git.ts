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

/** A past commit, and a way to read many of its files in one git process. */
export type PastTree = Tree & { load(paths: string[]): void };

/** The repository at a past commit: files, directories and `@subsystem` tags, read from git through the blob cache. */
export function treeAt(root: string, commit: string): PastTree {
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

/**
 * What a branch confirms of one section: only the parts it changed, so another
 * pull request's change to a part this branch left alone, once `main` is merged
 * in, never asks for the section again. `null` is a source the branch stopped
 * declaring.
 */
export interface Confirmation { text?: string; sources: Record<string, string | null> }
export interface Confirmations { sections: Record<string, Confirmation> }

/** The parts of `to` that differ from `from`; every part when there was none. */
export function changedParts(from: LockEntry | undefined, to: LockEntry): Confirmation {
  const sources: Confirmation["sources"] = {};
  for (const s of [...new Set([...Object.keys(from?.sources ?? {}), ...Object.keys(to.sources)])].sort()) {
    if (from?.sources[s] !== to.sources[s]) sources[s] = to.sources[s] ?? null;
  }
  return { ...(from?.text === to.text ? {} : { text: to.text }), sources };
}

/** `from` with the confirmed parts in place of its own. */
function withParts(from: LockEntry | undefined, parts: Confirmation): LockEntry {
  const sources = Object.entries({ ...from?.sources, ...parts.sources }).filter((e): e is [string, string] => e[1] !== null);
  return { text: parts.text ?? from?.text ?? "", sources: Object.fromEntries(sources) };
}

/** The confirmation files in `tree` that `base` does not have: this pull request's own, by name. */
export function ownConfirmations(base: Tree, tree: Tree): string[] {
  const before = new Set(base.list(CONFIRMED_DIR));
  return tree.list(CONFIRMED_DIR).filter((p) => p.endsWith(".json") && !before.has(p));
}

/** A part two files confirm differently: it matches no fingerprint, so its section is asked for again. */
const DISPUTED = "confirmed differently in two files";

/**
 * What those files confirm together. One branch writes one file; two arrive when
 * unmerged branches are combined, and each file's parts then count.
 */
export function confirmedIn(tree: Tree, files: string[]): Confirmations["sections"] {
  const out: Confirmations["sections"] = {};
  for (const f of files) {
    for (const [key, { text, sources }] of Object.entries((JSON.parse(tree.read(f)!) as Confirmations).sections)) {
      const into = (out[key] ??= { sources: {} });
      if (text !== undefined) into.text = into.text === undefined || into.text === text ? text : DISPUTED;
      for (const [s, h] of Object.entries(sources)) into.sources[s] = !(s in into.sources) || into.sources[s] === h ? h : DISPUTED;
    }
  }
  return out;
}

/** Every help, admin-help and legal section as it stands at `base`, which merged only because it was confirmed. */
function sectionsAt(root: string, base: PastTree): Record<string, LockEntry> {
  const coverage = JSON.parse(base.read(COVERAGE_PATH) ?? '{"sections":{}}') as Coverage;
  base.load(Object.values(coverage.sections).flatMap((d) => ("covers" in d ? d.covers.map((s) => s.replace(/#.*$/, "")) : [])));
  const out: Record<string, LockEntry> = {};
  for (const s of allSections(docsAt(base), coverage)) {
    if (isAgentKey(s.key) || !coverage.sections[s.key]) continue;
    const { entry, problems } = fingerprint(root, s, coverage.sections[s.key], base);
    if (problems.length === 0) out[s.key] = entry;
  }
  return out;
}

/**
 * What each help, admin-help and legal section of `tree` was last confirmed at,
 * as `checkCoverage` reads it: the section at `base`, with the parts this pull
 * request confirmed in place of its own.
 *
 * A pull request opened before #1971 confirmed help in `coverage.lock.json`.
 * The parts it changed there still count, so it need not confirm again, until
 * its own file names the section: that confirmation is the later one, and whole.
 */
function confirmedState(root: string, base: PastTree, tree: Tree, coverage: Coverage, sectionKeys: Set<string>): Lock {
  const sections = sectionsAt(root, base);
  const own = confirmedIn(tree, ownConfirmations(base, tree));
  const lock = parseLock(tree.read(LOCK_PATH)).sections;
  const baseLock = parseLock(base.read(LOCK_PATH)).sections;
  for (const [key, entry] of Object.entries(lock)) {
    if (!isAgentKey(key) && !(key in own) && JSON.stringify(entry) !== JSON.stringify(baseLock[key])) sections[key] = withParts(sections[key], changedParts(baseLock[key], entry));
  }
  for (const [key, parts] of Object.entries(own)) sections[key] = withParts(sections[key], parts);
  // A section this pull request removed leaves nothing to confirm.
  for (const key of Object.keys(sections)) if (!sectionKeys.has(key) && !(key in coverage.sections)) delete sections[key];
  return { sections };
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
 * confirmation joins the first, and a second file is folded in. Any confirmation
 * also drops the lock's entries for agent documents that no longer exist.
 */
export function confirmOnBranch(root: string, keys: string[]): { errors: string[]; file: string | null } {
  const tree = fsTree(root);
  const at = (p: string) => resolve(root, p);
  const write = (p: string, json: unknown) => writeFileSync(at(p), JSON.stringify(json, null, 2) + "\n");
  const coverage = JSON.parse(tree.read(COVERAGE_PATH)!) as Coverage;
  const docs = readCoveredDocs(root);
  const { lock: named, errors } = confirmSections({ repoRoot: root, docs, coverage, lock: { sections: {} }, keys, tree });
  if (errors.length) return { errors, file: null };
  const rest = keys.filter((k) => !isAgentKey(k));
  let file: string | null = null;
  if (rest.length) {
    const base = treeAt(root, baseCommit(root));
    const own = ownConfirmations(base, tree);
    const sections = confirmedIn(tree, own);
    const before = sectionsAt(root, base);
    for (const k of rest) sections[k] = changedParts(before[k], named.sections[k]);
    file = own[0] ?? `${CONFIRMED_DIR}/${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}.json`;
    mkdirSync(at(CONFIRMED_DIR), { recursive: true });
    write(file, { sections: Object.fromEntries(Object.entries(sections).sort(([a], [b]) => (a < b ? -1 : 1))) });
    for (const extra of own.slice(1)) rmSync(at(extra));
  }
  const lock = parseLock(tree.read(LOCK_PATH));
  const known = new Set([...allSections(docs, coverage).map((s) => s.key), ...Object.keys(declarationsOf(coverage))]);
  const gone = Object.keys(lock.sections).filter((k) => isAgentKey(k) && !known.has(k));
  const agent = keys.filter(isAgentKey);
  if (gone.length || agent.length) {
    for (const k of gone) delete lock.sections[k];
    for (const k of agent) lock.sections[k] = named.sections[k];
    write(LOCK_PATH, sortLock(lock));
  }
  return { errors, file };
}
