import { useEffect, useState } from "react";
import { Redirect } from "wouter";
import { factsViewHref, tagsOnlySearch } from "@/lib/facts-view";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { FactCard } from "@/components/facts/FactCard";
import { LoadMore } from "@/components/ui/LoadMore";
import { Input } from "@/components/ui/Input";
import { Clock, Search as SearchIcon } from "lucide-react";
import { useAppMutations } from "@/hooks/use-mutations";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useFactPages } from "@/hooks/use-fact-pages";

/** Recent searches shown on the search screen; the server keeps twenty. */
const RECENT_SHOWN = 8;

export default function Search() {
  const queryParams = new URLSearchParams(window.location.search);
  const initialQuery = queryParams.get("q") || "";
  // A tag is a filter on the Facts list, not a search (plan
  // PLAN_SEARCH_AND_FILTER.md §4): an old `/search?q=#tag` address goes there.
  const tagsOnly = tagsOnlySearch(initialQuery);
  if (tagsOnly) return <Redirect to={factsViewHref({ tags: tagsOnly })} replace />;
  return <SearchPage initialQuery={initialQuery} />;
}

function SearchPage({ initialQuery }: { initialQuery: string }) {
  
  const [inputValue, setInputValue] = useState(initialQuery);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQuery);
  
  const { recordSearch } = useAppMutations();

  // Extract hashtag if query starts with #
  const isHashtagSearch = debouncedSearch.startsWith("#");
  const searchQuery = isHashtagSearch ? "" : debouncedSearch;
  const hashtagQuery = isHashtagSearch ? debouncedSearch.slice(1) : "";

  const pages = useFactPages({
    search: searchQuery || undefined,
    hashtag: hashtagQuery || undefined,
    sort: "newest",
  });
  const { facts, total, isLoading } = pages;

  // A member's recent searches, newest first, each one tap from running again
  // (launch Phase 6, increment 6; the Library keeps the full list).
  const { isAuthenticated } = useAuth();
  const { data: profile } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, retry: false, staleTime: 60_000 },
  });
  const recent = isAuthenticated ? (profile?.searchHistory ?? []).slice(0, RECENT_SHOWN) : [];

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(inputValue);
      // Record search history if there's a valid query
      if (inputValue.trim().length > 2) {
        recordSearch.mutate({ data: { query: inputValue.trim() } });
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [inputValue, recordSearch]);

  return (
    <Layout>
      <div className="max-w-5xl mx-auto px-4 py-12">
        <div className="mb-12">
          <h1 className="text-4xl font-display uppercase tracking-widest text-foreground mb-6">Search Database</h1>
          <Input 
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Type to search..."
            icon={<SearchIcon className="w-6 h-6" />}
            className="h-16 text-xl font-bold bg-card border-border"
          />
          {inputValue.trim() === "" && recent.length > 0 && (
            <div className="mt-4" data-testid="recent-searches">
              <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
                <Clock className="h-3.5 w-3.5" /> Your recent searches
              </p>
              <div className="flex flex-wrap gap-2">
                {recent.map((query) => (
                  <button
                    key={query}
                    type="button"
                    onClick={() => setInputValue(query)}
                    className="rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary"
                    data-testid="recent-search"
                  >
                    {query}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-8">
          <div className="border-b-2 border-border pb-4 flex justify-between items-end">
            <h2 className="text-xl font-display text-muted-foreground uppercase">
              {isLoading ? <BusyLabel>Searching...</BusyLabel> : `Results (${total})`}
            </h2>
          </div>

          {isLoading && (
            <div className="space-y-6">
              {[1, 2, 3].map(i => (
                <div key={i} className="h-40 bg-card border-2 border-border rounded-sm animate-pulse" />
              ))}
            </div>
          )}

          {!isLoading && pages.error && (
            <div className="text-center py-12" data-testid="search-error">
              <p className="text-muted-foreground">The search didn't load. Check your connection and try again.</p>
            </div>
          )}

          {!isLoading && facts.length > 0 && (
            <div className="space-y-6">
              {facts.map(fact => (
                <FactCard key={fact.id} fact={fact} />
              ))}
              <LoadMore hasMore={pages.hasMore} loading={pages.loadingMore} failed={pages.loadMoreFailed} onMore={pages.loadMore} endText="That's every match." />
            </div>
          )}

          {!isLoading && !pages.error && facts.length === 0 && (
            <div className="text-center py-20 bg-card border-2 border-dashed border-border rounded-sm">
              <SearchIcon className="w-12 h-12 text-muted-foreground mx-auto mb-4 opacity-50" />
              <h3 className="text-2xl font-display uppercase text-muted-foreground">No matches found</h3>
              <p className="text-muted-foreground/80 mt-2">These records have been expunged from the database.</p>
            </div>
          )}
        </div>
      </div>
    </Layout>
  );
}
