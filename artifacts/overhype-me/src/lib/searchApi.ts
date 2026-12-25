/**
 * @purpose The browser's side of global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): one read, `GET /api/search`, for the nav's suggestions and the results page alike, so a suggestion never shows what results would not. Also where each kind of match leads, and the leading-`#` rule that keeps suggestions to tags.
 * @subsystem public-site
 */
import type { FactSummary, ReactionCounts } from "@workspace/api-client-react";
import { creatorHref } from "@/components/creators/CreatorName";
import { factsTagsHref } from "@/lib/facts-view";

export const SEARCH_TYPES = ["facts", "creators", "tags", "overhypes", "ai-images"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

// The wire shapes of `GET /api/search`, mirroring artifacts/api-server/src/lib/globalSearch.ts
// (hand-written, as the creator page's are in components/creators/creatorApi.ts).
export interface SearchCreator { handle: string; displayName: string | null; avatarUrl: string | null; legendary?: boolean }
export interface SearchTag { name: string; factCount: number }
export interface SearchOverhype { id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; madeWithAi?: boolean }
export interface SearchAiImage { id: number; slug: string; imageUrl: string; factId: number; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; maxed?: boolean }

export interface SearchGroup<T> { items: T[]; total: number; next: number | null }
export interface SearchGroups {
  facts?: SearchGroup<FactSummary>;
  creators?: SearchGroup<SearchCreator>;
  tags?: SearchGroup<SearchTag>;
  overhypes?: SearchGroup<SearchOverhype>;
  "ai-images"?: SearchGroup<SearchAiImage>;
}

/** Suggestions start at this many characters. */
export const SUGGEST_MIN_CHARS = 2;

/** Each type's label, as a group's heading and a suggestion's. */
export const TYPE_LABEL: Record<SearchType, string> = {
  facts: "Facts", creators: "Creators", tags: "Tags", overhypes: "Overhypes", "ai-images": "AI Images",
};

/** A query whose first character is `#` asks about tags only. */
export function tagsOnlyQuery(q: string): boolean {
  return q.trimStart().startsWith("#");
}

export function isSearchType(x: unknown): x is SearchType {
  return typeof x === "string" && (SEARCH_TYPES as readonly string[]).includes(x);
}

/** One match with its type, for code that handles several types together. */
export type SearchItem =
  | { type: "facts"; item: FactSummary }
  | { type: "creators"; item: SearchCreator }
  | { type: "tags"; item: SearchTag }
  | { type: "overhypes"; item: SearchOverhype }
  | { type: "ai-images"; item: SearchAiImage };

/** One type's rows, tagged with the type. */
export type SearchRows = { [K in SearchType]: { type: K; items: NonNullable<SearchGroups[K]>["items"] } }[SearchType];

/** A type's rows across pages, as `SearchRows`: the one place the per-type pairing is asserted. */
export function rowsOf(type: SearchType, pages: readonly SearchGroups[]): SearchRows {
  return { type, items: pages.flatMap((p) => (p[type]?.items ?? []) as unknown[]) } as SearchRows;
}

/** The letter a creator without a picture shows. */
export function creatorInitial(c: SearchCreator): string {
  return (c.displayName ?? c.handle)[0]?.toUpperCase() ?? "";
}

export const searchKeys = {
  /** Every search read: refreshed whenever something its fact summaries show changes (a comment). */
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

/** Where a match leads: the fact, the creator page, the tag's filtered Facts list, the Overhype, the AI Image. */
export function factHref(f: { id: number }): string { return `/facts/${f.id}`; }
export function tagResultHref(t: SearchTag): string { return factsTagsHref([t.name]); }
export function creatorResultHref(c: SearchCreator): string { return creatorHref(c.handle); }
export function overhypeHref(m: SearchOverhype): string { return `/o/${m.permalinkSlug}`; }
export function aiImageHref(o: SearchAiImage): string { return `/i/${o.slug}`; }

/** The results page's address for a query, optionally one type's full list. */
export function searchHref(q: string, type?: SearchType | null): string {
  const p = new URLSearchParams({ q });
  if (type) p.set("type", type);
  return `/search?${p.toString()}`;
}
