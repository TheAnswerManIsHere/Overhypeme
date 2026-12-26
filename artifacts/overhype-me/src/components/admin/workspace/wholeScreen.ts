/**
 * @purpose PROTOTYPE (Issue #2235): a fact opened from Facts or Moderation is a page of its own. While one is open the admin console steps out of the page (menu, header and list), so nothing behind it can scroll, and comes back where it was when it closes.
 * @subsystem admin-console
 */
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";

/** Says a page has taken the whole screen; the answer gives it back. */
export const WholeScreen = createContext<() => () => void>(() => () => {});

/** The console's side: whether to step out, with the list's scroll kept for the way back. */
export function useStepAside() {
  const [open, setOpen] = useState(0);
  const at = useRef(0);
  const pane = () => document.querySelector<HTMLElement>("[data-page-scroll]");
  const take = useCallback(() => {
    // Read before the console is hidden: a hidden pane forgets where it was.
    if (pane()?.offsetParent != null) at.current = pane()!.scrollTop;
    setOpen((n) => n + 1);
    return () => setOpen((n) => n - 1);
  }, []);
  const away = open > 0;
  useLayoutEffect(() => { const el = pane(); if (!away && el && at.current) el.scrollTop = at.current; }, [away]);
  return { away, take };
}

export function useTakeWholeScreen(): void {
  const take = useContext(WholeScreen);
  useLayoutEffect(() => take(), [take]);
}
