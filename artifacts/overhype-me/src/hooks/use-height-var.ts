/**
 * @purpose Publishes an element's height as a CSS variable on the root element, for as long as the element is there, so that what is locked beside it can keep clear of it: a making page's locked parts and the notices drawn over its foot (docs/plans/PLAN_MAKING_PAGES.md, PI-5).
 * @subsystem frontend-shell
 */
import { useCallback, useRef } from "react";

/** A ref for the element; the variable goes with it. */
export function useHeightVar(name: `--${string}`): (el: HTMLElement | null) => void {
  const stop = useRef<(() => void) | null>(null);
  return useCallback((el) => {
    stop.current?.();
    stop.current = null;
    if (!el) return;
    const root = document.documentElement;
    const write = () => root.style.setProperty(name, `${el.offsetHeight}px`);
    write();
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(write);
    // The whole box, so a change of padding alone is seen too.
    sizes?.observe(el, { box: "border-box" });
    stop.current = () => { sizes?.disconnect(); root.style.removeProperty(name); };
  }, [name]);
}
