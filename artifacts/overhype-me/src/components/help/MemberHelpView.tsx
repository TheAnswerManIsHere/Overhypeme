/**
 * @purpose One member help page as members read it, in the side panel or at its public `/help` address (launch Phase 13, increment 5): the page's generated text with its loading and "help couldn't load" states, search across member help, links that move within help or to the site, and "Still stuck? Contact us" opening the contact page with this page's category chosen. Lives only in help's own chunks.
 * @subsystem public-site
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link, useLocation } from "wouter";
import { Loader2, Search, LifeBuoy, ChevronLeft } from "lucide-react";
import { MEMBER_HELP_INDEX_TITLE, MEMBER_HELP_PAGES, findMemberHelpPage } from "@/generated/memberHelp/manifest";
import { loadMemberHelpContent } from "@/generated/memberHelp/content";
import { MEMBER_HELP_SEARCH_INDEX } from "@/generated/memberHelp/searchIndex";
import { searchHelp } from "@/components/admin/helpSearch";
import { Button } from "@/components/ui/Button";

/** Styling for generated member help HTML; the admin help page's, sized for a panel. */
const PROSE = [
  "text-[15px] leading-relaxed text-foreground/90",
  "[&_h1]:font-display [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:uppercase [&_h1]:tracking-wide [&_h1]:text-foreground [&_h1]:mb-4",
  "[&_h2]:font-display [&_h2]:text-lg [&_h2]:font-bold [&_h2]:uppercase [&_h2]:tracking-wide [&_h2]:text-foreground [&_h2]:mt-8 [&_h2]:mb-2 [&_h2]:scroll-mt-4",
  "[&_h3]:font-semibold [&_h3]:text-base [&_h3]:text-foreground [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:scroll-mt-4",
  "[&_p]:my-3",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:text-primary/80",
  "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[13px]",
  "[&_strong]:font-semibold [&_strong]:text-foreground",
].join(" ");

type LoadState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; html: string };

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
  const [, setLocation] = useLocation();

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    const load = loadMemberHelpContent(page);
    if (!load) { setState({ kind: "error" }); return; }
    load.then(
      (m) => { if (!cancelled) setState({ kind: "ready", html: m.html }); },
      () => { if (!cancelled) setState({ kind: "error" }); },
    );
    return () => { cancelled = true; };
  }, [page, attempt]);

  // Land on the section once its text is on screen; the top of the page otherwise.
  useEffect(() => {
    if (state.kind !== "ready") return;
    if (!section) return;
    bodyRef.current?.querySelector(`[id="${CSS.escape(section)}"]`)?.scrollIntoView({ block: "start" });
  }, [state, section]);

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
      setLocation(appPath);
    }
  }, [onHelpNavigate, onLeave, setLocation]);

  const meta = page === "" ? null : findMemberHelpPage(page);
  const category = meta?.supportCategory ?? "other";

  return (
    <div className="space-y-5">
      <label className="relative block">
        <span className="sr-only">Search help</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search help"
          data-testid="member-help-search"
          className="w-full rounded-sm border border-border bg-background py-2 pl-9 pr-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
      </label>

      {query.trim().length >= 2 ? (
        <section aria-label="Search results" data-testid="member-help-results">
          {hits.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing in help matches that. Try another word.</p>
          ) : (
            <ul className="space-y-2">
              {hits.map((h) => (
                <li key={`${h.doc}#${h.section}`}>
                  <button
                    type="button"
                    onClick={() => { setQuery(""); onHelpNavigate(h.doc, h.section); }}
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
          {page !== "" && (
            <button
              type="button"
              onClick={() => onHelpNavigate("", "")}
              className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"
              data-testid="member-help-all-topics"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> All help topics
            </button>
          )}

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
              <div className={PROSE} onClick={onBodyClick} dangerouslySetInnerHTML={{ __html: state.html }} />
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
    </div>
  );
}
