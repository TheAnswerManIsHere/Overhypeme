/**
 * @purpose The filter words a list keeps in its own address (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §1): read from `?q=`, bounded to the shared rule's length, and written back replacing the history entry, every other parameter kept — so reload, Back and a shared link restore the filtered view.
 * @subsystem public-site
 */
import { useLocation, useSearch } from "wouter";
import { MAX_QUERY_LENGTH } from "@workspace/api-zod";

/** The filter in force and its setter; `onChange` runs first, for a list that restarts its paging. */
export function useUrlFilter(onChange?: () => void): [string, (next: string) => void] {
  const [location, setLocation] = useLocation();
  const search = useSearch();
  const filter = (new URLSearchParams(search).get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
  const setFilter = (next: string) => {
    const p = new URLSearchParams(search);
    if (next.trim()) p.set("q", next); else p.delete("q");
    const qs = p.toString();
    onChange?.();
    setLocation(`${location}${qs ? `?${qs}` : ""}`, { replace: true });
  };
  return [filter, setFilter];
}
