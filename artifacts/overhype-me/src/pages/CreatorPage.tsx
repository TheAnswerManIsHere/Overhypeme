/**
 * @purpose A member's public creator page, `/@handle` (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): their name, chosen pronouns, member since, counts and reactions received, and what they have made public — memes, Overhypes and approved facts — newest first with "Load more". An old handle in its hold moves to the current one; an unknown handle, or an account suspended, leaving or gone, is simply not found.
 * @subsystem studio
 *
 * What is listed is the server's (`GET /api/creators/:handle/:kind`, the
 * privacy rule's "listable to the public"): this page shows what it is given.
 */
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { VoiceLine } from "@/components/VoiceLine";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "wouter";
import { ImageCard } from "@/components/ui/ImageCard";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, UserX } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useDeadEndScreen } from "@/hooks/use-identity-gate";
import { Layout } from "@/components/layout/Layout";
import { UserAvatar } from "@/components/UserAvatar";
import { LegendaryMark } from "@/components/creators/LegendaryMark";
import { useOneFactTrial } from "@/components/facts/one-at-a-time/trial";
import { FactCardList } from "@/components/facts/hero/FactCardList";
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
import { ListFilter, ListFilterEmpty } from "@/components/ui/ListFilter";
import { useUrlFilter } from "@/hooks/use-url-filter";

const TABS: Array<{ kind: CreatorListKind; label: string }> = [
  { kind: "memes", label: "Memes" },
  { kind: "overhypes", label: "Overhypes" },
  { kind: "facts", label: "Facts" },
];

/** What each list's filter names it as. */
const LIST_NAMES: Record<CreatorListKind, string> = { memes: "these memes", overhypes: "these Overhypes", facts: "these facts" };

function memberSince(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** The page when there is no creator to show: a dead end, so nothing asks for a name over it (W1, Issue #1566). */
function CreatorDeadEnd({ testId, children }: { testId: string; children: ReactNode }) {
  useDeadEndScreen();
  return <Layout><div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid={testId}>{children}</div></Layout>;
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
      <CreatorDeadEnd testId="creator-error">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 text-destructive" />
        <h1 className="font-display text-3xl uppercase">This page didn't load</h1>
        <button type="button" className="mt-4 underline" onClick={() => void query.refetch()}>Try again</button>
      </CreatorDeadEnd>
    );
  }
  if (query.data?.kind !== "creator") {
    return (
      <CreatorDeadEnd testId="creator-not-found">
        <UserX className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
        <h1 className="font-display text-3xl uppercase">Page not found</h1>
        <p className="mt-2 text-sm text-muted-foreground"><VoiceLine k="creatorNotFound" values={{ handle }} /></p>
        <Link href="/" className="mt-6 inline-block">
          <Button variant="outline" className="gap-2"><ArrowLeft className="w-4 h-4" /> Back to the facts</Button>
        </Link>
      </CreatorDeadEnd>
    );
  }
  return <CreatorView creator={query.data.creator} />;
}

function CreatorView({ creator: c }: { creator: Creator }) {
  const firstWithItems = TABS.find((t) => c.counts[t.kind] > 0)?.kind ?? "memes";
  const trial = useOneFactTrial(); // the prototype's link opens the facts (Issue #2202)
  const [tab, setTab] = useState<CreatorListKind>(trial && c.counts.facts > 0 ? "facts" : firstWithItems);
  // The filter (plan PLAN_SEARCH_AND_FILTER.md §2) lives in the address and narrows whichever
  // list is open by the words of its facts.
  const [filter, setFilter] = useUrlFilter();
  const total = c.counts.memes + c.counts.overhypes + c.counts.facts;
  const pronouns = displayPronouns(c.pronouns);
  return (
    <Layout>
      <div className="mx-auto max-w-5xl px-4 py-10" data-testid="creator-page">
        <header className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-end sm:text-left">
          <UserAvatar avatarUrl={c.avatarUrl} fallbackInitial={(c.displayName ?? c.handle).trim()[0]?.toUpperCase()} isLegendary={c.legendary === true} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm uppercase tracking-[0.18em] text-primary">Creator page</p>
            <h1 className="font-display text-5xl uppercase leading-none tracking-tight break-words" data-testid="creator-name">
              {c.displayName ?? `@${c.handle}`}
              {c.legendary && <LegendaryMark className="ml-2 [&_svg]:h-6 [&_svg]:w-6" />}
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
            ["Memes", c.counts.memes], ["Overhypes", c.counts.overhypes], ["Facts submitted, live", c.counts.facts], ["Reactions received", c.reactionsReceived],
          ] as const).map(([label, n]) => (
            <div key={label} className="rounded-md border border-white/10 bg-white/5 p-3">
              <dt className="text-xs uppercase tracking-[0.14em] text-muted-foreground">{label}</dt>
              <dd className="font-display text-3xl">{n.toLocaleString()}</dd>
            </div>
          ))}
        </dl>

        {total === 0 ? (
          <p className="mt-12 text-center text-muted-foreground" data-testid="creator-empty">
            {c.isYou ? "Nothing public yet. What you make public shows here." : <VoiceLine k="creatorNothingPublic" />}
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
            <CreatorList handle={c.handle} kind={tab} filter={filter} setFilter={setFilter} />
          </>
        )}
      </div>
    </Layout>
  );
}

function CreatorList({ handle, kind, filter, setFilter }: {
  handle: string; kind: CreatorListKind; filter: string; setFilter: (next: string) => void;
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
  const filterControl = (
    <ListFilter
      value={filter}
      onChange={setFilter}
      listName={LIST_NAMES[kind]}
      matches={filter ? list.data?.pages[0]?.matches ?? null : null}
      className="mt-6 max-w-xl"
    />
  );
  if (list.isPending) return <>{filterControl}<div className="py-10 text-center text-muted-foreground" data-testid="creator-list-loading"><BusyLabel>Loading…</BusyLabel></div></>;
  if (list.isError && !list.data?.pages.length) {
    return (
      <>{filterControl}<div className="py-10 text-center" data-testid="creator-list-error">
        <p className="text-muted-foreground">These didn't load.</p>
        <button type="button" className="mt-2 underline" onClick={() => void list.refetch()}>Try again</button>
      </div></>
    );
  }
  const items = list.data.pages.flatMap((p) => p.items as unknown[]);
  if (items.length === 0 && filter) return <>{filterControl}<ListFilterEmpty q={filter} onClear={() => setFilter("")} className="mt-6" /></>;
  if (items.length === 0) return <>{filterControl}<p className="py-10 text-center text-muted-foreground" data-testid="creator-list-empty">Nothing public here yet.</p></>;
  return (
    <>{filterControl}
    <div className="mt-6" data-testid={`creator-list-${kind}`}>
      {kind === "facts" ? (
        <FactCardList facts={items as FactSummary[]} trialList />
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {kind === "memes"
            ? (items as CreatorMeme[]).map((m) => (
              <ImageCard key={m.id} src={m.imageUrl} alt="Meme" href={`/m/${m.permalinkSlug}`} noun="meme" madeWithAi={m.madeWithAi === true} testId="creator-meme" />
            ))
            : (items as CreatorOverhype[]).map((o) => (
              <ImageCard key={o.id} src={o.imageUrl} alt="Overhype" href={`/o/${o.slug}`} noun="Overhype" madeWithAi badges={o.maxed ? <MaxedLabel size="sm" /> : undefined} testId="creator-overhype" />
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
    </>
  );
}
