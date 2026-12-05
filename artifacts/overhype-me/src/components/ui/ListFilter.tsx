/**
 * @purpose The one filter control every member list uses (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §1): it narrows the list in view, in place, as the member types. It is deliberately unlike search — the word "Filter", a funnel icon rather than a magnifier, a placeholder naming its list, a clear button and a match count — and it never records history. The typed words are passed up after a short pause; the list's reader does the matching (server-side, before paging).
 * @subsystem public-site
 */
import { useEffect, useRef, useState } from "react";
import { ListFilter as FilterIcon, X } from "lucide-react";
import { MAX_QUERY_LENGTH } from "@workspace/api-zod";
import { Button, cn } from "./Button";

/** How long typing pauses before the list is asked to narrow. */
const SETTLE_MS = 300;

export function ListFilter({
  value,
  onChange,
  listName,
  matches,
  className,
}: {
  /** The filter in force (usually read from the page address). */
  value: string;
  /** Called with the new words once typing settles, and at once on clear. */
  onChange: (next: string) => void;
  /** What the list is, for the placeholder: "Filter these facts". */
  listName: string;
  /** How many items match, while a filter is in force and the count is known. */
  matches?: number | null;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const sent = useRef(value);
  // The latest handler, so a parent re-render never restarts the pause.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // A change from outside (Back, a link, a reset) replaces what is typed.
  useEffect(() => {
    if (value !== sent.current) { sent.current = value; setText(value); }
  }, [value]);

  useEffect(() => {
    if (text === sent.current) return;
    const t = setTimeout(() => { sent.current = text; onChangeRef.current(text); }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const clear = () => { setText(""); sent.current = ""; onChangeRef.current(""); };
  const active = value.trim() !== "";

  return (
    <div className={cn("flex items-center gap-3", className)} data-testid="list-filter">
      <label className="relative flex-1 min-w-0">
        <span className="sr-only">Filter</span>
        <FilterIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
        <input
          type="text"
          value={text}
          maxLength={MAX_QUERY_LENGTH}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && text) { e.preventDefault(); clear(); } }}
          placeholder={`Filter ${listName}`}
          aria-label={`Filter ${listName}`}
          className="h-10 w-full rounded-full border border-border bg-card pl-9 pr-9 text-sm placeholder:text-muted-foreground focus-visible:border-primary transition-colors"
        />
        {text !== "" && (
          <button
            type="button"
            onClick={clear}
            aria-label="Clear filter"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </label>
      {active && matches != null && (
        <span className="shrink-0 text-xs font-semibold text-muted-foreground" data-testid="list-filter-count" aria-live="polite">
          {matches === 1 ? "1 match" : `${matches} matches`}
        </span>
      )}
    </div>
  );
}

/** A filtered list with nothing in it: what was filtered, and the way back to the whole list. */
export function ListFilterEmpty({ q, onClear, className }: { q: string; onClear: () => void; className?: string }) {
  return (
    <div className={cn("text-center py-12 bg-card border-2 border-dashed border-border rounded-sm", className)} data-testid="list-filter-empty">
      <p className="text-muted-foreground text-lg font-medium mb-4">Nothing here matches "{q}".</p>
      <Button variant="outline" size="sm" onClick={onClear}>Clear filter</Button>
    </div>
  );
}
