/**
 * @purpose The Facts page's view as an address (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §5): `view=trending`, `tags=a,b` and `q=words` on `/`. One reader and one writer, so every link to a filtered Facts list — a tag on a fact card, an old `/search?q=#tag` address — says the same thing.
 * @subsystem public-site
 */

export type FactsView = { trending: boolean; tags: string[]; q: string };

/** At most this many tags count, as the server applies (routes/facts.ts). */
const MAX_TAGS = 10;

/** A tag as the catalogue stores it: lowercase letters and digits. */
function tagName(raw: string): string {
  return raw.replace(/^#+/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function readFactsView(search: string): FactsView {
  const p = new URLSearchParams(search);
  const tags = [...new Set((p.get("tags") ?? "").split(",").map(tagName).filter(Boolean))].slice(0, MAX_TAGS);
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
  return factsViewHref({ tags: [tagName(tag)] });
}

/**
 * An old search address that only names tags (`#ninja`, `#ninja #kicks`)
 * as the Facts view it now means; null when it is a search for words.
 */
export function tagsOnlySearch(q: string): string[] | null {
  const words = q.trim().split(/\s+/).filter(Boolean);
  if (!words.length || !words.every((w) => w.startsWith("#"))) return null;
  const tags = [...new Set(words.map(tagName).filter(Boolean))];
  return tags.length ? tags.slice(0, MAX_TAGS) : null;
}
