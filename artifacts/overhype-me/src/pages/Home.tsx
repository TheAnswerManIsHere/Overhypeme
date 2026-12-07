/**
 * @purpose The Facts page (Issue #1616, increments 2 and 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md): the public catalogue four ways — Hot Now, G.O.A.T, Freshly Minted, Discover — each at its own address, with one filter box and the hashtags narrowing whichever tab is open, Load more on every tab, and each Hot Now and G.O.A.T card carrying the fact's real rank. The bare address opens Hot Now once ten facts are hot, G.O.A.T until then. The cold visitor's teaser sits above the tabs. On a phone the list is the hero-card prototype (Issue #1673, components/facts/hero-prototype/), and a visitor back after a week meets the returning-visitor strip above the list (increment 3).
 * @subsystem public-site
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useListHashtags, getListHashtagsQueryKey, useGetFactsOpeningTab, getGetFactsOpeningTabQueryKey, type ListFactsSort } from "@workspace/api-client-react";
import { FactCard } from "@/components/facts/FactCard";
import { HeroFactList, HeroFooter } from "@/components/facts/hero-prototype/HeroFactList";
import { usePictureSide } from "@/components/facts/hero-prototype/heroPictures";
import { ReturningStrip } from "@/components/facts/ReturningStrip";
import { useIsMobile } from "@/hooks/use-mobile";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { Layout } from "@/components/layout/Layout";
import { DEFAULT_PRONOUNS } from "@/hooks/use-person-name";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { FALLBACK_NAME } from "@/lib/identity";
import { cn } from "@/components/ui/Button";
import { LoadMore } from "@/components/ui/LoadMore";
import { useFactPages } from "@/hooks/use-fact-pages";
import { ListFilter } from "@/components/ui/ListFilter";
import { FACT_TAB_PATHS } from "@/lib/factTabs";
import { readFactsFilter, withFactsFilter, type FactsFilter } from "@/lib/facts-view";

/** The four tabs, in the order they are shown: each one's address, its list order on the server, and whether its cards carry a rank. */
const FACT_TABS = [
  { id: "hot", path: FACT_TAB_PATHS.hot, label: "Hot Now", sort: "trending", ranked: true },
  { id: "goat", path: FACT_TAB_PATHS.goat, label: "G.O.A.T", sort: "top", ranked: true },
  { id: "fresh", path: FACT_TAB_PATHS.fresh, label: "Freshly Minted", sort: "newest", ranked: false },
  { id: "discover", path: FACT_TAB_PATHS.discover, label: "Discover", sort: "discover", ranked: false },
] as const satisfies ReadonlyArray<{ id: string; path: string; label: string; sort: ListFactsSort; ranked: boolean }>;

type FactTab = (typeof FACT_TABS)[number];

/** The tab an address names, or undefined for the bare Facts address. */
function tabOfPath(path: string): FactTab | undefined {
  const bare = path.split(/[?#]/)[0]!.replace(/\/+$/, "");
  return FACT_TABS.find((t) => t.path === bare);
}

/**
 * Discover's seed: one per visit, which is one page load, so it lives here
 * and not in the page's state — opening a fact and coming back keeps the
 * order and the pages already loaded; a reload draws a new one. A whole
 * number the server accepts (1 to 2³¹−1).
 */
let visitSeed: number | undefined;
export function discoverSeed(): number {
  visitSeed ??= 1 + Math.floor(Math.random() * 2_147_483_646);
  return visitSeed;
}

/** The open tab's first screen: the facts the strip never offers, as they are already in view. */
const FIRST_SCREEN_FACTS = 6;

// Placeholder fact used in the cold-visitor teaser before they've typed a name.
const COLD_TEASER_FACT = "The universe doesn't expand. {NAME} pushes it.";

// Sample name shown in the cold-visitor teaser so visitors immediately see
// the personalisation — the name renders in orange just like their own will.
const DEMO_NAME = FALLBACK_NAME;

// A tab link keeps the address's query, so the filter stays as the visitor moves between tabs.
function TabRow({ active, query }: { active: FactTab | undefined; query: string }) {
  return (
    <nav aria-label="Fact lists" className="flex gap-1 overflow-x-auto no-scrollbar px-4 md:px-0 pt-3" data-testid="fact-tabs">
      {FACT_TABS.map((t) => {
        const on = active?.id === t.id;
        return (
          <Link
            key={t.id}
            href={`${t.path}${query}`}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex-shrink-0 px-3 md:px-4 py-2 font-display text-sm md:text-base uppercase tracking-wider border-b-2 transition-colors",
              on ? "text-foreground border-primary" : "text-muted-foreground border-transparent hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

function HashtagRail({ hashtags, selectedTags, onToggle }: {
  hashtags: { name: string }[];
  selectedTags: string[];
  onToggle: (t: string) => void;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto px-4 md:px-0 py-3 no-scrollbar">
      {hashtags.map((tag) => {
        const active = selectedTags.includes(tag.name);
        return (
          <button
            key={tag.name}
            onClick={() => onToggle(tag.name)}
            aria-pressed={active}
            className={cn(
              "flex-shrink-0 px-4 py-2 rounded-full text-sm font-semibold transition-colors",
              active
                ? "bg-foreground text-background"
                : "bg-card border border-border text-muted-foreground hover:text-foreground hover:border-primary/50",
            )}
          >
            #{tag.name}
          </button>
        );
      })}
    </div>
  );
}

// The cold visitor's teaser: the placeholder fact with a demo name. The
// identity sheet asks for the visitor's own name over it (#719).
function ColdTeaser() {
  return (
    <>
      <div className="md:hidden flex flex-col" style={{ minHeight: "calc(100svh - 56px)" }}>
        <div className="flex-1 px-5 pt-8 pb-6 flex flex-col justify-center">
          <div className="flex items-center gap-2 mb-5">
            <span className="w-5 h-px bg-muted-foreground/40" />
            <span className="text-[10px] font-bold tracking-[0.2em] text-muted-foreground uppercase font-display">
              About {DEMO_NAME}
            </span>
            <span className="w-5 h-px bg-muted-foreground/40" />
          </div>
          <h2 className="font-display font-bold uppercase tracking-tight leading-[0.95] text-foreground"
            style={{ fontSize: "clamp(36px, 10vw, 52px)" }}>
            <HighlightedFactText template={COLD_TEASER_FACT} name={DEMO_NAME} pronouns={DEFAULT_PRONOUNS} />
          </h2>
        </div>
      </div>
      <div className="hidden md:block pt-6 pb-2">
        <div className="max-w-[1120px] mx-auto px-6">
          <div className="rounded-[32px] bg-card border border-border shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] px-10 py-9">
            <div className="flex items-center gap-2 mb-3 text-[11px] font-bold tracking-[0.18em] text-muted-foreground uppercase font-display">
              <span className="w-5 h-px bg-muted-foreground/40" />
              About {DEMO_NAME}
            </div>
            <h2
              className="font-display font-bold text-[52px] leading-[0.96] uppercase tracking-tight mb-8 text-foreground"
              style={{ textWrap: "pretty" } as React.CSSProperties}
            >
              <HighlightedFactText template={COLD_TEASER_FACT} name={DEMO_NAME} pronouns={DEFAULT_PRONOUNS} />
            </h2>
          </div>
        </div>
      </div>
    </>
  );
}

/** What an empty tab says: why it is empty, in words. */
function emptyText(tab: FactTab, filtered: boolean): string {
  if (filtered) return `No ${tab.label} facts match that filter. Try fewer words or tags.`;
  if (tab.id === "hot") return "Nothing's hot yet. React to a fact or share one and it shows up here.";
  return "No facts here yet. Better start running.";
}

export default function Home() {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const tab = tabOfPath(location);
  const { name } = useRenderIdentity();
  // Cold visitor = no name yet, and the sheet not closed in this tab (a
  // closed sheet renders as the fallback identity, #1557).
  const isCold = !name;

  // The bare address opens Hot Now once ten facts are hot, G.O.A.T until
  // then; an address that names a tab is never moved (Q7: 1).
  const opening = useGetFactsOpeningTab({ query: { queryKey: getGetFactsOpeningTabQueryKey(), enabled: !tab, staleTime: 60_000 } });
  const openingPath = opening.data ? FACT_TAB_PATHS[opening.data.tab] : opening.isError ? FACT_TAB_PATHS.goat : null;
  // The query and fragment go along: a share link's name and pronouns
  // (`?displayName=&pronouns=`) arrive on the bare address.
  useEffect(() => {
    if (!tab && openingPath) setLocation(`${openingPath}${search ? `?${search}` : ""}${window.location.hash}`, { replace: true });
  }, [tab, openingPath, search, setLocation]);

  // One filter for every tab, held in the address with the tab (plan
  // PLAN_SEARCH_AND_FILTER.md §5): it stays as the visitor moves between
  // tabs, a filtered view can be shared, and Back and reload restore it.
  // Picking a tag is a history entry; filter typing replaces the entry.
  const view = readFactsFilter(search);
  const filter = view.q.trim();
  const selectedTags = view.tags;
  const query = search ? `?${search}` : "";
  const setFilter = (next: FactsFilter, replace: boolean) => setLocation(`${location}${withFactsFilter(search, next)}`, { replace });
  const [showTagsMobile, setShowTagsMobile] = useState(selectedTags.length > 0);

  const pages = useFactPages(
    {
      sort: tab?.sort ?? "top",
      ...(filter ? { search: filter } : {}),
      ...(selectedTags.length ? { hashtag: selectedTags.join(",") } : {}),
      ...(tab?.id === "discover" ? { seed: discoverSeed() } : {}),
    },
    { enabled: !!tab },
  );
  const { facts, isLoading, error } = pages;
  const filtered = !!filter || selectedTags.length > 0;

  // On a phone the list is the hero-card prototype (Issue #1673): the fact
  // in the top slot below the sticky bar is drawn large, the rest compact.
  const isPhone = useIsMobile();
  const stickyRef = useRef<HTMLDivElement>(null);
  const [pictureSide, setPictureSide] = usePictureSide();

  // The strip waits for the open tab's first screen, which it never offers.
  const firstIds = facts.slice(0, FIRST_SCREEN_FACTS).map((f) => f.id).join(",");
  const firstScreenIds = useMemo(
    () => (tab && !isLoading ? (firstIds ? firstIds.split(",").map(Number) : []) : null),
    [tab, isLoading, firstIds],
  );

  const { data: hashtagData, isLoading: hashtagsLoading } = useListHashtags(
    { limit: 30 },
    { query: { queryKey: getListHashtagsQueryKey({ limit: 30 }), staleTime: 60_000 } },
  );
  const hashtags = hashtagData?.hashtags ?? [];

  const toggleTag = (tagName: string) => {
    const tags = selectedTags.includes(tagName) ? selectedTags.filter((t) => t !== tagName) : [...selectedTags, tagName];
    setFilter({ ...view, tags }, false);
  };
  // A picked tag outside the top 30 (from a link) still shows, so it can be removed.
  const railTags = [...selectedTags.filter((t) => !hashtags.some((h) => h.name === t)).map((name) => ({ name })), ...hashtags];

  const railSkeleton = (
    <div className="flex gap-2 px-4 md:px-0 py-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-8 w-20 rounded-full bg-card animate-pulse flex-shrink-0" />
      ))}
    </div>
  );

  return (
    <Layout>
      {/* The page's heading, for screen readers and route focus: the open tab's name. */}
      <h1 className="sr-only">{tab ? `${tab.label} facts` : "Facts"}</h1>
      {isCold && <ColdTeaser />}

      {/* Tabs and the filter: sticky under the top bar. */}
      {/* Pinned just below the shell's sticky rows: on a phone, the header's
          own measured height (it grows with the name row; Navbar.tsx
          publishes it); from tablet up, the 65px top bar and the 45px
          Facts/Library/Activity row (Navbar.tsx, PrimaryNav.tsx). */}
      <div ref={stickyRef} className="sticky top-[var(--mobile-header-h,56px)] md:top-[109px] z-30 bg-background/95 backdrop-blur border-b border-border">
        <div className="max-w-[1120px] mx-auto md:px-6">
          <TabRow active={tab} query={query} />
          <div className="flex items-center gap-2 px-4 md:px-0 py-2">
            <ListFilter
              value={view.q}
              onChange={(q) => setFilter({ ...view, q }, true)}
              listName="these facts"
              matches={tab && !isLoading && !error ? pages.total : null}
              className="flex-1 min-w-0"
            />
            <button
              type="button"
              onClick={() => setShowTagsMobile((v) => !v)}
              aria-expanded={showTagsMobile}
              className={cn(
                "md:hidden flex-shrink-0 px-3 h-9 rounded-full text-xs font-bold uppercase tracking-wide transition-colors",
                selectedTags.length ? "bg-primary text-white" : "bg-card border border-border text-muted-foreground",
              )}
            >
              # Tags{selectedTags.length ? ` (${selectedTags.length})` : ""}
            </button>
          </div>
          <div className={cn(showTagsMobile ? "block" : "hidden", "md:block")}>
            {hashtagsLoading ? railSkeleton : <HashtagRail hashtags={railTags} selectedTags={selectedTags} onToggle={toggleTag} />}
          </div>
        </div>
      </div>

      {/* ── The list ─────────────────────────────────────────── */}
      <section className="max-w-[1120px] mx-auto px-4 md:px-6 py-4 md:py-6" data-testid="fact-list" data-tab={tab?.id ?? ""}>
        {/* Back after a week or more: one fact they have not seen, once per session (Q8: 1). Not for a visitor without a name: the teaser's place. */}
        {!isCold && <ReturningStrip firstScreenIds={firstScreenIds} />}

        {(isLoading || !tab) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5 animate-pulse" aria-busy="true">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-48 md:h-64 bg-card rounded-[20px] border border-border" />
            ))}
          </div>
        )}

        {tab && error && (
          <div className="bg-destructive/10 border-2 border-destructive p-8 text-center rounded-[20px]">
            <p className="text-destructive font-bold text-xl uppercase">Error loading facts. {name || "Someone"} destroyed the server.</p>
          </div>
        )}

        {tab && !isLoading && !error && (
          facts.length > 0 ? (
            <>
              {isPhone ? (
                <HeroFactList facts={facts} ranked={tab.ranked} slotRef={stickyRef} side={pictureSide} />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5">
                  {facts.map((fact, idx) => <FactCard key={fact.id} fact={fact} index={idx} showRank={tab.ranked} />)}
                </div>
              )}
              <LoadMore hasMore={pages.hasMore} loading={pages.loadingMore} failed={pages.loadMoreFailed} onMore={pages.loadMore} endText="That's every fact here." />
              {isPhone && <HeroFooter side={pictureSide} onSide={setPictureSide} />}
            </>
          ) : (
            <p className="text-muted-foreground text-center py-12 text-lg" data-testid="fact-list-empty">{emptyText(tab, filtered)}</p>
          )
        )}

        {/* Desktop: Trending Topics, which filter whichever tab is open. */}
        {hashtags.length > 0 && (
          <div className="hidden md:block mt-8 rounded-[20px] bg-card border border-border p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
            <p className="text-[11px] font-bold tracking-[0.16em] text-muted-foreground uppercase font-display mb-3">Trending Topics</p>
            <div className="flex flex-wrap gap-2">
              {hashtags.slice(0, 20).map((tag) => (
                <button
                  key={tag.name}
                  onClick={() => toggleTag(tag.name)}
                  aria-pressed={selectedTags.includes(tag.name)}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors",
                    selectedTags.includes(tag.name)
                      ? "bg-primary text-white"
                      : "bg-background border border-border text-muted-foreground hover:text-foreground hover:border-primary/40",
                  )}
                >
                  #{tag.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </Layout>
  );
}
