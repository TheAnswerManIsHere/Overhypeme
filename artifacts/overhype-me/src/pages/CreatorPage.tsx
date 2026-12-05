/**
 * @purpose A member's public creator page, `/@handle` (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): their name, chosen pronouns, member since, counts and reactions received, and what they have made public — memes, Overhypes and approved facts — newest first with "Load more". An old handle in its hold moves to the current one; an unknown handle, or an account suspended, leaving or gone, is simply not found.
 * @subsystem studio
 *
 * What is listed is the server's (`GET /api/creators/:handle/:kind`, the
 * privacy rule's "listable to the public"): this page shows what it is given.
 */
import { useEffect, useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertCircle, UserX } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { UserAvatar } from "@/components/UserAvatar";
import { FactCard } from "@/components/facts/FactCard";
import { LoadMore } from "@/components/ui/LoadMore";
import { useFirstPageOnFilterChange } from "@/hooks/use-fact-pages";
import { displayPronouns } from "@/lib/pronouns";
import {
  creatorKeys, fetchCreator, fetchCreatorItems,
  type Creator, type CreatorListKind, type CreatorMeme, type CreatorOverhype,
} from "@/components/creators/creatorApi";
import type { FactSummary } from "@workspace/api-client-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { ListFilter } from "@/components/ui/ListFilter";
import { MAX_QUERY_LENGTH } from "@workspace/api-zod";

const TABS: Array<{ kind: CreatorListKind; label: string; listName: string }> = [
  { kind: "memes", label: "Memes", listName: "these memes" },
  { kind: "overhypes", label: "Overhypes", listName: "these Overhypes" },
  { kind: "facts", label: "Facts", listName: "these facts" },
];

function memberSince(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export default function CreatorPage() {
  const params = useParams<{ handle: string }>();
  const handle = (params.handle ?? "").toLowerCase();
  const [, setLocation] = useLocation();
  const query = useQuery({ queryKey: creatorKeys.creator(handle), queryFn: () => fetchCreator(handle), enabled: !!handle, retry: 1 });

  // An old handle still in its hold: move to the current one, replacing history.
  useEffect(() => {
    if (query.data?.kind === "redirect") setLocation(`/@${query.data.handle}`, { replace: true });
  }, [query.data, setLocation]);

  useEffect(() => {
    if (query.data?.kind === "creator") {
      const c = query.data.creator;
      document.title = `${c.displayName ?? `@${c.handle}`} (@${c.handle}) · overhype.me`;
    }
  }, [query.data]);

  if (query.isPending || query.data?.kind === "redirect") {
    return <Layout><div className="flex h-[50vh] items-center justify-center" data-testid="creator-loading"><div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div></Layout>;
  }
  if (query.isError) {
    return (
      <Layout>
        <div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid="creator-error">
          <AlertCircle className="mx-auto mb-4 h-12 w-12 text-destructive" />
          <h1 className="font-display text-3xl uppercase">This page didn't load</h1>
          <button type="button" className="mt-4 underline" onClick={() => void query.refetch()}>Try again</button>
        </div>
      </Layout>
    );
  }
  if (query.data?.kind !== "creator") {
    return (
      <Layout>
        <div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid="creator-not-found">
          <UserX className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <h1 className="font-display text-3xl uppercase">No one here</h1>
          <p className="mt-2 text-sm text-muted-foreground">There's no creator page at @{handle}.</p>
          <Link href="/" className="mt-4 inline-block underline">Back to the facts</Link>
        </div>
      </Layout>
    );
  }
  return <CreatorView creator={query.data.creator} />;
}

function CreatorView({ creator: c }: { creator: Creator }) {
  const firstWithItems = TABS.find((t) => c.counts[t.kind] > 0)?.kind ?? "memes";
  const [tab, setTab] = useState<CreatorListKind>(firstWithItems);
  // The filter (plan PLAN_SEARCH_AND_FILTER.md §2) lives in the address, replaced as it is typed,
  // and narrows whichever list is open by the words of its facts.
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const filter = (new URLSearchParams(search).get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
  const setFilter = (next: string) => {
    const p = new URLSearchParams(search);
    if (next.trim()) p.set("q", next); else p.delete("q");
    const qs = p.toString();
    setLocation(`${location}${qs ? `?${qs}` : ""}`, { replace: true });
  };
  const [matches, setMatches] = useState<number | null>(null);
  const total = c.counts.memes + c.counts.overhypes + c.counts.facts;
  const pronouns = displayPronouns(c.pronouns);
  return (
    <Layout>
      <div className="mx-auto max-w-5xl px-4 py-10" data-testid="creator-page">
        <header className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
          <UserAvatar avatarUrl={c.avatarUrl} fallbackInitial={(c.displayName ?? c.handle).trim()[0]?.toUpperCase()} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm uppercase tracking-[0.18em] text-primary">Creator page</p>
            <h1 className="font-display text-5xl uppercase leading-none tracking-tight break-words" data-testid="creator-name">
              {c.displayName ?? `@${c.handle}`}
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              <span className="font-mono text-foreground" data-testid="creator-handle">@{c.handle}</span>
              {pronouns && <> · <span data-testid="creator-pronouns">{pronouns}</span></>}
              {" · "}Member since {memberSince(c.memberSince)}
            </p>
            <p className="mt-3 max-w-xl text-sm text-muted-foreground">
              A creator page shows everything this member has made public on overhype.me: their memes, their Overhypes and their approved facts. Anyone can see it. Open anything here to react to it or make your own.
            </p>
          </div>
          {c.isYou && (
            <Link href="/profile#you" className="text-sm underline text-muted-foreground" data-testid="creator-edit">Edit your handle</Link>
          )}
        </header>

        <dl className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="creator-counts">
          {([
            ["Memes", c.counts.memes], ["Overhypes", c.counts.overhypes], ["Facts", c.counts.facts], ["Reactions received", c.reactionsReceived],
          ] as const).map(([label, n]) => (
            <div key={label} className="rounded-md border border-white/10 bg-white/5 p-3">
              <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{label}</dt>
              <dd className="font-display text-3xl">{n.toLocaleString()}</dd>
            </div>
          ))}
        </dl>

        {total === 0 ? (
          <p className="mt-12 text-center text-muted-foreground" data-testid="creator-empty">
            {c.isYou ? "Nothing public yet. What you make public shows here." : "Nothing public yet."}
          </p>
        ) : (
          <>
            <div role="tablist" onKeyDown={rovingKeys} aria-label="What they made" className="mt-10 flex gap-2 border-b border-white/10">
              {TABS.map((t) => (
                <button
                  key={t.kind}
                  role="tab"
                  type="button"
                  aria-selected={tab === t.kind}
                  tabIndex={rovingTabIndex(tab === t.kind)}
                  onClick={() => setTab(t.kind)}
                  className={`-mb-px border-b-2 px-3 py-2 font-display text-lg uppercase tracking-wide ${tab === t.kind ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
                  data-testid={`creator-tab-${t.kind}`}
                >
                  {t.label} <span className="font-mono text-xs">{c.counts[t.kind]}</span>
                </button>
              ))}
            </div>
            <ListFilter
              value={filter}
              onChange={setFilter}
              listName={TABS.find((t) => t.kind === tab)!.listName}
              matches={filter ? matches : null}
              className="mt-6 max-w-xl"
            />
            <CreatorList handle={c.handle} kind={tab} filter={filter} onClear={() => setFilter("")} onMatches={setMatches} />
          </>
        )}
      </div>
    </Layout>
  );
}

function CreatorList({ handle, kind, filter, onClear, onMatches }: {
  handle: string; kind: CreatorListKind; filter: string; onClear: () => void; onMatches: (n: number | null) => void;
}) {
  // Switching tabs or the filter keeps this list mounted, so a list visited
  // before starts again from its first page (PR #1577 round 1).
  const key = creatorKeys.items(handle, kind, filter);
  useFirstPageOnFilterChange(key);
  const list = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => fetchCreatorItems(handle, kind, pageParam, filter),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    // While a changed filter loads, the rows shown stay — on the same list only.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === kind ? prev : undefined),
  });
  const matches = list.data?.pages[0]?.matches ?? null;
  useEffect(() => { onMatches(matches); }, [matches, onMatches]);
  if (list.isPending) return <div className="py-10 text-center text-muted-foreground" data-testid="creator-list-loading"><BusyLabel>Loading…</BusyLabel></div>;
  if (list.isError && !list.data?.pages.length) {
    return (
      <div className="py-10 text-center" data-testid="creator-list-error">
        <p className="text-muted-foreground">These didn't load.</p>
        <button type="button" className="mt-2 underline" onClick={() => void list.refetch()}>Try again</button>
      </div>
    );
  }
  const items = list.data.pages.flatMap((p) => p.items as unknown[]);
  if (items.length === 0 && filter) {
    return (
      <div className="py-10 text-center" data-testid="list-filter-empty">
        <p className="text-muted-foreground">Nothing here matches "{filter}".</p>
        <button type="button" className="mt-2 underline" onClick={onClear}>Clear filter</button>
      </div>
    );
  }
  if (items.length === 0) return <p className="py-10 text-center text-muted-foreground" data-testid="creator-list-empty">Nothing public here yet.</p>;
  return (
    <div className="mt-6" data-testid={`creator-list-${kind}`}>
      {kind === "facts" ? (
        <div className="space-y-4">
          {(items as FactSummary[]).map((f) => <FactCard key={f.id} fact={f} />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {kind === "memes"
            ? (items as CreatorMeme[]).map((m) => (
              <Link key={m.id} href={`/m/${m.permalinkSlug}`} className="block overflow-hidden rounded-md bg-white/5" data-testid="creator-meme">
                <img src={m.imageUrl} alt="Meme" loading="lazy" className="aspect-square w-full object-cover" />
              </Link>
            ))
            : (items as CreatorOverhype[]).map((o) => (
              <Link key={o.id} href={`/o/${o.slug}`} className="block overflow-hidden rounded-md bg-white/5" data-testid="creator-overhype">
                <img src={o.imageUrl} alt="Overhype" loading="lazy" className="aspect-square w-full object-cover" />
              </Link>
            ))}
        </div>
      )}
      <LoadMore
        hasMore={list.hasNextPage}
        loading={list.isFetchingNextPage || (list.isError && list.isFetching)}
        failed={list.isError}
        onMore={() => void (list.isError && !list.isFetchNextPageError ? list.refetch() : list.fetchNextPage())}
      />
    </div>
  );
}
