/**
 * @purpose Search history's one write point and its read-back (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): the submit — Enter in the search box, or choosing a recent search — records the query for a signed-in member, then opens the results page; nothing else writes history (not typing, a suggestion, a list filter or loading a results address). Recent searches are a signed-in member's newest few; a visitor has none and asks for none.
 * @subsystem public-site
 */
import { useMemo } from "react";
import { useLocation } from "wouter";
import { MAX_QUERY_LENGTH } from "@workspace/api-zod";
import { useAuth } from "@workspace/replit-auth-web";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { useAppMutations } from "@/hooks/use-mutations";
import { searchHref } from "@/lib/searchApi";

/** Recent searches shown; the server keeps twenty. */
const RECENT_SHOWN = 8;

/** The submit: records the query (a visitor's is not kept), then opens its results. False for a blank query. */
export function useSubmitSearch(): (query: string) => boolean {
  const [, setLocation] = useLocation();
  const { isAuthenticated } = useAuth();
  const { recordSearch } = useAppMutations();
  return (query: string) => {
    const trimmed = query.trim().slice(0, MAX_QUERY_LENGTH);
    if (!trimmed) return false;
    if (isAuthenticated) recordSearch.mutate({ data: { query: trimmed } });
    setLocation(searchHref(trimmed));
    return true;
  };
}

/** A signed-in member's recent searches, newest first; none for a visitor. */
export function useRecentSearches(): string[] {
  const { isAuthenticated } = useAuth();
  const { data: profile } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, retry: false, staleTime: 60_000 },
  });
  const history = isAuthenticated ? profile?.searchHistory : undefined;
  return useMemo(() => (history ?? []).slice(0, RECENT_SHOWN), [history]);
}
