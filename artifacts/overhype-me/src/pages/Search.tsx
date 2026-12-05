/**
 * @purpose The global search results page `/search` (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): with no query, the box, the member's recent searches and a prompt; with one, every public match grouped by type with a total each and a way to see all of a type, which pages one type at a time (`?type=`). It reads the same search as the nav's suggestions and never writes history: loading a results address is not a submit. An old `/search?q=#tag` address goes to the Facts list filtered to that tag.
 * @subsystem public-site
 */
import type { ReactNode } from "react";
import { Link, Redirect, useSearch } from "wouter";
import { useInfiniteQuery, useQuery, keepPreviousData } from "@tanstack/react-query";
import { ArrowLeft, Clock, Hash, Search as SearchIcon } from "lucide-react";
import type { FactSummary } from "@workspace/api-client-react";
import { factsTagsHref, tagsOnlySearch } from "@/lib/facts-view";
import { Layout } from "@/components/layout/Layout";
import { FactCard } from "@/components/facts/FactCard";
import { LoadMore } from "@/components/ui/LoadMore";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { GlobalSearchBox, useRecentSearches, useSubmitSearch } from "@/components/search/GlobalSearchBox";
import {
  SEARCH_TYPES, TYPE_LABEL, creatorResultHref, fetchSearch, memeHref, overhypeHref, searchHref, searchKeys, tagResultHref,
  type SearchCreator, type SearchGroup, type SearchGroups, type SearchMeme, type SearchOverhype, type SearchTag, type SearchType,
} from "@/lib/searchApi";

/** Rows per group on the grouped page; a type's own page loads this many at a time. */
const GROUP_ROWS = 6;
const TYPE_PAGE = 24;

export default function Search() {
  const params = new URLSearchParams(useSearch());
  const q = (params.get("q") ?? "").trim();
  const rawType = params.get("type");
  const type = (SEARCH_TYPES as readonly string[]).includes(rawType ?? "") ? (rawType as SearchType) : null;
  // A tag is a filter on the Facts list, not a search (plan §4).
  const tagsOnly = tagsOnlySearch(q);
  if (tagsOnly) return <Redirect to={factsTagsHref(tagsOnly)} replace />;

  return (
    <Layout>
      <div className="mx-auto max-w-5xl px-4 py-12">
        <h1 className="mb-6 font-display text-4xl uppercase tracking-widest text-foreground">Search</h1>
        <GlobalSearchBox variant="page" initialQuery={q} autoFocus={!q} />
        {!q ? <EmptySearch /> : type ? <OneType q={q} type={type} /> : <Grouped q={q} />}
      </div>
    </Layout>
  );
}

function EmptySearch() {
  const recent = useRecentSearches();
  const submit = useSubmitSearch();
  return (
    <div className="mt-8 space-y-6" data-testid="search-empty">
      {recent.length > 0 && (
        <div data-testid="recent-searches">
          <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Your recent searches
          </p>
          <div className="flex flex-wrap gap-2">
            {recent.map((query) => (
              <button
                key={query}
                type="button"
                onClick={() => submit(query)}
                className="rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary"
                data-testid="recent-search"
              >
                {query}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-muted-foreground" data-testid="search-prompt">
        Search every public fact, creator, tag, meme and Overhype. Type at least two letters for suggestions, or press Enter for everything.
      </p>
    </div>
  );
}

function Grouped({ q }: { q: string }) {
  const res = useQuery({
    queryKey: searchKeys.groups(q, null, GROUP_ROWS),
    queryFn: ({ signal }) => fetchSearch(q, { limit: GROUP_ROWS, signal }),
    placeholderData: keepPreviousData,
  });
  if (res.isPending) return <Loading />;
  if (res.isError && !res.data) return <Failed onRetry={() => void res.refetch()} />;
  const groups = res.data;
  const total = SEARCH_TYPES.reduce((n, t) => n + (groups[t]?.total ?? 0), 0);
  if (total === 0) return <NoMatches q={q} />;
  return (
    <div className="mt-10 space-y-12" data-testid="search-results">
      {SEARCH_TYPES.filter((t) => (groups[t]?.total ?? 0) > 0).map((t) => (
        <section key={t} aria-labelledby={`search-group-${t}`} data-testid={`search-group-${t}`}>
          <div className="mb-4 flex items-end justify-between border-b-2 border-border pb-3">
            <h2 id={`search-group-${t}`} className="font-display text-2xl uppercase text-foreground">
              {TYPE_LABEL[t]} <span className="font-mono text-base text-muted-foreground">{groups[t]!.total}</span>
            </h2>
            {groups[t]!.total > groups[t]!.items.length && (
              <Link href={searchHref(q, t)} className="text-sm font-medium text-primary hover:underline" data-testid={`search-see-all-${t}`}>
                See all {groups[t]!.total}
              </Link>
            )}
          </div>
          <GroupItems type={t} groups={groups} />
        </section>
      ))}
    </div>
  );
}

function OneType({ q, type }: { q: string; type: SearchType }) {
  const list = useInfiniteQuery({
    queryKey: [...searchKeys.groups(q, type, TYPE_PAGE), "pages"],
    queryFn: ({ pageParam, signal }) => fetchSearch(q, { type, limit: TYPE_PAGE, offset: pageParam, signal }),
    initialPageParam: 0,
    getNextPageParam: (last) => last[type]?.next ?? undefined,
  });
  const back = (
    <Link href={searchHref(q)} className="mt-8 inline-flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground" data-testid="search-all-types">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All results for “{q}”
    </Link>
  );
  if (list.isPending) return <>{back}<Loading /></>;
  if (list.isError && !list.data?.pages.length) return <>{back}<Failed onRetry={() => void list.refetch()} /></>;
  const pages = list.data.pages;
  const merged: SearchGroups = { [type]: { items: pages.flatMap((p) => (p[type]?.items ?? []) as unknown[]), total: pages[0]?.[type]?.total ?? 0, next: null } };
  const total = merged[type]!.total;
  if (total === 0) return <>{back}<NoMatches q={q} type={type} /></>;
  return (
    <>
      {back}
      <section className="mt-6" aria-labelledby="search-one-type" data-testid={`search-type-${type}`}>
        <h2 id="search-one-type" className="mb-4 border-b-2 border-border pb-3 font-display text-2xl uppercase text-foreground">
          {TYPE_LABEL[type]} <span className="font-mono text-base text-muted-foreground">{total}</span>
        </h2>
        <GroupItems type={type} groups={merged} />
        <LoadMore
          hasMore={list.hasNextPage}
          loading={list.isFetchingNextPage || (list.isError && list.isFetching)}
          failed={list.isError}
          onMore={() => void (list.isError && !list.isFetchNextPageError ? list.refetch() : list.fetchNextPage())}
          endText="That's every match."
        />
      </section>
    </>
  );
}

function GroupItems({ type, groups }: { type: SearchType; groups: SearchGroups }) {
  const items = (groups[type] as SearchGroup<unknown> | undefined)?.items ?? [];
  switch (type) {
    case "facts":
      return <div className="space-y-6">{(items as FactSummary[]).map((f) => <FactCard key={f.id} fact={f} />)}</div>;
    case "creators":
      return (
        <ul className="grid gap-3 sm:grid-cols-2">
          {(items as SearchCreator[]).map((c) => (
            <li key={c.handle}>
              <Link href={creatorResultHref(c)} className="flex items-center gap-3 rounded-md border border-border bg-card p-3 hover:border-primary/40" data-testid="search-creator">
                {c.avatarUrl
                  ? <img src={c.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover" />
                  : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-secondary font-bold" aria-hidden="true">{(c.displayName ?? c.handle)[0]?.toUpperCase()}</span>}
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">{c.displayName ?? c.handle}</span>
                  <span className="block truncate font-mono text-xs text-muted-foreground">@{c.handle}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      );
    case "tags":
      return (
        <div className="flex flex-wrap gap-2">
          {(items as SearchTag[]).map((t) => (
            <Link key={t.name} href={tagResultHref(t)} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary/40 hover:text-primary" data-testid="search-tag">
              <Hash className="h-3.5 w-3.5 text-primary" aria-hidden="true" />{t.name}
              <span className="font-mono text-xs text-muted-foreground">{t.factCount}</span>
            </Link>
          ))}
        </div>
      );
    case "memes":
      return <Grid>{(items as SearchMeme[]).map((m) => <Tile key={m.id} href={memeHref(m)} src={m.imageUrl} alt="Meme" testId="search-meme" />)}</Grid>;
    case "overhypes":
      return <Grid>{(items as SearchOverhype[]).map((o) => <Tile key={o.id} href={overhypeHref(o)} src={o.imageUrl} alt="Overhype" testId="search-overhype" />)}</Grid>;
  }
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{children}</div>;
}

function Tile({ href, src, alt, testId }: { href: string; src: string; alt: string; testId: string }) {
  return (
    <Link href={href} className="block overflow-hidden rounded-md bg-white/5" data-testid={testId}>
      <img src={src} alt={alt} loading="lazy" className="aspect-square w-full object-cover" />
    </Link>
  );
}

function Loading() {
  return (
    <div className="mt-10 space-y-6" data-testid="search-loading">
      <p className="text-muted-foreground"><BusyLabel>Searching…</BusyLabel></p>
      {[1, 2, 3].map((i) => <div key={i} className="h-32 animate-pulse rounded-sm border-2 border-border bg-card" />)}
    </div>
  );
}

function Failed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mt-10 py-12 text-center" data-testid="search-error">
      <p className="text-muted-foreground">The search didn't load. Check your connection and try again.</p>
      <button type="button" onClick={onRetry} className="mt-2 underline">Try again</button>
    </div>
  );
}

function NoMatches({ q, type }: { q: string; type?: SearchType }) {
  return (
    <div className="mt-10 rounded-sm border-2 border-dashed border-border bg-card py-16 text-center" data-testid="search-no-matches">
      <SearchIcon className="mx-auto mb-4 h-12 w-12 text-muted-foreground opacity-50" aria-hidden="true" />
      <h2 className="font-display text-2xl uppercase text-muted-foreground">
        No {type ? TYPE_LABEL[type].toLowerCase() : "matches"} for “{q}”
      </h2>
      <p className="mt-2 text-muted-foreground/80">Every word has to appear. Try fewer words, or browse the facts.</p>
      <Link href="/" className="mt-4 inline-block font-medium text-primary hover:underline" data-testid="search-browse-facts">Browse the Facts list</Link>
    </div>
  );
}
