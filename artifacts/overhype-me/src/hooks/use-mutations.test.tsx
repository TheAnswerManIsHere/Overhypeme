/**
 * Launch Phase 9, increment 1, review round 2 (PR #1501, finding F1): a
 * comment change refreshes every view that shows the fact's comment count —
 * its comment list, the fact, and the fact lists that feed Home, Top Facts and
 * Search cards — and the fact-list refresh reaches a list fetched with
 * parameters, not only the bare key. Global search (PR #1665 round 1, F2):
 * its grouped results and a type's pages carry fact summaries too.
 */
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { getListFactsQueryKey, getListCommentsQueryKey, getGetFactQueryKey } from "@workspace/api-client-react";
import { useAppMutations } from "./use-mutations";
import { searchKeys } from "@/lib/searchApi";

describe("refreshFactComments", () => {
  it("marks the comment list, the fact and every fact list stale, and nothing unrelated", () => {
    const client = new QueryClient();
    const keys = {
      comments: getListCommentsQueryKey(7, { limit: 3, sort: "top" }),
      fact: getGetFactQueryKey(7),
      homeList: getListFactsQueryKey({ limit: 20, sort: "trending" } as never),
      otherComments: getListCommentsQueryKey(8),
      searchGroups: searchKeys.groups("kick", null, 6),
      searchPages: [...searchKeys.groups("kick", "facts", 24), "pages"],
    };
    for (const k of Object.values(keys)) client.setQueryData(k, { ok: true });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useAppMutations(), { wrapper });

    result.current.refreshFactComments(7);

    const stale = (k: readonly unknown[]) => client.getQueryState(k)?.isInvalidated;
    expect(stale(keys.comments)).toBe(true);
    expect(stale(keys.fact)).toBe(true);
    expect(stale(keys.homeList)).toBe(true);
    expect(stale(keys.searchGroups)).toBe(true);
    expect(stale(keys.searchPages)).toBe(true);
    expect(stale(keys.otherComments)).toBe(false);
  });
});
