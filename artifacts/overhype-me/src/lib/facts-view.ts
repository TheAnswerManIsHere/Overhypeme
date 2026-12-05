/**
 * @purpose The Facts page's filter as part of its address (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §5, on Issue #1616's tab addresses): `tags=a,b` and `q=words` in the query of whichever tab is open, so a filtered view can be shared and Back and reload restore it. One reader and one writer, so every link to a filtered Facts list — a tag on a fact card, an old `/search?q=#tag` address — says the same thing. Other query parameters (a share link's name and pronouns) are kept.
 * @subsystem public-site
 */
import { normalizeHashtag } from "@workspace/api-zod";

export type FactsFilter = { tags: string[]; q: string };

/** At most this many tags count, as the server applies (routes/facts.ts). */
const MAX_TAGS = 10;

/** Tags as the catalogue stores them, each once, at most ten. */
function normalizeTags(raw: string[]): string[] {
  return [...new Set(raw.map(normalizeHashtag).filter(Boolean))].slice(0, MAX_TAGS);
}

export function readFactsFilter(search: string): FactsFilter {
  const p = new URLSearchParams(search);
  return { tags: normalizeTags((p.get("tags") ?? "").split(",")), q: p.get("q") ?? "" };
}

/** A query string carrying the filter, keeping every other parameter; empty for none. */
export function withFactsFilter(search: string, { tags, q }: FactsFilter): string {
  const p = new URLSearchParams(search);
  if (tags.length) p.set("tags", tags.join(",")); else p.delete("tags");
  if (q.trim()) p.set("q", q); else p.delete("q");
  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

/** The Facts page filtered to these tags; the bare address opens the right tab and keeps the query. */
export function factsTagsHref(tags: string[]): string {
  return `/${withFactsFilter("", { tags: normalizeTags(tags), q: "" })}`;
}

/** The Facts list filtered to one tag. */
export function tagHref(tag: string): string {
  return factsTagsHref([tag]);
}

/**
 * An old search address that only names tags (`#ninja`, `#ninja #kicks`)
 * as the Facts filter it now means; null when it is a search for words.
 */
export function tagsOnlySearch(q: string): string[] | null {
  const words = q.trim().split(/\s+/).filter(Boolean);
  if (!words.length || !words.every((w) => w.startsWith("#"))) return null;
  const tags = normalizeTags(words);
  return tags.length ? tags : null;
}
