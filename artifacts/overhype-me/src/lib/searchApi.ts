/**
 * @purpose The browser's side of global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): one read, `GET /api/search`, for the nav's suggestions and the results page alike, so a suggestion never shows what results would not. Also where each kind of match leads, and the leading-`#` rule that keeps suggestions to tags.
 * @subsystem public-site
 */
import type { FactSummary, ReactionCounts } from "@workspace/api-client-react";
import { creatorHref } from "@/components/creators/CreatorName";
import { factsTagsHref } from "@/lib/facts-view";

export const SEARCH_TYPES = ["facts", "creators", "tags", "memes", "overhypes"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export interface SearchCreator { handle: string; displayName: string | null; avatarUrl: string | null }
export interface SearchTag { name: string; factCount: number }
export interface SearchMeme { id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number }
export interface SearchOverhype { id: number; slug: string; imageUrl: string; factId: number; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number }

export interface SearchGroup<T> { items: T[]; total: number; next: number | null }
export interface SearchGroups {
  facts?: SearchGroup<FactSummary>;
  creators?: SearchGroup<SearchCreator>;
  tags?: SearchGroup<SearchTag>;
  memes?: SearchGroup<SearchMeme>;
  overhypes?: SearchGroup<SearchOverhype>;
}

/** Suggestions start at this many characters. */
export const SUGGEST_MIN_CHARS = 2;

/** The labels a group carries, singular for one match. */
export const TYPE_LABEL: Record<SearchType, string> = {
  facts: "Facts", creators: "Creators", tags: "Tags", memes: "Memes", overhypes: "Overhypes",
};

/** A query whose first character is `#` asks about tags only. */
export function tagsOnlyQuery(q: string): boolean {
  return q.trimStart().startsWith("#");
}

export const searchKeys = {
  all: ["search"] as const,
  groups: (q: string, type: SearchType | null, limit: number) => ["search", q, type, limit] as const,
};

export async function fetchSearch(q: string, opts: { type?: SearchType | null; limit?: number; offset?: number; signal?: AbortSignal } = {}): Promise<SearchGroups> {
  const p = new URLSearchParams({ q });
  if (opts.type) p.set("type", opts.type);
  if (opts.limit) p.set("limit", String(opts.limit));
  if (opts.offset) p.set("offset", String(opts.offset));
  const res = await fetch(`/api/search?${p.toString()}`, { credentials: "include", signal: opts.signal });
  if (!res.ok) throw new Error("The search didn't load.");
  const body = (await res.json()) as { groups?: SearchGroups };
  if (!body.groups) throw new Error("The search didn't load.");
  return body.groups;
}

/** Where a match leads: the fact, the creator page, the tag's filtered Facts list, the meme, the Overhype. */
export function factHref(f: { id: number }): string { return `/facts/${f.id}`; }
export function tagResultHref(t: SearchTag): string { return factsTagsHref([t.name]); }
export function creatorResultHref(c: SearchCreator): string { return creatorHref(c.handle); }
export function memeHref(m: SearchMeme): string { return `/m/${m.permalinkSlug}`; }
export function overhypeHref(o: SearchOverhype): string { return `/o/${o.slug}`; }

/** The results page's address for a query, optionally one type's full list. */
export function searchHref(q: string, type?: SearchType | null): string {
  const p = new URLSearchParams({ q });
  if (type) p.set("type", type);
  return `/search?${p.toString()}`;
}
