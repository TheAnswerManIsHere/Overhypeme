/**
 * @purpose The global search box (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §1 and §4, increment 4): in the top nav on every page and at the head of the results page. While empty, a signed-in member's recent searches; from two characters, suggestions across facts, creators, tags, Overhypes and AI Images (at most ten rows on desktop, six on a phone; a leading `#` keeps them to tags); Enter opens the grouped results. It is the only thing that writes search history, and only on a submit — Enter, or choosing a recent search — never on typing, a suggestion or a results address. A combobox: arrows move through the rows, Enter takes the highlighted one, Escape closes.
 * @subsystem public-site
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Clock, Hash, Search as SearchIcon } from "lucide-react";
import { MAX_QUERY_LENGTH } from "@workspace/api-zod";
import { useRecentSearches, useSubmitSearch } from "@/hooks/use-search-history";
import { UserAvatar } from "@/components/UserAvatar";
import { LegendaryMark } from "@/components/creators/LegendaryMark";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { cn } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import {
  SEARCH_TYPES, SUGGEST_MIN_CHARS, TYPE_LABEL, creatorInitial, creatorResultHref, factHref, fetchSearch, overhypeHref, aiImageHref,
  searchKeys, tagResultHref, tagsOnlyQuery, type SearchGroups, type SearchType, type SearchItem,
} from "@/lib/searchApi";
import { sizedPictureUrl } from "@/lib/pictureSize";
import { Scroller } from "@/components/ui/Scroller";

/** How long typing pauses before suggestions are asked for. */
const SETTLE_MS = 200;
/** The most suggestion rows across all types. */
const DESKTOP_ROWS = 10;
const PHONE_ROWS = 6;
interface Row { key: string; type: SearchType | "recent"; href?: string; query?: string; content: ReactNode }

/**
 * Up to `max` rows from the groups, taken in turn from each type in the
 * results page's order, so every type with a match shows at least one row
 * before any shows a second; then the rows are grouped by type for display.
 */
export function pickSuggestions(groups: SearchGroups, max: number): SearchItem[] {
  const taken: Record<string, number> = {};
  const picked: SearchItem[] = [];
  let progress = true;
  while (picked.length < max && progress) {
    progress = false;
    for (const t of SEARCH_TYPES) {
      const items: readonly unknown[] = groups[t]?.items ?? [];
      const i = taken[t] ?? 0;
      if (i < items.length && picked.length < max) { picked.push({ type: t, item: items[i] } as SearchItem); taken[t] = i + 1; progress = true; }
    }
  }
  return SEARCH_TYPES.flatMap((t) => picked.filter((p) => p.type === t));
}

export function GlobalSearchBox({
  initialQuery = "",
  variant,
  autoFocus,
  onDone,
}: {
  initialQuery?: string;
  /** `nav`: the top bar's box; `page`: the results page's larger box. */
  variant: "nav" | "page";
  autoFocus?: boolean;
  /** Called after the box sends the member somewhere (the phone closes its search row). */
  onDone?: () => void;
}) {
  const [, setLocation] = useLocation();
  const [text, setText] = useState(initialQuery);
  const [settled, setSettled] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const isPhone = useIsMobile();
  const { name, pronouns, isFallback } = useRenderIdentity();

  // A new address (Back, a recent search on the results page) shows its own query.
  useEffect(() => { setText(initialQuery); setSettled(initialQuery); }, [initialQuery]);

  useEffect(() => {
    if (text === settled) return;
    const t = setTimeout(() => setSettled(text), SETTLE_MS);
    return () => clearTimeout(t);
  }, [text, settled]);

  const recent = useRecentSearches();
  const submitSearch = useSubmitSearch();

  const q = settled.trim();
  const maxRows = isPhone ? PHONE_ROWS : DESKTOP_ROWS;
  const onlyTags = tagsOnlyQuery(q);
  const wantSuggestions = open && q.replace(/^#+/, "").length >= SUGGEST_MIN_CHARS;
  const type: SearchType | null = onlyTags ? "tags" : null;
  const suggestions = useQuery({
    queryKey: searchKeys.groups(q, type, maxRows),
    queryFn: ({ signal }) => fetchSearch(q, { type, limit: maxRows, signal }),
    enabled: wantSuggestions,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  function submit(query: string) {
    if (!submitSearch(query)) return;
    close();
    onDone?.();
  }

  function go(href: string) {
    close();
    setLocation(href);
    onDone?.();
  }

  function close() { setOpen(false); setActive(-1); }

  const rows: Row[] = useMemo(() => {
    if (!open) return [];
    // The results page lists recent searches on the page itself, so its box does not repeat them.
    if (text.trim() === "") {
      if (variant === "page") return [];
      return recent.map((r) => ({
        key: `recent:${r}`, type: "recent" as const, query: r,
        content: <span className="flex items-center gap-2 truncate"><Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />{r}</span>,
      }));
    }
    if (!wantSuggestions || !suggestions.data) return [];
    return pickSuggestions(suggestions.data, maxRows).map((s): Row => {
      const t = s.type;
      switch (s.type) {
        case "facts": {
          const f = s.item;
          return { key: `f${f.id}`, type: t, href: factHref(f), content: <span className="line-clamp-2 break-words"><HighlightedFactText template={f.text} name={name} pronouns={pronouns} nameIsFallback={isFallback} /></span> };
        }
        case "creators": {
          const c = s.item;
          return {
            key: `c${c.handle}`, type: t, href: creatorResultHref(c),
            content: (
              <span className="flex items-center gap-2 min-w-0">
                <UserAvatar avatarUrl={c.avatarUrl} fallbackInitial={creatorInitial(c)} isLegendary={c.legendary === true} size="xs" />
                <span className="truncate">{c.displayName ?? c.handle}</span>
                {c.legendary && <LegendaryMark className="shrink-0" />}
                <span className="shrink-0 font-mono text-xs text-muted-foreground">@{c.handle}</span>
              </span>
            ),
          };
        }
        case "tags": {
          const g = s.item;
          return {
            key: `t${g.name}`, type: t, href: tagResultHref(g),
            content: (
              <span className="flex items-center gap-2">
                <Hash className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="truncate">{g.name}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{g.factCount} {g.factCount === 1 ? "fact" : "facts"}</span>
              </span>
            ),
          };
        }
        case "overhypes": {
          const m = s.item;
          return { key: `m${m.id}`, type: t, href: overhypeHref(m), content: <Thumb src={m.imageUrl} label="Overhype" createdAt={m.createdAt} madeWithAi={m.madeWithAi === true} /> };
        }
        case "ai-images": {
          const o = s.item;
          return { key: `o${o.id}`, type: t, href: aiImageHref(o), content: <Thumb src={o.imageUrl} label="AI Image" createdAt={o.createdAt} madeWithAi maxed={o.maxed === true} /> };
        }
      }
    });
  }, [open, text, recent, wantSuggestions, suggestions.data, maxRows, name, pronouns, isFallback, variant]);

  // The highlighted row never points past the list.
  useEffect(() => { if (active >= rows.length) setActive(rows.length - 1); }, [rows.length, active]);

  // A click outside closes the list.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  function choose(row: Row) {
    if (row.type === "recent") submit(row.query!);
    else if (row.href) go(row.href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // A keystroke that composes text (an input method choosing or confirming
    // characters) belongs to the input method, never to a search shortcut:
    // `isComposing`, and key code 229 for the confirming keystroke, which can
    // arrive after composition has ended (MDN, keydown events with IME).
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => (rows.length ? (a + 1) % rows.length : -1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (rows.length ? (a <= 0 ? rows.length - 1 : a - 1) : -1)); }
    else if (e.key === "Escape") { if (open) { e.preventDefault(); close(); } }
    else if (e.key === "Enter") {
      e.preventDefault();
      const row = active >= 0 ? rows[active] : undefined;
      if (row) choose(row); else submit(text);
    }
  }

  const showList = open && (rows.length > 0 || (wantSuggestions && (suggestions.isFetching || suggestions.isError || suggestions.data !== undefined)));
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const big = variant === "page";

  let lastType: Row["type"] | null = null;
  return (
    <div ref={rootRef} className="relative w-full" data-testid={`global-search-${variant}`}>
      <form role="search" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
        <label className="relative block">
          <span className="sr-only">Search Overhype.me</span>
          <SearchIcon className={cn("absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground", big ? "h-6 w-6" : "h-4 w-4 md:h-5 md:w-5")} aria-hidden="true" />
          <input
            type="search"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 && rows[active] ? optionId(active) : undefined}
            value={text}
            maxLength={MAX_QUERY_LENGTH}
            autoFocus={autoFocus}
            placeholder="Search facts, creators, tags, Overhypes…"
            onChange={(e) => { setText(e.target.value); setOpen(true); setActive(-1); }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            className={cn(
              "w-full rounded-md border border-transparent bg-secondary text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
              big ? "h-16 pl-12 pr-4 text-xl font-bold" : "h-10 pl-10 pr-3 text-sm",
            )}
            data-testid="global-search-input"
          />
        </label>
      </form>
      {showList && (
        <Scroller axis="y" frame="absolute left-0 right-0 top-full z-50 mt-1 max-h-[70vh] rounded-md border border-border bg-card shadow-xl" className="py-1" data-testid="global-search-list">
          <div id={listId} role="listbox" aria-label={text.trim() === "" ? "Your recent searches" : "Suggestions"}>
          {rows.map((row, i) => {
            const header = row.type !== lastType;
            lastType = row.type;
            return (
              <div key={row.key} role="presentation">
                {header && (
                  <div role="presentation" className="px-3 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                    {row.type === "recent" ? "Your recent searches" : TYPE_LABEL[row.type]}
                  </div>
                )}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => choose(row)}
                  onPointerMove={() => setActive(i)}
                  className={cn("cursor-pointer px-3 py-2 text-sm text-foreground", i === active && "bg-primary/15 text-primary")}
                  data-testid={row.type === "recent" ? "recent-search" : `suggestion-${row.type}`}
                >
                  {row.content}
                </div>
              </div>
            );
          })}
          </div>
          {text.trim() !== "" && wantSuggestions && (
            <SuggestionStatus
              loading={suggestions.isFetching && !suggestions.data}
              failed={suggestions.isError && !suggestions.data}
              empty={!!suggestions.data && rows.length === 0}
              q={q}
            />
          )}
          {text.trim() !== "" && (
            <button
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => submit(text)}
              className="mt-1 block w-full border-t border-border px-3 py-2 text-left text-sm font-medium text-primary hover:bg-primary/10"
              data-testid="global-search-see-all"
            >
              See all results for “{text.trim()}”
            </button>
          )}
        </Scroller>
      )}
    </div>
  );
}

/** A suggestion's picture, whole (never cropped); an AI picture says so in the row, where a 40-pixel thumbnail could not (Phase 17, increment 4). */
function Thumb({ src, label, createdAt, madeWithAi = false, maxed = false }: { src: string; label: string; createdAt: string; madeWithAi?: boolean; maxed?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <img src={sizedPictureUrl(src, "thumb")} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded bg-black object-contain" />
      <span>{label}</span>
      {madeWithAi && <span className="text-xs text-muted-foreground" data-testid="made-with-ai">· Made with AI</span>}
      {maxed && <span className="text-xs text-muted-foreground" data-testid="maxed-label">· Maxed</span>}
      <span className="font-mono text-xs text-muted-foreground">{new Date(createdAt).toLocaleDateString()}</span>
    </span>
  );
}

function SuggestionStatus({ loading, failed, empty, q }: { loading: boolean; failed: boolean; empty: boolean; q: string }) {
  if (loading) return <p className="px-3 py-2 text-sm text-muted-foreground" role="status"><BusyLabel>Searching…</BusyLabel></p>;
  if (failed) return <p className="px-3 py-2 text-sm text-muted-foreground" role="status">Suggestions didn't load. Press Enter to search.</p>;
  if (empty) return <p className="px-3 py-2 text-sm text-muted-foreground" role="status">No suggestions for “{q}”.</p>;
  return null;
}
