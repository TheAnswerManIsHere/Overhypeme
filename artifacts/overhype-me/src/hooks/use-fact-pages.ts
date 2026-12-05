/**
 * @purpose "Load more" for a fact list (launch Phase 6, increment 6; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §6): pages `GET /api/facts` by the offset and total it returns, in whatever mode the screen asks for — a Facts page tab (Hot Now, G.O.A.T, Freshly Minted, Discover with its seed), a text search, a tag or several tags — and starts again from the first page whenever that mode changes.
 * @subsystem public-site
 */
import { useLayoutEffect, useMemo, useRef } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryKey } from "@tanstack/react-query";
import { getListFactsQueryKey, listFacts, type FactSummary, type ListFactsParams } from "@workspace/api-client-react";

/** Facts per page on the Facts page and Search. */
export const FACT_PAGE_SIZE = 20;

export type FactPages = {
  facts: FactSummary[];
  total: number;
  isLoading: boolean;
  /** The list failed with nothing to show: the screen's error state. */
  error: Error | null;
  hasMore: boolean;
  loadingMore: boolean;
  /** Loading more (or a refresh) failed while facts are on screen: they stay, and Load more tries again. */
  loadMoreFailed: boolean;
  loadMore: () => void;
};

/**
 * A filter change on one screen starts the list again from its first page,
 * even for a filter visited before (PR #1577 round 1). Changing the query key
 * alone only selects another cache entry, which still holds every page it
 * had loaded, and a refresh would fetch them all again. So when the key
 * changes, the request still running for the key being left is cancelled —
 * a late page cannot land after the reset — and the returning key keeps only
 * its first page. The cache itself stays: leaving the screen and coming back
 * keeps the list, and nothing reopens on a skeleton.
 */
export function useFirstPageOnFilterChange(queryKey: QueryKey): void {
  const queryClient = useQueryClient();
  const hash = JSON.stringify(queryKey);
  const last = useRef<{ hash: string; key: QueryKey }>({ hash, key: queryKey });
  useLayoutEffect(() => {
    if (last.current.hash === hash) return;
    void queryClient.cancelQueries({ queryKey: last.current.key, exact: true });
    queryClient.setQueryData<InfiniteData<unknown, unknown>>(queryKey, (data) =>
      data && data.pages.length > 1 ? { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) } : data,
    );
    last.current = { hash, key: queryKey };
    // The hash is the key's identity; the array is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, queryClient]);
}

/**
 * One list of facts, page after page. A fact that a page boundary shifted
 * onto the next page (something new arrived between loads) is shown once.
 */
export function useFactPages(params: Omit<ListFactsParams, "limit" | "offset">, { enabled = true }: { enabled?: boolean } = {}): FactPages {
  const queryKey = [...getListFactsQueryKey(params), "pages"];
  useFirstPageOnFilterChange(queryKey);
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => listFacts({ ...params, limit: FACT_PAGE_SIZE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.length * FACT_PAGE_SIZE;
      return loaded < last.total ? loaded : undefined;
    },
    enabled,
  });

  const facts = useMemo(() => {
    const seen = new Set<number>();
    const out: FactSummary[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const f of page.facts) {
        if (!seen.has(f.id)) { seen.add(f.id); out.push(f); }
      }
    }
    return out;
  }, [query.data]);

  const failed = query.isError ? query.error : null;
  return {
    facts,
    total: query.data?.pages.at(-1)?.total ?? 0,
    isLoading: query.isLoading,
    error: facts.length === 0 ? failed : null,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage || (query.isError && query.isFetching),
    loadMoreFailed: !!failed && facts.length > 0,
    // A failed refresh is retried as a refresh; a failed next page as that page.
    loadMore: () => void (query.isError && !query.isFetchNextPageError ? query.refetch() : query.fetchNextPage()),
  };
}
