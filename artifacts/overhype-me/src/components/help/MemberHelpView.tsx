/**
 * @purpose One member help page as members read it, in the side panel (its topic and search pinned above the scrolling text, Issue #1623) or at its public `/help` address (launch Phase 13, increment 5): the page's generated text with its loading and "help couldn't load" states, search across member help, links that move within help or to the site, and "Still stuck? Contact us" opening the contact page with this page's category chosen. Lives only in help's own chunks.
 * @subsystem public-site
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Loader2, Search, LifeBuoy, ChevronLeft } from "lucide-react";
import { MEMBER_HELP_INDEX_TITLE, MEMBER_HELP_PAGES, findMemberHelpPage } from "@/generated/memberHelp/manifest";
import { loadMemberHelpContent } from "@/generated/memberHelp/content";
import { MEMBER_HELP_SEARCH_INDEX } from "@/generated/memberHelp/searchIndex";
import { searchHelp } from "@/components/admin/helpSearch";
import { Button } from "@/components/ui/Button";
import { PRICING_PATH, pricingHrefHere } from "@/lib/pricingRoute";
import { Scroller } from "@/components/ui/Scroller";

/** A help page's title, in its text or pinned above it in the panel. */
const TITLE = "font-display text-2xl font-bold uppercase tracking-wide text-foreground";

/** Styling for generated member help HTML; the admin help page's, sized for a panel. */
const PROSE = [
  "text-[15px] leading-relaxed text-foreground/90",
  // The same look as TITLE (spelled out: the stylesheet is built from the class names as written).
  "[&_h1]:font-display [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:uppercase [&_h1]:tracking-wide [&_h1]:text-foreground [&_h1]:mb-4",
  "[&_h2]:font-display [&_h2]:text-lg [&_h2]:font-bold [&_h2]:uppercase [&_h2]:tracking-wide [&_h2]:text-foreground [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:scroll-mt-4",
  "[&_h3]:font-semibold [&_h3]:text-base [&_h3]:text-foreground [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:scroll-mt-4",
  "[&_p]:my-3",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:text-primary/80",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px]",
  "[&_strong]:font-semibold [&_strong]:text-foreground",
].join(" ");

type LoadState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; page: string; html: string };

/** In the panel the topic's title is pinned above the text, so the article's own title is not shown twice. */
const PANEL_PROSE = `${PROSE} [&_h1]:hidden`;

/**
 * The element with this id in this view's own article, scoped, never the whole document: the panel can sit
 * over a /help page of the same topic, whose copy of the heading comes first (PR #2020, Codex round 1).
 * Ids are compared by property, as a fragment from the address is not safe to put in a selector.
 */
function findInArticle(article: HTMLElement | null, id: string): HTMLElement | null {
  for (const el of article?.querySelectorAll<HTMLElement>("[id]") ?? []) if (el.id === id) return el;
  return null;
}

/** How far down the page the site's sticky navigation reaches, measured as it stands (none on a short screen). */
function stickyNavBottom(): number {
  let bottom = 0;
  for (const el of document.querySelectorAll<HTMLElement>("[data-sticky-nav]")) {
    const position = getComputedStyle(el).position;
    if (position !== "sticky" && position !== "fixed") continue;
    const rect = el.getBoundingClientRect();
    if (rect.height > 0) bottom = Math.max(bottom, rect.bottom);
  }
  return bottom;
}

export interface MemberHelpViewProps {
  /** A page slug, or "" for the help index. */
  page: string;
  section: string;
  /** Move to another help page or section (within the panel, or the `/help` address). */
  onHelpNavigate: (page: string, section: string) => void;
  /** Called when a link leaves help for the site, so a panel can close. */
  onLeave?: () => void;
  /** Panel or page: decides how the page's own address is offered. */
  surface: "panel" | "page";
}

function titleOf(slug: string): string {
  return slug === "" ? MEMBER_HELP_INDEX_TITLE : findMemberHelpPage(slug)?.title ?? slug;
}

export function MemberHelpView({ page, section, onHelpNavigate, onLeave, surface }: MemberHelpViewProps) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, setLocation] = useLocation();
  // A search pick is a fresh request to show its destination, even the one already open (Issue #1507's gap).
  const [pick, setPick] = useState(0);
  const applied = useRef<{ page: string; section: string; pick: number } | null>(null);
  const showingResults = query.trim().length >= 2;

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    const load = loadMemberHelpContent(page);
    if (!load) { setState({ kind: "error" }); return; }
    load.then(
      (m) => { if (!cancelled) setState({ kind: "ready", page, html: m.html }); },
      () => { if (!cancelled) setState({ kind: "error" }); },
    );
    return () => { cancelled = true; };
  }, [page, attempt]);

  // Show where the member asked to go, once that page's text is on screen. Each request (a page and
  // section, or a search pick) is applied once: the text reappearing after a search is cleared asks for
  // nothing. In the panel, a page with no section, a destination that is the page's own title (pinned
  // above), or an anchor that isn't there starts the text at its top. On the /help page, navigation is
  // what it always was, except that picking from search the answer already open brings it back into
  // view, clear of the site's sticky navigation.
  useEffect(() => {
    if (state.kind !== "ready" || state.page !== page || showingResults) return;
    const previous = applied.current;
    const samePlace = previous?.page === page && previous.section === section;
    if (samePlace && previous.pick === pick) return;
    applied.current = { page, section, pick };
    const target = section ? findInArticle(bodyRef.current, section) : null;
    if (surface === "panel") {
      if (target && target.tagName !== "H1") target.scrollIntoView({ block: "start" });
      else if (scrollRef.current) scrollRef.current.scrollTop = 0;
      return;
    }
    if (!target) return;
    // With the search pinned on the page, every landing clears the pinned bars, a repeat pick included.
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - stickyNavBottom() - 16 });
  }, [state, page, section, pick, showingResults, surface]);

  // A new search shows its best matches first, wherever the text was scrolled to.
  useEffect(() => {
    if (showingResults && scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [query, showingResults]);

  const hits = useMemo(() => searchHelp(MEMBER_HELP_SEARCH_INDEX, query, titleOf), [query]);

  const onBodyClick = useCallback((e: MouseEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest("a");
    if (!a) return;
    const helpPage = a.getAttribute("data-help-page");
    if (helpPage !== null) {
      e.preventDefault();
      onHelpNavigate(helpPage, a.getAttribute("data-help-fragment") ?? "");
      return;
    }
    const appPath = a.getAttribute("data-app-link");
    if (appPath !== null) {
      // Through the router, so its base path applies and the app is not reloaded.
      e.preventDefault();
      onLeave?.();
      // Help is generated text, so its plain Pricing link is sent the way every other one goes: carrying this page.
      setLocation(appPath === PRICING_PATH ? pricingHrefHere() : appPath);
    }
  }, [onHelpNavigate, onLeave, setLocation]);

  const meta = page === "" ? null : findMemberHelpPage(page);
  const category = meta?.supportCategory ?? "other";

  const searchBox = (
    <label className={surface === "panel" ? "relative block short:min-w-0 short:flex-1" : "relative block"}>
      <span className="sr-only">Search help</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search help"
        data-testid="member-help-search"
        className={`w-full rounded-sm border border-border bg-background py-2 pl-9 pr-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary${surface === "panel" ? " short:py-1.5" : ""}`}
      />
    </label>
  );

  const allTopics = page !== "" && (
    <button
      type="button"
      onClick={() => onHelpNavigate("", "")}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"
      data-testid="member-help-all-topics"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden="true" /> All help topics
    </button>
  );

  const content: ReactNode = (
    <>
      {showingResults ? (
        <section aria-label="Search results" data-testid="member-help-results">
          {hits.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing in help matches that. Try another word.</p>
          ) : (
            <ul className="space-y-2">
              {hits.map((h) => (
                <li key={`${h.doc}#${h.section}`}>
                  <button
                    type="button"
                    onClick={() => { setQuery(""); setPick((n) => n + 1); onHelpNavigate(h.doc, h.section); }}
                    className="w-full rounded-sm border border-border p-3 text-left hover:border-primary/60"
                  >
                    <span className="block text-xs uppercase tracking-wide text-muted-foreground">{h.docTitle}</span>
                    <span className="block font-semibold text-foreground">{h.sectionTitle}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{h.snippet}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          {surface === "panel" && allTopics}

          <div ref={bodyRef} data-testid="member-help-body" data-help-page={page}>
            {state.kind === "loading" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading help…
              </p>
            )}
            {state.kind === "error" && (
              <div role="alert" className="space-y-3">
                <p className="text-sm">Help couldn't load. Check your connection and try again.</p>
                <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
              </div>
            )}
            {state.kind === "ready" && (
              // Generated at build time from docs/manual/help/, with nothing executable (the generator asserts it).
              <div className={surface === "panel" ? PANEL_PROSE : PROSE} onClick={onBodyClick} dangerouslySetInnerHTML={{ __html: state.html }} />
            )}
          </div>

          {page === "" && (
            <nav aria-label="Help topics">
              <ul className="grid gap-2 sm:grid-cols-2">
                {MEMBER_HELP_PAGES.map((p) => (
                  <li key={p.slug}>
                    <button
                      type="button"
                      onClick={() => onHelpNavigate(p.slug, "")}
                      className="w-full rounded-sm border border-border px-3 py-2 text-left text-sm hover:border-primary/60 hover:text-primary"
                    >
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <aside className="rounded-sm border border-border bg-muted/40 p-4" data-testid="member-help-still-stuck">
            <p className="flex items-center gap-2 font-semibold text-foreground">
              <LifeBuoy className="h-4 w-4 text-primary" aria-hidden="true" /> Still stuck?
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              <Link
                href={`/support?category=${category}`}
                onClick={() => onLeave?.()}
                className="text-primary underline underline-offset-2"
                data-testid="member-help-contact"
              >
                Contact us
              </Link>{" "}
              and we'll get back to you.
            </p>
          </aside>

          {surface === "panel" && (
            <p className="text-xs text-muted-foreground">
              This page has its own address:{" "}
              <Link href={page === "" ? "/help" : `/help/${page}`} onClick={() => onLeave?.()} className="underline underline-offset-2">
                {page === "" ? "/help" : `/help/${page}`}
              </Link>
            </p>
          )}
        </>
      )}
    </>
  );

  if (surface === "page") {
    // The search and "All help topics" stay pinned under the site's navigation while the page
    // scrolls (David, UAT of PR #2020, R1). Marked as sticky navigation, so a landing clears it.
    return (
      <div className="space-y-5">
        <div
          data-sticky-nav
          data-testid="member-help-page-bar"
          className="sticky top-[var(--mobile-header-h,56px)] md:top-[109px] z-30 -mx-4 space-y-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur"
        >
          {searchBox}
          {!showingResults && allTopics}
        </div>
        {content}
      </div>
    );
  }

  // The panel: the topic and search stay pinned above the one region that scrolls (Issue #1623).
  // On a short screen (a phone held sideways) the topic and search share one row, so the
  // pinned part stays short and the help text keeps most of the height (Issue #2033).
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border pb-4 short:flex-row short:items-center short:pb-2" data-testid="member-help-header">
        {page !== "" && (
          <h1 className={`${TITLE} short:max-w-[50%] short:text-lg`} data-testid="member-help-title">
            {titleOf(page)}
          </h1>
        )}
        {searchBox}
      </div>
      <Scroller axis="y" frame="min-h-0 flex-1" className="space-y-5 overscroll-contain pt-4 short:pt-2" ref={scrollRef} data-testid="member-help-scroll">
        {content}
      </Scroller>
    </div>
  );
}
