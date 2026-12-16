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
 * `docs/doc-coverage/coverage.lock.json` is tool-written by `docs:confirm`: for
 * each section, the hash of its text and of each declared source at its last
 * confirmation. A symbol or route is hashed over its own tokens as the compiler
 * parses them (comments and formatting do not count); a whole TypeScript file
 * over all its tokens; any other file over its bytes. Text inside a derived
 * region (`<!-- derived: … -->`) is left out of a section's text hash: the
 * region check already ties it to its source.
 *
 * `check:doc-coverage` fails when a section has no entry, an entry names no
 * section, a source is missing or ambiguous, or a section's text or sources
 * differ from its lock. `docs:confirm <doc#section>…` re-fingerprints exactly the
 * sections named — no wildcard, no "all" — and writes only the lock, so a legal
 * confirmation leaves the legal bodies, their generated module and
 * `versions.lock.json` byte-identical.
 *
 * Route recognition follows `scripts/map.mjs`'s Express forms without adopting
 * the map: `<receiver>.<verb>("<literal path>", …handlers)` with at least two
 * arguments, and `<receiver>.route("<literal path>").<verb>(…)`, `<verb>` one of
 * Express's (`get post put patch delete all options head`). The path is the one
 * registered in the file, before any mount prefix.
 */

import ts from "typescript";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { toString as mdastToString } from "mdast-util-to-string";
import { parseMarkdown } from "./help-markdown";

// ── The declarations and the lock ────────────────────────────────────────────

export type Declaration = { covers: string[]; note?: string } | { none: string };
export interface Coverage { sections: Record<string, Declaration> }
export interface LockEntry { text: string; sources: Record<string, string> }
export interface Lock { sections: Record<string, LockEntry> }

/** The legal pages the generator publishes; `docs/legal/README.md` is about them, not one of them. */
export const LEGAL_PAGES = ["copyright.md", "guidelines.md", "privacy.md", "terms.md"];

/** Every covered document, keyed `help/<page>.md`, `manual/<file>.md` or `legal/<page>.md`. */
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

/** Resolve one declared source to its fingerprint, or say plainly why it cannot be. */
export function resolveSource(repoRoot: string, source: string, read: Reader = fsReader(repoRoot)): Resolved {
  const hashAt = source.indexOf("#");
  const path = hashAt === -1 ? source : source.slice(0, hashAt);
  const selector = hashAt === -1 ? null : source.slice(hashAt + 1);
  if (!path || path.startsWith("/") || path.includes("..")) return { ok: false, message: `"${source}" must name a file relative to the repository root` };
  const text = read(path);
  if (text === null) return { ok: false, message: `"${path}" does not exist` };
  if (selector === null) {
    if (!isCode(path)) return { ok: true, hash: sha(text) };
    const whole = parse(path, text);
    return { ok: true, hash: tokenHash(whole, whole) };
  }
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

export interface Problem { key: string; message: string; changed?: string[] }

/** The `##` headings an entry subdivides at third level. */
export function subdividedOf(coverage: Coverage): Set<string> {
  const out = new Set<string>();
  for (const key of Object.keys(coverage.sections)) {
    const m = /^(.+?#[^#]+?) > .+$/.exec(key);
    if (m) out.add(m[1]);
  }
  return out;
}

export function allSections(docs: Map<string, string>, coverage: Coverage): Section[] {
  const sub = subdividedOf(coverage);
  return [...docs].flatMap(([doc, src]) => sectionsOf(doc, src, sub));
}

/** Duplicate headings make a key name two sections: that is ambiguous, and fails. */
function duplicates(sections: Section[]): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const s of sections) (seen.has(s.key) ? dup : seen).add(s.key);
  return dup;
}

export function fingerprint(repoRoot: string, section: Section, decl: Declaration, read: Reader = fsReader(repoRoot)): { entry: LockEntry; problems: string[] } {
  const problems: string[] = [];
  const sources: Record<string, string> = {};
  if ("covers" in decl) {
    if (!Array.isArray(decl.covers) || decl.covers.length === 0) problems.push("a `covers` entry must name at least one source; a section that describes no code is `none` with a reason");
    for (const s of decl.covers ?? []) {
      const r = resolveSource(repoRoot, s, read);
      if (r.ok) sources[s] = r.hash;
      else problems.push(r.message);
    }
  } else if (typeof decl.none !== "string" || !decl.none.trim()) {
    problems.push("a `none` entry needs a one-line reason");
  }
  return { entry: { text: sha(sectionTextForHash(section.text)), sources }, problems };
}

export function checkCoverage(opts: { repoRoot: string; docs: Map<string, string>; coverage: Coverage; lock: Lock }): Problem[] {
  const { repoRoot, docs, coverage, lock } = opts;
  const problems: Problem[] = [];
  const sections = allSections(docs, coverage);
  const dup = duplicates(sections);
  const byKey = new Map(sections.map((s) => [s.key, s]));
  for (const key of dup) problems.push({ key, message: "two sections share this heading, so no entry can name one of them; give one a distinct heading" });
  for (const s of sections) {
    if (dup.has(s.key)) continue;
    const decl = coverage.sections[s.key];
    if (!decl) {
      problems.push({ key: s.key, message: "this section has no entry in docs/doc-coverage/coverage.json: declare what it `covers`, or `none` with a reason" });
      continue;
    }
    const { entry, problems: bad } = fingerprint(repoRoot, s, decl);
    for (const m of bad) problems.push({ key: s.key, message: m });
    if (bad.length) continue;
    const locked = lock.sections[s.key];
    if (!locked) {
      problems.push({ key: s.key, message: "this section has never been confirmed", changed: [] });
      continue;
    }
    const changed: string[] = [];
    if (locked.text !== entry.text) changed.push("the section's own text");
    for (const [src, h] of Object.entries(entry.sources)) {
      if (!(src in locked.sources)) changed.push(`${src} (newly declared)`);
      else if (locked.sources[src] !== h) changed.push(src);
    }
    for (const src of Object.keys(locked.sources)) if (!(src in entry.sources)) changed.push(`${src} (no longer declared)`);
    if (changed.length) problems.push({ key: s.key, message: "changed since it was last confirmed", changed });
  }
  for (const key of Object.keys(coverage.sections)) {
    if (!byKey.has(key)) problems.push({ key, message: "coverage.json names a section that no longer exists; remove or rename the entry" });
  }
  for (const key of Object.keys(lock.sections)) {
    if (!byKey.has(key) && !(key in coverage.sections)) problems.push({ key, message: "coverage.lock.json holds a section that no longer exists; any `docs:confirm` removes it" });
  }
  return problems;
}

/**
 * Re-fingerprint exactly the sections named. Refuses a wildcard, "all", an
 * unknown or undeclared section, and a declaration whose sources do not
 * resolve. Lock entries for sections that no longer exist are dropped.
 */
export function confirmSections(opts: { repoRoot: string; docs: Map<string, string>; coverage: Coverage; lock: Lock; keys: string[] }): { lock: Lock; errors: string[] } {
  const { repoRoot, docs, coverage, lock, keys } = opts;
  const errors: string[] = [];
  if (keys.length === 0) errors.push("name at least one section, as <doc>#<heading>");
  const sections = allSections(docs, coverage);
  const dup = duplicates(sections);
  const byKey = new Map(sections.map((s) => [s.key, s]));
  const next: Lock = { sections: {} };
  for (const [k, v] of Object.entries(lock.sections)) if (byKey.has(k) || k in coverage.sections) next.sections[k] = v;
  for (const key of keys) {
    if (/\*/.test(key) || /^all$/i.test(key.trim()) || !key.includes("#")) {
      errors.push(`"${key}": name each section as <doc>#<heading>; there is no wildcard and no "all"`);
      continue;
    }
    const s = byKey.get(key);
    if (!s || dup.has(key)) {
      errors.push(`"${key}" names no single section`);
      continue;
    }
    const decl = coverage.sections[key];
    if (!decl) {
      errors.push(`"${key}" has no entry in coverage.json; declare it before confirming`);
      continue;
    }
    const { entry, problems } = fingerprint(repoRoot, s, decl);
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
