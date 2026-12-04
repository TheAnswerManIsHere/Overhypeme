/**
 * The member help bundle: the second output of `generate:help` (launch Phase
 * 13, increment 5; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md).
 *
 * Source: `docs/manual/help/` — `README.md` (the index, whose `## Pages` list
 * is the declared order) and one page per member surface. Output:
 * `src/generated/memberHelp/`.
 *
 * Generation FAILS rather than emit something plausible but wrong when:
 *   - the `## Pages` list and the files on disk disagree;
 *   - a page has no `<!-- support-category: … -->` naming a real contact
 *     category (its "Still stuck? Contact us" link needs one);
 *   - a page links anywhere but another member page, a member-facing site
 *     path, or the open web — so an operator chapter can never ship to
 *     members — or a fragment does not resolve to a heading of its target;
 *   - the source uses markdown outside the member vocabulary;
 *   - a `<HelpTip passage="page#section">` in the app names a section that
 *     does not exist, or whose first paragraph cannot stand alone as a tip;
 *   - the emitted HTML contains anything executable.
 *
 * The tips are the first paragraph of the section they name, emitted into one
 * small separately loaded module: a tip and its page cannot disagree, and a
 * page with closed tips loads no help text at all.
 */

import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { toString as mdastToString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import GithubSlugger from "github-slugger";
import { SUPPORT_CATEGORIES } from "../src/lib/supportCategories";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..", "..");
const HELP_DIR = resolve(REPO_ROOT, "docs", "manual", "help");
const APP_SRC = resolve(__dirname, "..", "src");
const APP_ROUTER = join(APP_SRC, "App.tsx");

/** The public route family. Pages are `${MEMBER_HELP_BASE}/${slug}`. */
const MEMBER_HELP_BASE = "/help";

/** The live site; a link to it is a link to a page of the app. */
const SITE_ORIGIN_RE = /^https:\/\/(?:www\.)?overhype\.me(\/[^\s]*)?$/;

/** A tip is a few sentences beside a control, not a section. */
const TIP_MAX_CHARS = 300;

const ALLOWED_NODES = new Set([
  "root", "heading", "paragraph", "text", "emphasis", "strong", "inlineCode",
  "link", "list", "listItem", "thematicBreak", "break", "html",
]);

export class MemberHelpError extends Error {}

function fail(message: string): never {
  throw new MemberHelpError(message);
}

interface Node {
  type: string;
  depth?: number;
  value?: string;
  url?: string;
  children?: Node[];
  data?: Record<string, unknown>;
}

interface Section { id: string; title: string; depth: number }

function parse(src: string): Node {
  return unified().use(remarkParse).use(remarkGfm).parse(src) as unknown as Node;
}

function sectionsOf(tree: Node): Section[] {
  const slugger = new GithubSlugger();
  const out: Section[] = [];
  visit(tree as never, "heading", (node: Node) => {
    const title = mdastToString(node as never);
    out.push({ id: slugger.slug(title), title, depth: node.depth ?? 1 });
  });
  return out;
}

function isOnlyComments(raw: string): boolean {
  let rest = raw.trim();
  if (rest === "") return false;
  while (rest.length > 0) {
    if (!rest.startsWith("<!--")) return false;
    const end = rest.indexOf("-->");
    if (end === -1) return false;
    rest = rest.slice(end + 3).trim();
  }
  return true;
}

function assertVocabulary(tree: Node, file: string): void {
  visit(tree as never, (node: Node) => {
    if (!ALLOWED_NODES.has(node.type)) {
      fail(`\`help/${file}\` uses markdown member help does not support: \`${node.type}\`. Member pages use headings, paragraphs, lists, emphasis and links only.`);
    }
    if (node.type === "html" && !isOnlyComments(node.value ?? "")) {
      fail(`\`help/${file}\` contains raw HTML that is not a comment: ${(node.value ?? "").trim().slice(0, 80)}.`);
    }
  });
}

function h1Title(tree: Node, file: string): string {
  const h1 = (tree.children ?? []).find((n) => n.type === "heading" && n.depth === 1);
  if (!h1) fail(`\`help/${file}\` has no top-level \`# Title\` heading.`);
  const count = (tree.children ?? []).filter((n) => n.type === "heading" && n.depth === 1).length;
  if (count > 1) fail(`\`help/${file}\` has ${count} top-level headings; a page has one title.`);
  return mdastToString(h1 as never).trim();
}

const CATEGORY_RE = /^<!--\s*support-category:\s*([a-z]+)\s*-->$/;

function supportCategoryOf(tree: Node, file: string): string {
  const first = (tree.children ?? [])[0];
  const m = first?.type === "html" ? CATEGORY_RE.exec((first.value ?? "").trim()) : null;
  if (!m) fail(`\`help/${file}\` must open with \`<!-- support-category: <category> -->\`, which its "Still stuck? Contact us" link uses.`);
  const valid = SUPPORT_CATEGORIES.map((c) => c.value as string);
  if (!valid.includes(m[1])) fail(`\`help/${file}\` names support category \`${m[1]}\`, which is not one of ${valid.join(", ")}.`);
  return m[1];
}

/** The README's `## Pages` list: the declared set and order of member pages. */
function declaredPages(readme: Node): string[] {
  const children = readme.children ?? [];
  const at = children.findIndex((n) => n.type === "heading" && n.depth === 2 && mdastToString(n as never).trim() === "Pages");
  if (at === -1) fail("`help/README.md` has no `## Pages` heading listing the member pages.");
  const list = children.slice(at + 1).find((n) => n.type === "list" || n.type === "heading");
  if (!list || list.type !== "list") fail("`help/README.md`'s `## Pages` heading is not followed by a list.");
  const files: string[] = [];
  for (const item of list.children ?? []) {
    let target: string | null = null;
    visit(item as never, "link", (link: Node) => { if (target === null) target = (link.url ?? "").replace(/^\.\//, ""); });
    if (!target || !/^[a-z0-9-]+\.md$/.test(target)) fail("Every item under `help/README.md`'s `## Pages` must be a link to a page file in the same folder.");
    if (files.includes(target)) fail(`\`help/README.md\` lists \`${target}\` twice.`);
    files.push(target);
  }
  const onDisk = readdirSync(HELP_DIR).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
  const missingFromList = onDisk.filter((f) => !files.includes(f));
  const missingFromDisk = files.filter((f) => !onDisk.includes(f));
  if (missingFromList.length) fail(`Member help page(s) on disk but not in \`help/README.md\`'s list: ${missingFromList.join(", ")}`);
  if (missingFromDisk.length) fail(`Member help page(s) listed in \`help/README.md\` but absent from disk: ${missingFromDisk.join(", ")}`);
  return files;
}

/**
 * The member-facing first path segments, read from the router's literal
 * routes. A link to a site path must start with one of them, and never with
 * `admin` — operator screens are not member help's to point at.
 */
function memberRouteRoots(): Set<string> {
  const src = readFileSync(APP_ROUTER, "utf8");
  const roots = new Set<string>(["", "help"]);
  for (const m of src.matchAll(/<Route\s+path="\/([^"/:?]*)/g)) {
    if (m[1] !== "admin") roots.add(m[1]);
  }
  // The generated legal pages are routed by slug from a list, not literally.
  const legal = join(APP_SRC, "generated", "legal");
  if (existsSync(legal)) {
    for (const f of readdirSync(legal)) {
      const body = statSync(join(legal, f)).isFile() ? readFileSync(join(legal, f), "utf8") : "";
      for (const s of body.matchAll(/LEGAL_SLUGS\s*=\s*\[([^\]]*)\]/g)) {
        for (const q of s[1].matchAll(/"([a-z0-9-]+)"/g)) roots.add(q[1]);
      }
    }
  }
  return roots;
}

function rewriteLinks(tree: Node, file: string, anchors: Map<string, Set<string>>, slugOf: Map<string, string>, roots: Set<string>): void {
  visit(tree as never, "link", (node: Node) => {
    const url = node.url ?? "";
    // A page of the site is written as its live address, so the link works on
    // GitHub and passes the docs link check; in the app it is an in-app link.
    const site = SITE_ORIGIN_RE.exec(url);
    if (site) {
      const path = site[1] || "/";
      const first = path.split(/[/?#]/)[1] ?? "";
      if (first === "admin" || first === "api" || !roots.has(first)) {
        fail(`\`help/${file}\` links to \`${url}\`, which is not a member-facing page of the site.`);
      }
      node.url = path;
      node.data = { ...(node.data ?? {}), hProperties: { "data-app-link": path } };
      return;
    }
    if (/^https:\/\//.test(url) || url.startsWith("mailto:")) {
      node.data = { ...(node.data ?? {}), hProperties: { target: "_blank", rel: "noopener noreferrer" } };
      return;
    }
    const hashAt = url.indexOf("#");
    const target = hashAt === -1 ? url : url.slice(0, hashAt);
    const fragment = hashAt === -1 ? "" : url.slice(hashAt + 1);

    if (target.startsWith("/")) {
      fail(`\`help/${file}\` links to \`${url}\`. Write a page of the site as its live address, \`https://overhype.me${url}\`, so the link also works on GitHub.`);
    }

    const cleaned = target.replace(/^\.\//, "");
    let destSlug: string | undefined;
    if (cleaned === "" ) {
      destSlug = file === "README.md" ? "" : slugOf.get(file);
    } else if (cleaned === "README.md") {
      destSlug = "";
    } else if (/^[a-z0-9-]+\.md$/.test(cleaned)) {
      destSlug = slugOf.get(cleaned);
    }
    if (destSlug === undefined) {
      fail(`\`help/${file}\` links to \`${url}\`. Member help may link only to another member help page, a member-facing site path, or an https:// address — never to an operator chapter or a repository file.`);
    }
    if (fragment && !anchors.get(destSlug)?.has(fragment)) {
      fail(`\`help/${file}\` links to \`${url}\`, but \`#${fragment}\` is not a heading of that page.`);
    }
    const path = destSlug === "" ? MEMBER_HELP_BASE : `${MEMBER_HELP_BASE}/${destSlug}`;
    node.url = `${path}${fragment ? `#${fragment}` : ""}`;
    node.data = { ...(node.data ?? {}), hProperties: { "data-help-page": destSlug, "data-help-fragment": fragment } };
  });
}

const toHtmlProcessor = unified().use(remarkRehype).use(rehypeStringify);

function toHtml(tree: Node, sections: Section[]): string {
  const hast = toHtmlProcessor.runSync(tree as never) as never;
  let idx = -1;
  visit(hast, "element", (node: { tagName: string; properties: Record<string, unknown> }) => {
    if (/^h[1-6]$/.test(node.tagName)) {
      idx += 1;
      const s = sections[idx];
      if (s) node.properties = { ...node.properties, id: s.id };
    }
  });
  return toHtmlProcessor.stringify(hast);
}

function assertNoExecutableContent(html: string, file: string): void {
  const checks: [RegExp, string][] = [
    [/<script[\s>]/i, "<script>"], [/<iframe[\s>]/i, "<iframe>"], [/<object[\s>]/i, "<object>"],
    [/<embed[\s>]/i, "<embed>"], [/\son[a-z]+\s*=/i, "an inline event handler"],
    [/javascript:/i, "a javascript: URL"], [/data:text\/html/i, "a data:text/html URL"],
  ];
  for (const [re, label] of checks) if (re.test(html)) fail(`Generated member help for \`help/${file}\` contains ${label}.`);
}

/** Each section's visible text, for search; the index page is not indexed. */
function searchEntries(tree: Node, slug: string, sections: Section[]): { doc: string; section: string; sectionTitle: string; text: string }[] {
  const out: { doc: string; section: string; sectionTitle: string; text: string }[] = [];
  let current: { section: Section; parts: string[] } | null = null;
  let hIdx = -1;
  const flush = () => {
    if (current && current.section.depth >= 2) {
      out.push({ doc: slug, section: current.section.id, sectionTitle: current.section.title, text: [current.section.title, ...current.parts].join(" ").replace(/\s+/g, " ").trim() });
    }
  };
  for (const child of tree.children ?? []) {
    if (child.type === "heading") {
      flush();
      hIdx += 1;
      current = { section: sections[hIdx], parts: [] };
    } else if (current && child.type !== "html") {
      current.parts.push(mdastToString(child as never));
    }
  }
  flush();
  return out;
}

/** The first paragraph directly under each `##`/`###` heading: the passages a tip may show. */
function passagesOf(tree: Node, sections: Section[]): Map<string, { text: string; node: Node | null }> {
  const out = new Map<string, { text: string; node: Node | null }>();
  const children = tree.children ?? [];
  let hIdx = -1;
  for (let i = 0; i < children.length; i++) {
    if (children[i].type !== "heading") continue;
    hIdx += 1;
    const s = sections[hIdx];
    if (!s || s.depth < 2) continue;
    const next = children[i + 1];
    out.set(s.id, { text: next?.type === "paragraph" ? mdastToString(next as never).replace(/\s+/g, " ").trim() : "", node: next?.type === "paragraph" ? next : null });
  }
  return out;
}

/** Every `<HelpTip passage="page#section">` in the app's source. */
function tipsUsedInApp(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const abs = join(dir, entry);
      if (statSync(abs).isDirectory()) {
        if (entry === "generated" || entry === "node_modules") continue;
        walk(abs);
      } else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) {
        const src = readFileSync(abs, "utf8");
        for (const m of src.matchAll(/<HelpTip\b[^>]*?\bpassage=(["'{])/g)) {
          const rest = src.slice((m.index ?? 0) + m[0].length - 1);
          const lit = /^"([^"]+)"/.exec(rest) ?? /^'([^']+)'/.exec(rest);
          if (!lit) fail(`\`${relative(REPO_ROOT, abs)}\` gives a <HelpTip> a passage that is not a string literal; tips must name their passage literally so generation can check it.`);
          used.set(lit[1], [...(used.get(lit[1]) ?? []), relative(REPO_ROOT, abs)]);
        }
      }
    }
  };
  walk(APP_SRC);
  return used;
}

function tsLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Builds every file of `src/generated/memberHelp/`, keyed by path within it. */
export function buildMemberHelp(banner: string): Map<string, string> {
  const readmeSrc = readFileSync(join(HELP_DIR, "README.md"), "utf8");
  const readme = parse(readmeSrc);
  assertVocabulary(readme, "README.md");
  const files = declaredPages(readme);

  const slugOf = new Map<string, string>(files.map((f) => [f, f.replace(/\.md$/, "")]));
  slugOf.set("README.md", "");

  const parsed: { file: string; slug: string; tree: Node; sections: Section[]; title: string; category: string | null }[] = [];
  const anchors = new Map<string, Set<string>>();
  const readmeSections = sectionsOf(readme);
  anchors.set("", new Set(readmeSections.map((s) => s.id)));
  parsed.push({ file: "README.md", slug: "", tree: readme, sections: readmeSections, title: h1Title(readme, "README.md"), category: null });

  for (const file of files) {
    const tree = parse(readFileSync(join(HELP_DIR, file), "utf8"));
    assertVocabulary(tree, file);
    const sections = sectionsOf(tree);
    const slug = slugOf.get(file)!;
    anchors.set(slug, new Set(sections.map((s) => s.id)));
    parsed.push({ file, slug, tree, sections, title: h1Title(tree, file), category: supportCategoryOf(tree, file) });
  }

  // Tips are read before links are rewritten, from the source paragraphs.
  const passages = new Map<string, Map<string, { text: string; node: Node | null }>>();
  for (const p of parsed) if (p.slug !== "") passages.set(p.slug, passagesOf(p.tree, p.sections));
  const tips: Record<string, { text: string; page: string; section: string; title: string }> = {};
  const used = tipsUsedInApp();
  for (const [id, where] of [...used].sort(([a], [b]) => a.localeCompare(b))) {
    const [page, section] = id.split("#");
    const passage = section ? passages.get(page)?.get(section) : undefined;
    if (!passage) fail(`<HelpTip passage="${id}"> (in ${where.join(", ")}) names a section that does not exist in member help.`);
    if (!passage.node || !passage.text) fail(`<HelpTip passage="${id}"> names a section with no opening paragraph to show.`);
    let hasLink = false;
    visit(passage.node as never, "link", () => { hasLink = true; });
    if (hasLink) fail(`<HelpTip passage="${id}">: the section's opening paragraph contains a link, which a tip cannot carry. Move the link to a later paragraph.`);
    if (passage.text.length > TIP_MAX_CHARS) fail(`<HelpTip passage="${id}">: the opening paragraph is ${passage.text.length} characters; a tip is at most ${TIP_MAX_CHARS}. Shorten it.`);
    const title = [...(parsed.find((p) => p.slug === page)?.sections ?? [])].find((s) => s.id === section)!.title;
    tips[id] = { text: passage.text, page, section, title };
  }

  const roots = memberRouteRoots();
  const out = new Map<string, string>();
  const index: ReturnType<typeof searchEntries> = [];
  for (const p of parsed) {
    rewriteLinks(p.tree, p.file, anchors, slugOf, roots);
    const html = toHtml(p.tree, p.sections);
    assertNoExecutableContent(html, p.file);
    out.set(`content/${p.slug === "" ? "_index" : p.slug}.ts`, `${banner}\nexport const html = ${tsLiteral(html)};\n`);
    if (p.slug !== "") index.push(...searchEntries(p.tree, p.slug, p.sections));
  }

  const manifest = parsed.filter((p) => p.slug !== "").map((p) => ({
    slug: p.slug, title: p.title, supportCategory: p.category,
    sections: p.sections.filter((s) => s.depth === 2),
  }));

  out.set("manifest.ts", `${banner}
export interface MemberHelpSection { id: string; title: string; depth: number }
export interface MemberHelpPageMeta {
  slug: string;
  title: string;
  /** The contact category "Still stuck? Contact us" opens with. */
  supportCategory: string;
  sections: MemberHelpSection[];
}

export const MEMBER_HELP_INDEX_TITLE = ${JSON.stringify(parsed[0].title)};

export const MEMBER_HELP_PAGES: MemberHelpPageMeta[] = ${tsLiteral(manifest)};

export function findMemberHelpPage(slug: string): MemberHelpPageMeta | undefined {
  return MEMBER_HELP_PAGES.find((p) => p.slug === slug);
}
`);

  const loaders = parsed
    .map((p) => `  ${JSON.stringify(p.slug)}: () => import("./content/${p.slug === "" ? "_index" : p.slug}"),`)
    .join("\n");
  out.set("content.ts", `${banner}
/** One chunk per page, loaded when that page is shown. */
const LOADERS: Record<string, () => Promise<{ html: string }>> = {
${loaders}
};

export function loadMemberHelpContent(slug: string): Promise<{ html: string }> | undefined {
  return LOADERS[slug]?.();
}
`);

  out.set("searchIndex.ts", `${banner}
export interface MemberHelpSearchEntry { doc: string; section: string; sectionTitle: string; text: string }

export const MEMBER_HELP_SEARCH_INDEX: MemberHelpSearchEntry[] = ${tsLiteral(index)};
`);

  const ids = Object.keys(tips);
  out.set("tipIds.ts", `${banner}
/**
 * The passages the app's <HelpTip>s name, and nothing else. Ordinary pages
 * import only this file, which carries no help text: a tip's words load when
 * it is opened.
 */
export const MEMBER_TIP_IDS = ${tsLiteral(ids)} as const;

export type MemberTipId = (typeof MEMBER_TIP_IDS)[number];

export interface MemberTip { text: string; page: string; section: string; title: string }

export function loadMemberTip(id: MemberTipId): Promise<MemberTip> {
  return import("./tips").then((m) => m.MEMBER_TIPS[id]);
}
`);
  out.set("tips.ts", `${banner}
import type { MemberTip } from "./tipIds";

/** Each tip is the opening paragraph of the help section it names. */
export const MEMBER_TIPS: Record<string, MemberTip> = ${tsLiteral(tips)};
`);

  return out;
}
