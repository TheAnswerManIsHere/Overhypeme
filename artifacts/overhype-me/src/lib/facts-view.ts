/**
 * @purpose The Facts page's view as an address (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §5): `view=trending`, `tags=a,b` and `q=words` on `/`. One reader and one writer, so every link to a filtered Facts list — a tag on a fact card, an old `/search?q=#tag` address — says the same thing.
 * @subsystem public-site
 */
import { normalizeHashtag } from "@workspace/api-zod";

export type FactsView = { trending: boolean; tags: string[]; q: string };

/** At most this many tags count, as the server applies (routes/facts.ts). */
const MAX_TAGS = 10;

/** Tags as the catalogue stores them, each once, at most ten. */
function normalizeTags(raw: string[]): string[] {
  return [...new Set(raw.map(normalizeHashtag).filter(Boolean))].slice(0, MAX_TAGS);
}

export function readFactsView(search: string): FactsView {
  const p = new URLSearchParams(search);
  const tags = normalizeTags((p.get("tags") ?? "").split(","));
  return { trending: p.get("view") === "trending", tags, q: p.get("q") ?? "" };
}

/** The address of a Facts view; the plain feed is `/`. */
export function factsViewHref({ trending, tags, q }: Partial<FactsView>): string {
  const p = new URLSearchParams();
  if (tags?.length) p.set("tags", tags.join(","));
  else if (trending) p.set("view", "trending");
  if (q?.trim()) p.set("q", q);
  const qs = p.toString();
  return qs ? `/?${qs}` : "/";
}

/** The Facts list filtered to one tag. */
export function tagHref(tag: string): string {
  return factsViewHref({ tags: normalizeTags([tag]) });
}

/**
 * An old search address that only names tags (`#ninja`, `#ninja #kicks`)
 * as the Facts view it now means; null when it is a search for words.
 */
export function tagsOnlySearch(q: string): string[] | null {
  const words = q.trim().split(/\s+/).filter(Boolean);
  if (!words.length || !words.every((w) => w.startsWith("#"))) return null;
  const tags = normalizeTags(words);
  return tags.length ? tags : null;
}
