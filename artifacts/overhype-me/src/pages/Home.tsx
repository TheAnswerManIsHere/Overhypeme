/**
 * @purpose The Facts page (Issue #1616, increments 2 and 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md): the public catalogue four ways — Hot Now, G.O.A.T, Freshly Minted, Discover — each at its own address, with one filter box and the hashtags narrowing whichever tab is open, Load more on every tab, and each Hot Now and G.O.A.T card carrying the fact's real rank. The bare address opens Hot Now once ten facts are hot, G.O.A.T until then. A first-time visitor with no name meets the welcome screen in its place (Issue #1731, components/welcome-prototype/). On a phone the list is hero-size cards that snap one per swipe (Issue #1673, components/facts/hero/), and a visitor back after a week meets the returning-visitor strip above the list (increment 3). On a phone held sideways the list's place holds "Turn your phone upright to see the facts" with "Show them anyway", which for the rest of the tab gives the cards at their upright size in a phone-width column, scrolling freely (Issue #1738; plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md).
 * @subsystem public-site
 */
import { VoiceLine } from "@/components/VoiceLine";
import { VOICE } from "@/lib/voiceLines";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { leftCard } from "@/contexts/leftCard";
import { useGetFact, getGetFactQueryKey, useListHashtags, getListHashtagsQueryKey, useGetFactsOpeningTab, getGetFactsOpeningTabQueryKey, type ListFactsSort } from "@workspace/api-client-react";
import { HeroFactList } from "@/components/facts/hero/HeroFactList";
import { ReturningStrip } from "@/components/facts/ReturningStrip";
import { useShortScreen } from "@/hooks/use-mobile";
import { FactsSlimRow } from "@/components/facts/FactsSlimRow";
import { RotateMessage } from "@/components/facts/RotateMessage";
import { uprightScreen, useShowSidewaysAnyway, useSidewaysPhone } from "@/hooks/use-sideways-phone";
import { Layout } from "@/components/layout/Layout";
import { useIdentityGate, useRenderIdentity } from "@/hooks/use-identity-gate";
import { WelcomeScreen } from "@/components/welcome-prototype/WelcomeScreen";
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


// A tab link keeps the address's query, so the filter stays as the visitor moves between tabs.
function TabRow({ active, query, compact = false }: { active: FactTab | undefined; query: string; compact?: boolean }) {
  return (
    <nav aria-label="Fact lists" className={cn("flex gap-1 overflow-x-auto no-scrollbar", compact ? "px-0" : "px-4 md:px-0 pt-3")} data-testid="fact-tabs">
      {FACT_TABS.map((t) => {
        const on = active?.id === t.id;
        return (
          <Link
            key={t.id}
            href={`${t.path}${query}`}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex-shrink-0 font-display text-sm md:text-base uppercase tracking-wider border-b-2 transition-colors",
              compact ? "px-2 py-1.5" : "px-3 md:px-4 py-2",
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

/** What an empty tab says: why it is empty, in words. Hashtags alone get David's rotating lines (Phase 17, increment 2). */
function EmptyFacts({ tab, filter, tagsOnly }: { tab: FactTab; filter: boolean; tagsOnly: boolean }) {
  if (tagsOnly) return <VoiceLine k="hashtagNoFacts" />;
  if (filter) return <>{`No ${tab.label} facts match that filter. Try fewer words or tags.`}</>;
  if (tab.id === "hot") return <>Nothing's hot yet. React to a fact or share one and it shows up here.</>;
  return <>No facts here yet.</>;
}

export default function Home() {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const tab = tabOfPath(location);
  // A first-time visitor with no name meets the welcome screen instead of the
  // list (welcome-screen prototype, Issue #1731); it replaced the cold teaser.
  const { welcomeScreen } = useIdentityGate();
  const { name } = useRenderIdentity();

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
  const { isLoading, error } = pages;
  // Back to a comment being written on a card this list no longer holds (Discover shuffles, and a list starts
  // at its first page): its fact comes first (PLAN_UPGRADE_RETURN.md).
  const { user, isLoading: accountLoading } = useAuth();
  const viewHere = `${location}?${search}`;
  const [leftFrom, setLeftFrom] = useState<{ factId: number; view: string } | null>(null);
  useEffect(() => {
    const factId = accountLoading ? null : leftCard(user?.id ?? null);
    if (factId !== null) setLeftFrom({ factId, view: `${window.location.pathname}?${window.location.search.slice(1)}` });
  }, [accountLoading, user?.id]);
  // Only in the view it was left in: another tab or filter is a list of its own.
  const leftFact = leftFrom?.view === viewHere ? leftFrom.factId : null;
  const missing = leftFact !== null && !isLoading && !pages.facts.some((f) => f.id === leftFact);
  const { data: left } = useGetFact(leftFact ?? 0, { query: { queryKey: getGetFactQueryKey(leftFact ?? 0), enabled: missing } });
  const facts = useMemo(() => (missing && left ? [left, ...pages.facts] : pages.facts), [missing, left, pages.facts]);
  const filtered = !!filter || selectedTags.length > 0;

  // On every screen the list is hero-size cards that move one at a time, each
  // resting just below the sticky bar (Issue #1673; on desktop and short
  // screens, Issue #1738). A short screen (a phone held sideways) folds the
  // phone header and this bar into one slim row.
  const short = useShortScreen();
  const stickyRef = useRef<HTMLDivElement>(null);

  // A phone held sideways: the message in the list's place, until the visitor
  // chooses to see the facts anyway (kept for the tab). Upright, neither counts.
  const sideways = useSidewaysPhone();
  const [showAnyway, chooseShowAnyway] = useShowSidewaysAnyway();
  const rotateMessage = sideways && !showAnyway;
  const freeList = sideways && showAnyway;
  // Turning sideways part-way down the list brings the message into view:
  // a turn changes no route, so nothing else resets the scroll. iPhone Safari
  // moves the page again after the turn (it keeps the old position, clamped
  // to the now-short page, which leaves the footer on screen and the message
  // under the header), so the page is held at its top for a moment after the
  // message appears and after every turn or resize while it shows.
  useLayoutEffect(() => {
    if (!rotateMessage) return;
    const HOLD_MS = 1000;
    let holdUntil = 0;
    const hold = () => { holdUntil = performance.now() + HOLD_MS; window.scrollTo(0, 0); };
    const onScroll = () => { if (window.scrollY !== 0 && performance.now() < holdUntil) window.scrollTo(0, 0); };
    hold();
    window.addEventListener("resize", hold);
    window.addEventListener("orientationchange", hold);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("resize", hold);
      window.removeEventListener("orientationchange", hold);
      window.removeEventListener("scroll", onScroll);
    };
  }, [rotateMessage]);
  const freeColumn = useMemo((): CSSProperties | undefined => {
    if (!freeList) return undefined;
    const { width, height } = uprightScreen();
    return { maxWidth: `${width + 32}px`, "--upright-h": `${height}px` } as CSSProperties;
  }, [freeList]);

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

  const tagsButton = (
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
  );

  const railSkeleton = (
    <div className="flex gap-2 px-4 md:px-0 py-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-8 w-20 rounded-full bg-card animate-pulse flex-shrink-0" />
      ))}
    </div>
  );

  if (welcomeScreen === "show") return <WelcomeScreen />;
  if (welcomeScreen === "wait") return <div className="min-h-screen bg-background" data-testid="welcome-wait" />;

  return (
    <Layout>
      {/* The page's heading, for screen readers and route focus: the open tab's name. */}
      <h1 className="sr-only">{tab ? `${tab.label} facts` : "Facts"}</h1>

      {/* Tabs and the filter: sticky under the top bar. */}
      {/* Pinned just below the shell's sticky rows: on a phone, the header's
          own measured height (it grows with the name row; Navbar.tsx
          publishes it); from tablet up, the 65px top bar and the 45px
          Facts/Library/Activity row (Navbar.tsx, PrimaryNav.tsx). */}
      {/* On a short screen the bar is the slim row and pins to the very top
          (index.css hides the phone header beside it). */}
      <div ref={stickyRef} data-facts-bar className="sticky top-[var(--mobile-header-h,56px)] short:top-0 md:top-[109px] z-30 bg-background/95 backdrop-blur border-b border-border">
        <div className="max-w-[1120px] mx-auto md:px-6">
          {short ? (
            <FactsSlimRow
              tabs={<TabRow active={tab} query={query} compact />}
              filterActive={!!filter}
              filter={
                <ListFilter
                  value={view.q}
                  onChange={(q) => setFilter({ ...view, q }, true)}
                  listName="these facts"
                  matches={tab && !isLoading && !error ? pages.total : null}
                />
              }
              tags={tagsButton}
            />
          ) : (<>
          <TabRow active={tab} query={query} />
          <div className="flex items-center gap-2 px-4 md:px-0 py-2">
            <ListFilter
              value={view.q}
              onChange={(q) => setFilter({ ...view, q }, true)}
              listName="these facts"
              matches={tab && !isLoading && !error ? pages.total : null}
              className="flex-1 min-w-0"
            />
            {tagsButton}
          </div>
          </>)}
          <div className={cn(showTagsMobile ? "block" : "hidden", "md:block")}>
            {hashtagsLoading ? railSkeleton : <HashtagRail hashtags={railTags} selectedTags={selectedTags} onToggle={toggleTag} />}
          </div>
        </div>
      </div>

      {/* ── The list ─────────────────────────────────────────── */}
      {/* One centred column on every screen wider than a phone (Q1: 1). */}
      {/* On a phone held sideways, "Show them anyway" gives an upright phone's
          column: its width, centred, its cards sized from its upright height. */}
      <section className="max-w-[1120px] md:max-w-[680px] mx-auto px-4 md:px-6 py-4 md:py-6" style={freeColumn} data-testid="fact-list" data-tab={tab?.id ?? ""} data-free={freeList ? "" : undefined}>
        {rotateMessage ? (
          /* Nothing of the list is mounted behind the message: not the strip,
             whose once-per-session showing mounting would spend, nor the list's
             own gestures. */
          <RotateMessage onShowAnyway={chooseShowAnyway} />
        ) : (<>
        {/* Back after a week or more: one fact they have not seen, once per session (Q8: 1). Not for a visitor without a name: the teaser's place. */}
        {name && <ReturningStrip firstScreenIds={firstScreenIds} />}

        {(isLoading || !tab) && (
          <div className="flex flex-col gap-3 animate-pulse" aria-busy="true">
            {[1, 2].map((i) => (
              <div key={i} className="h-[44svh] min-h-[300px] short:min-h-0 bg-card rounded-[20px] border border-border" />
            ))}
          </div>
        )}

        {tab && error && (
          <div className="bg-destructive/10 border-2 border-destructive p-8 text-center rounded-[20px]">
            <p className="text-destructive font-bold text-xl uppercase">Error loading facts. {name || "Someone"} destroyed the server.</p>
            <p className="mt-3 text-sm text-muted-foreground">{VOICE.factsListDownSerious.lines[0]}</p>
          </div>
        )}

        {tab && !isLoading && !error && (
          facts.length > 0 ? (
            <>
              <HeroFactList facts={facts} ranked={tab.ranked} slotRef={stickyRef} free={freeList} />
              <LoadMore hasMore={pages.hasMore} loading={pages.loadingMore} failed={pages.loadMoreFailed} onMore={pages.loadMore} endText="That's every fact here." />
            </>
          ) : (
            <p className="text-muted-foreground text-center py-12 text-lg" data-testid="fact-list-empty"><EmptyFacts tab={tab} filter={filtered} tagsOnly={!filter && selectedTags.length > 0} /></p>
          )
        )}
        </>)}

      </section>
    </Layout>
  );
}
