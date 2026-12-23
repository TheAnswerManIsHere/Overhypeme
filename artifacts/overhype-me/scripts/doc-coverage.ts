/**
 * Covered sections: each section of member help, admin help and the legal pages
 * declares the code whose behaviour it describes, and a pull request that changes
 * that code, or the section's own text, cannot merge until the section has been
 * re-confirmed by name (#1933, Phase 2; docs/plans/PLAN_DOCS_STAY_CURRENT.md,
 * *Phase 2 — covered sections, blocking*).
 *
 * `docs/doc-coverage/coverage.json` is hand-written: one entry per section,
 * keyed `<doc>#<heading>`, where `<doc>` is `help/<page>.md`, `manual/<file>.md`
 * or `legal/<page>.md` and `<heading>` is a second-level heading's text as the
 * help generators' markdown parser reads it (`_intro` for the text before a
 * document's first `##`). A section may be subdivided at third level: once any
 * entry names `<doc>#<H2> > <H3>`, every `###` under that `##` is its own section
 * and `<doc>#<H2>` keeps only the text before the first of them. Each entry is
 *
 *   { "covers": [<source>, …] }   the behaviour-producing code the section
 *                                 depends on, each source one of
 *                                   path                      a whole file
 *                                   path#symbol               a top-level declaration
 *                                   path#METHOD /literal/path an Express route
 *                                                             registration in that file
 *   { "none": "<one line>" }      why the section makes no claim about code.
 *
 * A `Lock` holds what each section was last confirmed at: the hash of its text
 * and of each declared source. For agent documents it is
 * `docs/doc-coverage/coverage.lock.json`; for help, admin help and legal it is
 * worked out from the commit the branch left `main` at and the branch's own
 * confirmation file (`doc-coverage-git.ts`), so no two pull requests write the
 * same file (#1971). Both are tool-written by `docs:confirm`. A symbol or route is hashed over its own tokens as the compiler
 * parses them (comments and formatting do not count); a whole TypeScript file
 * over all its tokens; any other file over its bytes. Text inside a derived
 * region (`<!-- derived: … -->`) is left out of a section's text hash: the
 * region check already ties it to its source.
 *
 * `check:doc-coverage` fails when a section has no entry, an entry names no
 * section, a source is missing or ambiguous, or a section's text or sources
 * differ from its lock. `docs:confirm <doc#section>…` re-fingerprints exactly the
 * sections named — no wildcard, no "all" — and writes nothing else, so a legal
 * confirmation leaves the legal bodies, their generated module and
 * `versions.lock.json` byte-identical.
 *
 * Agent-facing docs (#1933, Phase 3; *Phase 3 — the worklist and the audit*):
 * every document in `docs/ai-context/` and `docs/engineering/` is keyed
 * `ai-context/<file>.md` or `engineering/<file>.md` and is either declared under
 * `coverage.json`'s `agent.sections` or listed in `agent.excluded` with its kind
 * (`product-intent`, `process`, `record`, `kitt`). A document is declared whole,
 * keyed by the document alone, or section by section exactly as help is. Its
 * sources may also be a directory (`path/`, every file under it but tests) and,
 * beside at least one explicit source, `@subsystem:<tag>` (every file carrying
 * that tag). A stale agent document is a worklist item: the check lists it and
 * does not fail on it. What fails is the declaration itself: an undeclared or
 * doubly listed document, an exclusion naming no document, a `SYNCED FROM KITT`
 * file not excluded as `kitt`, an entry naming no section.
 *
 * Route recognition follows `scripts/map.mjs`'s Express forms without adopting
 * the map: `<receiver>.<verb>("<literal path>", …handlers)` with at least two
 * arguments, and `<receiver>.route("<literal path>").<verb>(…)`, `<verb>` one of
 * Express's (`get post put patch delete all options head`). The path is the one
 * registered in the file, before any mount prefix.
 */

import ts from "typescript";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { toString as mdastToString } from "mdast-util-to-string";
import { parseMarkdown } from "./help-markdown";

// ── The declarations and the lock ────────────────────────────────────────────

export type Declaration = { covers: string[]; note?: string } | { none: string };
export const EXCLUSION_KINDS = ["product-intent", "process", "record", "kitt"] as const;
export type ExclusionKind = (typeof EXCLUSION_KINDS)[number];
export interface Exclusion { kind: ExclusionKind; reason: string }
export interface Coverage {
  sections: Record<string, Declaration>;
  /** Agent-facing docs: declared here, or excluded with their kind. */
  agent?: { sections: Record<string, Declaration>; excluded: Record<string, Exclusion> };
}
export interface LockEntry { text: string; sources: Record<string, string> }
export interface Lock { sections: Record<string, LockEntry> }

/** The legal pages the generator publishes; `docs/legal/README.md` is about them, not one of them. */
export const LEGAL_PAGES = ["copyright.md", "guidelines.md", "privacy.md", "terms.md"];

/** The agent-facing trees: their directory and the prefix their documents are keyed by. */
export const AGENT_DIRS: [dir: string, prefix: string][] = [["docs/ai-context", "ai-context"], ["docs/engineering", "engineering"]];
export const isAgentDoc = (doc: string) => AGENT_DIRS.some(([, prefix]) => doc.startsWith(`${prefix}/`));
/** The document a section key belongs to. */
export const docOf = (key: string) => (key.includes("#") ? key.slice(0, key.indexOf("#")) : key);
export const isAgentKey = (key: string) => isAgentDoc(docOf(key));
/** Help's, admin help's and legal's declarations, and the agent docs', as one map: their keys never collide. */
export function declarationsOf(coverage: Coverage): Record<string, Declaration> {
  return { ...coverage.sections, ...(coverage.agent?.sections ?? {}) };
}
export const KITT_MARKER = "SYNCED FROM KITT";

/** Every covered document, keyed `help/<page>.md`, `manual/<file>.md`, `legal/<page>.md`, `ai-context/<file>.md` or `engineering/<file>.md`. */
export function readCoveredDocs(repoRoot: string): Map<string, string> {
  const docs = new Map<string, string>();
  const add = (dir: string, prefix: string, keep: (f: string) => boolean) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (f.endsWith(".md") && statSync(p).isFile() && keep(f)) docs.set(`${prefix}/${f}`, readFileSync(p, "utf8"));
    }
  };
  add(resolve(repoRoot, "docs", "manual", "help"), "help", () => true);
  add(resolve(repoRoot, "docs", "manual"), "manual", () => true);
  add(resolve(repoRoot, "docs", "legal"), "legal", (f) => LEGAL_PAGES.includes(f));
  for (const [dir, prefix] of AGENT_DIRS) if (existsSync(resolve(repoRoot, dir))) add(resolve(repoRoot, dir), prefix, () => true);
  return docs;
}

// ── Sections ─────────────────────────────────────────────────────────────────

export interface Section { key: string; doc: string; heading: string; text: string }

interface Heading { depth: number; title: string; start: number; end: number }

/** Every heading at depth 2 or 3, with its offsets, as the help generators' markdown parser reads it. */
function headingsOf(src: string): Heading[] {
  // Front matter is blanked, offsets kept: parsed as markdown its closing `---` would make a heading of the line above.
  const fm = bodyStart(src);
  const tree = parseMarkdown(src.slice(0, fm).replace(/[^\n]/g, " ") + src.slice(fm)) as { children: { type: string; depth?: number; position: { start: { offset: number }; end: { offset: number } } }[] };
  return tree.children
    .filter((n) => n.type === "heading" && (n.depth === 2 || n.depth === 3))
    .map((n) => ({ depth: n.depth!, title: mdastToString(n as never), start: n.position.start.offset, end: n.position.end.offset }));
}

/** A document's front matter (legal pages carry their version there) is not part of any section. */
function bodyStart(src: string): number {
  const m = /^---\n[\s\S]*?\n---\n/.exec(src);
  return m ? m[0].length : 0;
}

/**
 * Every section of one document. `subdivided` names the `##` headings an entry
 * splits at third level.
 */
export function sectionsOf(doc: string, src: string, subdivided: Set<string> = new Set()): Section[] {
  const hs = headingsOf(src);
  const cuts: { key: string; heading: string; start: number }[] = [{ key: `${doc}#_intro`, heading: "_intro", start: bodyStart(src) }];
  let h2: string | null = null;
  for (const h of hs) {
    if (h.depth === 2) {
      h2 = h.title;
      cuts.push({ key: `${doc}#${h.title}`, heading: h.title, start: h.start });
    } else if (h2 !== null && subdivided.has(`${doc}#${h2}`)) {
      cuts.push({ key: `${doc}#${h2} > ${h.title}`, heading: `${h2} > ${h.title}`, start: h.start });
    }
  }
  return cuts.map((c, i) => ({ key: c.key, doc, heading: c.heading, text: src.slice(c.start, i + 1 < cuts.length ? cuts[i + 1].start : src.length) }));
}

const DERIVED_RE = /(<!-- derived: ([a-z0-9-]+) -->\n)[\s\S]*?(\n<!-- \/derived -->)/g;

/** A section's text as it is fingerprinted: derived regions reduced to their markers, trailing space ignored. */
export function sectionTextForHash(text: string): string {
  return text.replace(DERIVED_RE, "$1$3").split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").trim();
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// ── Sources ──────────────────────────────────────────────────────────────────

export const EXPRESS_VERBS = new Set(["get", "post", "put", "patch", "delete", "all", "options", "head"]);

export type Resolved = { ok: true; hash: string } | { ok: false; message: string };

const isCode = (p: string) => /\.(c|m)?[jt]sx?$/.test(p);

/** Parsed files, by path and content: one section after another names the same few files. */
const parsed = new Map<string, ts.SourceFile>();

function parse(path: string, text: string): ts.SourceFile {
  const key = `${path}\u0000${sha(text)}`;
  const hit = parsed.get(key);
  if (hit) return hit;
  const sf = parseUncached(path, text);
  if (parsed.size > 2000) parsed.clear();
  parsed.set(key, sf);
  return sf;
}

function parseUncached(path: string, text: string): ts.SourceFile {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : path.endsWith(".jsx") ? ts.ScriptKind.JSX : /\.(c|m)?js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
}

/** A node's tokens as the compiler parses them, joined: comments and formatting never count. */
export function tokenHash(node: ts.Node, sf: ts.SourceFile): string {
  const out: string[] = [];
  const walk = (n: ts.Node) => {
    // JSDoc is a comment, though the compiler hands it back as a child node.
    if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const kids = n.getChildren(sf);
    if (kids.length === 0) {
      if (n.kind === ts.SyntaxKind.EndOfFileToken) return;
      const t = n.getText(sf);
      if (n.kind === ts.SyntaxKind.JsxText) {
        const collapsed = t.replace(/\s+/g, " ").trim();
        if (collapsed) out.push(collapsed);
      } else if (t) out.push(t);
      return;
    }
    for (const k of kids) walk(k);
  };
  walk(node);
  return sha(out.join("\u0001"));
}

/** Names a top-level statement declares. */
function declaredNames(st: ts.Statement): string[] {
  if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)) && st.name) {
    return [st.name.getText()];
  }
  if (ts.isVariableStatement(st)) {
    const names: string[] = [];
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name)) names.push(d.name.text);
      else d.name.elements.forEach((e) => { if (ts.isBindingElement(e) && ts.isIdentifier(e.name)) names.push(e.name.text); });
    }
    return names;
  }
  return [];
}

/** Every Express registration of `METHOD path` in a file, in map.mjs's two literal forms. */
export function routeRegistrations(sf: ts.SourceFile, method: string, path: string): ts.CallExpression[] {
  const found: ts.CallExpression[] = [];
  const verb = method.toLowerCase();
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === verb && EXPRESS_VERBS.has(verb)) {
      const recv = n.expression.expression;
      const viaRoute = ts.isCallExpression(recv) && ts.isPropertyAccessExpression(recv.expression) && recv.expression.name.text === "route";
      if (viaRoute) {
        const a = (recv as ts.CallExpression).arguments[0];
        if (a && ts.isStringLiteralLike(a) && a.text === path) found.push(n);
      } else if (n.arguments.length >= 2) {
        const a = n.arguments[0];
        if (ts.isStringLiteralLike(a) && a.text === path) found.push(n);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

/** Reads a repository file, or null when it does not exist. The replay passes one reading a past commit. */
export type Reader = (path: string) => string | null;

export const fsReader = (repoRoot: string): Reader => (path) => {
  const abs = resolve(repoRoot, path);
  return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf8") : null;
};

/**
 * The repository as the sources see it: a file's text, the files under a
 * directory, and the files carrying an `@subsystem` tag. The check reads the
 * working tree; the replay reads a past commit.
 */
export interface Tree {
  read: Reader;
  /** Every file under `dir` (repository-relative, recursive), sorted. */
  list(dir: string): string[];
  /** Every file under the code roots whose header carries `@subsystem <tag>`, sorted. */
  tagged(tag: string): string[];
}

/** Where `@subsystem` tags are looked for. */
export const TAG_ROOTS = ["artifacts", "lib", "scripts"];
/** A tag line in a file's header comment. */
export const TAG_RE = /^[ \t]*\*?[ \t]*@subsystem[ \t]+([a-z0-9-]+)[ \t]*$/gm;
/** Tests describe behaviour rather than produce it: a directory or tag source leaves them out. */
export const isTestFile = (p: string) => /(^|\/)(__tests__|__mocks__|e2e)\//.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p);

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", ".turbo", ".vite", "coverage"]);

export function fsTree(repoRoot: string): Tree {
  const read = fsReader(repoRoot);
  // Inside a git checkout, the files git would commit (tracked, or untracked and not ignored), so
  // a local build's output never enters a fingerprint CI cannot reproduce; elsewhere (the tests' fixtures) a walk.
  let gitFiles: string[] | null | undefined;
  const allGitFiles = () => {
    if (gitFiles === undefined) {
      try {
        gitFiles = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] })
          .split("\0").filter((p) => p && existsSync(resolve(repoRoot, p))).sort();
        if (!existsSync(resolve(repoRoot, ".git"))) gitFiles = null;
      } catch { gitFiles = null; }
    }
    return gitFiles;
  };
  const walk = (dir: string, out: string[]) => {
    const abs = resolve(repoRoot, dir);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return;
    for (const f of readdirSync(abs).sort()) {
      if (SKIP_DIRS.has(f)) continue;
      const rel = `${dir}/${f}`;
      if (statSync(resolve(repoRoot, rel)).isDirectory()) walk(rel, out);
      else out.push(rel);
    }
  };
  const list = (dir: string) => {
    const d = dir.replace(/\/+$/, "");
    const g = allGitFiles();
    if (g) return g.filter((p) => p.startsWith(`${d}/`));
    const out: string[] = [];
    walk(d, out);
    return out.sort();
  };
  let tags: Map<string, string[]> | undefined;
  const tagged = (tag: string) => {
    if (!tags) {
      tags = new Map();
      for (const root of TAG_ROOTS) for (const p of list(root)) {
        if (!isCode(p)) continue;
        const text = read(p);
        if (text === null) continue;
        for (const m of text.matchAll(TAG_RE)) {
          const files = tags.get(m[1]) ?? [];
          if (!files.includes(p)) files.push(p);
          tags.set(m[1], files);
        }
      }
    }
    return [...(tags.get(tag) ?? [])].sort();
  };
  return { read, list, tagged };
}

/** A tree that reads files only: enough for every source but a directory or a tag. */
const readerTree = (read: Reader): Tree => ({
  read,
  list: () => { throw new Error("this reader cannot list a directory"); },
  tagged: () => { throw new Error("this reader cannot find tagged files"); },
});

/** One file's fingerprint, as a whole-file source has it. */
function fileHash(path: string, text: string): string {
  if (!isCode(path)) return sha(text);
  const whole = parse(path, text);
  return tokenHash(whole, whole);
}

/** A set of files' fingerprint: each path with its own, so adding, removing or renaming a file counts. */
function filesHash(files: string[], read: Reader): string {
  return sha(files.map((f) => `${f}\u0000${fileHash(f, read(f) ?? "")}`).join("\n"));
}

/** Resolve one declared source to its fingerprint, or say plainly why it cannot be. */
export function resolveSource(repoRoot: string, source: string, from: Reader | Tree = fsTree(repoRoot)): Resolved {
  const tree = typeof from === "function" ? readerTree(from) : from;
  const read = tree.read;
  const tag = /^@subsystem:(.*)$/.exec(source);
  if (tag) {
    if (!/^[a-z0-9-]+$/.test(tag[1])) return { ok: false, message: `"${source}": a tag source is @subsystem:<tag>` };
    const files = tree.tagged(tag[1]).filter((p) => !isTestFile(p));
    if (files.length === 0) return { ok: false, message: `"${source}": no file carries @subsystem ${tag[1]}` };
    return { ok: true, hash: filesHash(files, read) };
  }
  if (source.endsWith("/")) {
    const dir = source.slice(0, -1);
    if (!dir || dir.startsWith("/") || dir.includes("..") || dir.includes("#")) return { ok: false, message: `"${source}" must name a directory relative to the repository root` };
    const files = tree.list(dir).filter((p) => !isTestFile(p));
    if (files.length === 0) return { ok: false, message: `"${source}" holds no file (tests aside)` };
    return { ok: true, hash: filesHash(files, read) };
  }
  const hashAt = source.indexOf("#");
  const path = hashAt === -1 ? source : source.slice(0, hashAt);
  const selector = hashAt === -1 ? null : source.slice(hashAt + 1);
  if (!path || path.startsWith("/") || path.includes("..")) return { ok: false, message: `"${source}" must name a file relative to the repository root` };
  const text = read(path);
  if (text === null) return { ok: false, message: `"${path}" does not exist` };
  if (selector === null) return { ok: true, hash: fileHash(path, text) };
  if (!isCode(path)) return { ok: false, message: `"${source}" selects inside a file that is not code; name the whole file` };
  const sf = parse(path, text);
  const route = /^([A-Z]+) (\/\S*)$/.exec(selector);
  if (route) {
    if (!EXPRESS_VERBS.has(route[1].toLowerCase())) return { ok: false, message: `"${source}": ${route[1]} is not an Express method` };
    const regs = routeRegistrations(sf, route[1], route[2]);
    if (regs.length === 0) return { ok: false, message: `"${source}": no ${route[1]} ${route[2]} registration in ${path}` };
    if (regs.length > 1) return { ok: false, message: `"${source}" is ambiguous: ${regs.length} registrations of ${route[1]} ${route[2]} in ${path}` };
    return { ok: true, hash: tokenHash(regs[0], sf) };
  }
  if (!/^[A-Za-z_$][\w$]*$/.test(selector)) return { ok: false, message: `"${source}": "${selector}" is neither a top-level name nor "METHOD /path"` };
  const decls = sf.statements.filter((st) => declaredNames(st).includes(selector));
  if (decls.length === 0) return { ok: false, message: `"${source}": no top-level declaration named ${selector} in ${path}` };
  // Overloads and declaration merging are one symbol: every statement that declares it is hashed, in order.
  return { ok: true, hash: sha(decls.map((d) => tokenHash(d, sf)).join("\u0002")) };
}

// ── The check ────────────────────────────────────────────────────────────────

/**
 * `worklist` marks an agent document that has gone stale, or whose sources no
 * longer resolve: it is listed for the weekly pass and fails nothing.
 */
export interface Problem { key: string; message: string; changed?: string[]; worklist?: boolean }

/** The `##` headings an entry subdivides at third level. */
export function subdividedOf(coverage: Coverage): Set<string> {
  const out = new Set<string>();
  for (const key of Object.keys(declarationsOf(coverage))) {
    const m = /^(.+?#[^#]+?) > .+$/.exec(key);
    if (m) out.add(m[1]);
  }
  return out;
}

/**
 * Every section the declarations name or should name. An excluded agent
 * document has none; one declared whole is one section keyed by the document.
 */
export function allSections(docs: Map<string, string>, coverage: Coverage): Section[] {
  const sub = subdividedOf(coverage);
  const decls = declarationsOf(coverage);
  const excluded = coverage.agent?.excluded ?? {};
  return [...docs].flatMap(([doc, src]) => {
    if (isAgentDoc(doc)) {
      if (doc in excluded) return [];
      if (doc in decls) return [{ key: doc, doc, heading: "_document", text: src.slice(bodyStart(src)) }];
    }
    return sectionsOf(doc, src, sub);
  });
}

/** Duplicate headings make a key name two sections: that is ambiguous, and fails. */
function duplicates(sections: Section[]): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const s of sections) (seen.has(s.key) ? dup : seen).add(s.key);
  return dup;
}

/** A declaration's own mistakes, which no change to the code can make or mend. */
export function declarationProblems(decl: Declaration): string[] {
  if ("covers" in decl) {
    if (!Array.isArray(decl.covers) || decl.covers.length === 0) return ["a `covers` entry must name at least one source; a section that describes no code is `none` with a reason"];
    if (decl.covers.every((s) => s.startsWith("@subsystem:"))) return ["an @subsystem tag only supplements explicit sources; name at least one file, directory, symbol or route"];
    return [];
  }
  return typeof decl.none !== "string" || !decl.none.trim() ? ["a `none` entry needs a one-line reason"] : [];
}

export function fingerprint(repoRoot: string, section: Section, decl: Declaration, from: Reader | Tree = fsTree(repoRoot)): { entry: LockEntry; problems: string[] } {
  const problems: string[] = declarationProblems(decl);
  const sources: Record<string, string> = {};
  if ("covers" in decl && problems.length === 0) {
    for (const s of decl.covers) {
      const r = resolveSource(repoRoot, s, from);
      if (r.ok) sources[s] = r.hash;
      else problems.push(r.message);
    }
  }
  return { entry: { text: sha(sectionTextForHash(section.text)), sources }, problems };
}

/** The agent trees' own rules: every document declared or excluded, never both, and KITT's files excluded as such. */
function agentDocProblems(docs: Map<string, string>, coverage: Coverage): Problem[] {
  const problems: Problem[] = [];
  const decls = Object.keys(coverage.agent?.sections ?? {});
  const excluded = coverage.agent?.excluded ?? {};
  const declaredDocs = new Set(decls.map(docOf));
  for (const key of Object.keys(coverage.sections)) if (isAgentKey(key)) problems.push({ key, message: "an agent document is declared under `agent.sections`, not `sections`" });
  for (const key of decls) if (!isAgentKey(key)) problems.push({ key, message: "`agent.sections` holds agent documents only (ai-context/…, engineering/…)" });
  for (const doc of declaredDocs) if (doc in (coverage.agent?.sections ?? {}) && decls.some((k) => k !== doc && docOf(k) === doc)) {
    problems.push({ key: doc, message: "declared both whole and section by section; choose one" });
  }
  for (const [doc, ex] of Object.entries(excluded)) {
    if (!docs.has(doc)) problems.push({ key: doc, message: "agent.excluded names a document that does not exist; remove the exclusion" });
    if (declaredDocs.has(doc)) problems.push({ key: doc, message: "both declared and excluded; choose one" });
    if (!(EXCLUSION_KINDS as readonly string[]).includes(ex?.kind)) problems.push({ key: doc, message: `an exclusion's kind is one of ${EXCLUSION_KINDS.join(", ")}` });
    if (typeof ex?.reason !== "string" || !ex.reason.trim()) problems.push({ key: doc, message: "an exclusion needs a one-line reason" });
  }
  for (const [doc, src] of docs) {
    if (!isAgentDoc(doc)) continue;
    const kitt = src.includes(KITT_MARKER);
    const ex = excluded[doc];
    if (kitt && ex?.kind !== "kitt") problems.push({ key: doc, message: `carries "${KITT_MARKER}", so it is KITT's to keep current: exclude it with kind "kitt"` });
    else if (!kitt && ex?.kind === "kitt") problems.push({ key: doc, message: `is excluded as "kitt" but does not carry "${KITT_MARKER}"` });
    else if (!ex && !declaredDocs.has(doc)) problems.push({ key: doc, message: "a new agent document: declare what it covers in coverage.json's agent.sections, or list it in agent.excluded with its kind" });
  }
  return problems;
}

export function checkCoverage(opts: { repoRoot: string; docs: Map<string, string>; coverage: Coverage; lock: Lock; tree?: Tree }): Problem[] {
  const { repoRoot, docs, coverage, lock } = opts;
  const tree = opts.tree ?? fsTree(repoRoot);
  const decls = declarationsOf(coverage);
  const problems: Problem[] = agentDocProblems(docs, coverage);
  // An agent document that is neither declared nor excluded is reported once, above, not section by section.
  const listed = new Set([...Object.keys(coverage.agent?.excluded ?? {}), ...Object.keys(coverage.agent?.sections ?? {}).map(docOf)]);
  const unlisted = new Set([...docs.keys()].filter((d) => isAgentDoc(d) && !listed.has(d)));
  const sections = allSections(docs, coverage).filter((s) => !unlisted.has(s.doc));
  const dup = duplicates(sections);
  const byKey = new Map(sections.map((s) => [s.key, s]));
  for (const key of dup) problems.push({ key, message: "two sections share this heading, so no entry can name one of them; give one a distinct heading" });
  for (const s of sections) {
    if (dup.has(s.key)) continue;
    const agent = isAgentDoc(s.doc);
    const decl = decls[s.key];
    if (!decl) {
      problems.push({ key: s.key, message: "this section has no entry in docs/doc-coverage/coverage.json: declare what it `covers`, or `none` with a reason" });
      continue;
    }
    const own = declarationProblems(decl);
    if (own.length) {
      for (const m of own) problems.push({ key: s.key, message: m });
      continue;
    }
    const { entry, problems: bad } = fingerprint(repoRoot, s, decl, tree);
    // A source that no longer resolves fails help and legal; for an agent document it is work for the weekly pass.
    for (const m of bad) problems.push({ key: s.key, message: m, ...(agent ? { worklist: true, changed: [] } : {}) });
    if (bad.length) continue;
    const locked = lock.sections[s.key];
    if (!locked) {
      problems.push({ key: s.key, message: "this section has never been confirmed", changed: [], ...(agent ? { worklist: true } : {}) });
      continue;
    }
    const changed: string[] = [];
    if (locked.text !== entry.text) changed.push(agent ? "the document's own text" : "the section's own text");
    for (const [src, h] of Object.entries(entry.sources)) {
      if (!(src in locked.sources)) changed.push(`${src} (newly declared)`);
      else if (locked.sources[src] !== h) changed.push(src);
    }
    for (const src of Object.keys(locked.sources)) if (!(src in entry.sources)) changed.push(`${src} (no longer declared)`);
    if (changed.length) problems.push({ key: s.key, message: "changed since it was last confirmed", changed, ...(agent ? { worklist: true } : {}) });
  }
  for (const key of Object.keys(decls)) {
    if (!byKey.has(key) && !unlisted.has(docOf(key)) && !(docOf(key) in (coverage.agent?.excluded ?? {}))) problems.push({ key, message: "coverage.json names a section that no longer exists; remove or rename the entry" });
  }
  for (const key of Object.keys(lock.sections)) {
    if (!byKey.has(key) && !(key in decls)) problems.push({ key, message: "coverage.lock.json holds a section that no longer exists; any `docs:confirm` removes it" });
  }
  return problems;
}

/** The worklist: agent documents to re-read and confirm, each with what changed. */
export const worklistOf = (problems: Problem[]) => problems.filter((p) => p.worklist);
/** What fails the check. */
export const blockingOf = (problems: Problem[]) => problems.filter((p) => !p.worklist);

/**
 * Re-fingerprint exactly the sections named. Refuses a wildcard, "all", an
 * unknown or undeclared section, and a declaration whose sources do not
 * resolve. Lock entries for sections that no longer exist are dropped.
 */
export function confirmSections(opts: { repoRoot: string; docs: Map<string, string>; coverage: Coverage; lock: Lock; keys: string[]; tree?: Tree }): { lock: Lock; errors: string[] } {
  const { repoRoot, docs, coverage, lock, keys } = opts;
  const tree = opts.tree ?? fsTree(repoRoot);
  const decls = declarationsOf(coverage);
  const errors: string[] = [];
  if (keys.length === 0) errors.push("name at least one section, as <doc>#<heading> (an agent document declared whole: <doc>)");
  const sections = allSections(docs, coverage);
  const dup = duplicates(sections);
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const next: Lock = { sections: {} };
  for (const [k, v] of Object.entries(lock.sections)) if (byKey.has(k) || k in decls) next.sections[k] = v;
  for (const key of keys) {
    // An agent document declared whole is confirmed by the document's own key, with no `#`.
    const wholeDoc = !key.includes("#") && isAgentDoc(key) && byKey.has(key);
    if (/\*/.test(key) || /^all$/i.test(key.trim()) || (!key.includes("#") && !wholeDoc)) {
      errors.push(`"${key}": name each section as <doc>#<heading>, or an agent document declared whole as <doc>; there is no wildcard and no "all"`);
      continue;
    }
    const s = byKey.get(key);
    if (!s || dup.has(key)) {
      errors.push(`"${key}" names no single section`);
      continue;
    }
    const decl = decls[key];
    if (!decl) {
      errors.push(`"${key}" has no entry in coverage.json; declare it before confirming`);
      continue;
    }
    const { entry, problems } = fingerprint(repoRoot, s, decl, tree);
    if (problems.length) {
      errors.push(...problems.map((p) => `"${key}": ${p}`));
      continue;
    }
    next.sections[key] = entry;
  }
  return { lock: sortLock(next), errors };
}

export function sortLock(lock: Lock): Lock {
  const sections: Record<string, LockEntry> = {};
  for (const k of Object.keys(lock.sections).sort()) {
    const e = lock.sections[k];
    const sources: Record<string, string> = {};
    for (const s of Object.keys(e.sources).sort()) sources[s] = e.sources[s];
    sections[k] = { text: e.text, sources };
  }
  return { sections };
}

export const confirmCommand = (keys: string[]) =>
  `pnpm --filter @workspace/overhype-me run docs:confirm ${keys.map((k) => `'${k.replace(/'/g, "'\\''")}'`).join(" ")}`;
