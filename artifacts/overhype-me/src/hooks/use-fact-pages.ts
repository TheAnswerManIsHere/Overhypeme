/**
 * @purpose "Load more" for a fact list (launch Phase 6, increment 6; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §6): pages `GET /api/facts` by the offset and total it returns, in whatever mode the screen asks for — newest, top, trending, a text search, a tag or several tags — and starts again from the first page whenever that mode changes.
 * @subsystem public-site
 */
import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getListFactsQueryKey, listFacts, type FactSummary, type ListFactsParams } from "@workspace/api-client-react";

/** Facts per page on Home and Search. */
export const FACT_PAGE_SIZE = 20;

export type FactPages = {
  facts: FactSummary[];
  total: number;
  isLoading: boolean;
  error: Error | null;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
};

/**
 * One list of facts, page after page. The query key carries every filter, so
 * a changed filter is a new list from its first page, never older pages
 * under new ones. A fact that a page boundary shifted onto the next page
 * (something new arrived between loads) is shown once.
 */
export function useFactPages(params: Omit<ListFactsParams, "limit" | "offset">, opts: { enabled?: boolean } = {}): FactPages {
  const query = useInfiniteQuery({
    queryKey: [...getListFactsQueryKey(params), "pages"],
    queryFn: ({ pageParam }) => listFacts({ ...params, limit: FACT_PAGE_SIZE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.length * FACT_PAGE_SIZE;
      return (last.facts?.length ?? 0) === FACT_PAGE_SIZE && loaded < last.total ? loaded : undefined;
    },
    enabled: opts.enabled ?? true,
  });

  const facts = useMemo(() => {
    const seen = new Set<number>();
    const out: FactSummary[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const f of page.facts ?? []) {
        if (!seen.has(f.id)) { seen.add(f.id); out.push(f); }
      }
    }
    return out;
  }, [query.data]);

  return {
    facts,
    total: query.data?.pages.at(-1)?.total ?? 0,
    isLoading: query.isPending && (opts.enabled ?? true),
    error: query.error,
    hasMore: query.hasNextPage,
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => { if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage(); },
  };
}
