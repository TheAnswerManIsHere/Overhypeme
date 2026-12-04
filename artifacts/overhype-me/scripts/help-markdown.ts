/**
 * The markdown machinery both help bundles are generated with (launch Phase
 * 13, increment 5): the admin Manual (`generate-help-content.ts`) and member
 * help (`generate-member-help.ts`). One copy, so a parity or safety fix —
 * above all `assertNoExecutableContent` and `isOnlyComments` — protects both.
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import { toString as mdastToString } from "mdast-util-to-string";
import { visit } from "unist-util-visit";
import GithubSlugger from "github-slugger";

export class GenerationError extends Error {}

export function fail(message: string): never {
  throw new GenerationError(message);
}

export function parseMarkdown(src: string): unknown {
  return unified().use(remarkParse).use(remarkGfm).parse(src);
}

// ── Heading anchors ──────────────────────────────────────────────────────────
// Must match GitHub's algorithm exactly, so a link that works on GitHub works
// in-app and vice versa. `github-slugger` IS that algorithm — notably it keeps
// underscores, which a hand-rolled `[^a-z0-9 -]` strip does not (that mistake
// reports false breakage on any heading containing an identifier).

export interface Section { id: string; title: string; depth: number }

export function collectSections(tree: unknown): Section[] {
  const slugger = new GithubSlugger();
  const sections: Section[] = [];
  visit(tree as never, "heading", (node: { depth: number }) => {
    const title = mdastToString(node as never);
    sections.push({ id: slugger.slug(title), title, depth: node.depth });
  });
  return sections;
}

/**
 * True only if the block is entirely HTML comments and whitespace.
 *
 * A greedy `/^<!--[\s\S]*-->$/` is NOT sufficient: it also accepts
 * `<!-- a --> <b>visible</b> <!-- b -->`, because the `[\s\S]*` swallows the
 * markup between the two comments. `remarkRehype` then drops the whole node
 * while GitHub renders the `<b>` — a rendering-parity break that generation
 * would have waved through.
 */
export function isOnlyComments(raw: string): boolean {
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

// ── Search index ─────────────────────────────────────────────────────────────

export interface SearchEntry { doc: string; section: string; sectionTitle: string; text: string }

/**
 * Rendered-VISIBLE text only, attributed to its nearest preceding heading.
 * `mdastToString` on a link yields its label, never its href — which is the
 * point: indexing hrefs would flood results with `../ai-context/…` tokens on a
 * corpus this link-dense, and an admin cannot see them to search for them.
 *
 * Attribution is established here, during conversion, because section identity
 * comes from headings the same pass is transforming.
 */
export function buildSearchEntries(tree: unknown, docSlug: string, sections: Section[]): SearchEntry[] {
  interface Pos { start: number; end: number }
  const posOf = (n: { position?: { start: { offset?: number }; end: { offset?: number } } }): Pos | null =>
    n.position?.start.offset === undefined || n.position.end.offset === undefined
      ? null
      : { start: n.position.start.offset, end: n.position.end.offset };

  // Headings in DOCUMENT ORDER, at any depth. `collectSections` already walks
  // the whole tree, so pairing by index against top-level children only would
  // desynchronise the moment a heading appeared inside a blockquote or list —
  // every later section would then be attributed to the wrong anchor, and
  // search results would link somewhere unrelated. Matching on source position
  // keeps the two orderings aligned by construction.
  const headings: { section: Section; pos: Pos }[] = [];
  let hIdx = 0;
  visit(tree as never, "heading", (node: never) => {
    const pos = posOf(node);
    const section = sections[hIdx++];
    if (pos && section) headings.push({ section, pos });
  });

  // Visible text only. `html` is deliberately absent: comment nodes are dropped
  // during conversion, so indexing their text would make keywords searchable
  // that an admin cannot see anywhere on the page — decision 14's exact
  // prohibition. `code` IS included: fenced blocks render visibly.
  const chunks: { text: string; at: number }[] = [];
  for (const type of ["text", "inlineCode", "code"] as const) {
    visit(tree as never, type, (node: { value?: string }) => {
      const pos = posOf(node as never);
      if (!pos || !node.value) return;
      // Skip text that IS a heading's own words — the heading title is added
      // to its section explicitly below, and counting it twice would weight it.
      if (headings.some((h) => pos.start >= h.pos.start && pos.end <= h.pos.end)) return;
      chunks.push({ text: node.value, at: pos.start });
    });
  }
  chunks.sort((a, b) => a.at - b.at);

  const entries: SearchEntry[] = [];
  for (let i = 0; i < headings.length; i++) {
    const { section, pos } = headings[i];
    const nextStart = i + 1 < headings.length ? headings[i + 1].pos.start : Infinity;
    const body = chunks
      .filter((c) => c.at >= pos.end && c.at < nextStart)
      .map((c) => c.text);
    const text = [section.title, ...body].join(" ").replace(/\s+/g, " ").trim();
    if (text) entries.push({ doc: docSlug, section: section.id, sectionTitle: section.title, text });
  }
  return entries;
}

// ── HTML ─────────────────────────────────────────────────────────────────────

export const toHtmlProcessor = unified()
  // `allowDangerousHtml` is deliberately NOT set: raw HTML nodes are dropped
  // rather than passed through, which is what makes the no-executable-content
  // property hold for chapters written later by anyone.
  .use(remarkRehype)
  .use(rehypeStringify);

export function toHtml(tree: unknown, sections: Section[]): string {
  const hast = toHtmlProcessor.runSync(tree as never) as { children: unknown[] };
  // Attach heading ids so fragments have something to land on.
  let idx = -1;
  visit(hast as never, "element", (node: { tagName: string; properties: Record<string, unknown> }) => {
    if (/^h[1-6]$/.test(node.tagName)) {
      idx += 1;
      const section = sections[idx];
      if (section) node.properties = { ...node.properties, id: section.id };
    }
  });
  return toHtmlProcessor.stringify(hast as never);
}

/**
 * Asserted on the generator's own output, so it holds for chapters written
 * later by anyone — which review alone does not guarantee.
 */
export function assertNoExecutableContent(html: string, file: string): void {
  const checks: [RegExp, string][] = [
    [/<script[\s>]/i, "<script>"],
    [/<iframe[\s>]/i, "<iframe>"],
    [/<object[\s>]/i, "<object>"],
    [/<embed[\s>]/i, "<embed>"],
    [/\son[a-z]+\s*=/i, "an inline event handler"],
    [/javascript:/i, "a javascript: URL"],
    [/data:text\/html/i, "a data:text/html URL"],
  ];
  for (const [re, label] of checks) {
    if (re.test(html)) fail(`Generated HTML for \`${file}\` contains ${label}.`);
  }
}

export function tsLiteral(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
