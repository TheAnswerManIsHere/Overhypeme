/**
 * @purpose Landing on the credit pack (#1502, plan PLAN_PRICING_ENTRY_POINTS.md): an arrival at `/pricing#credits`, by an in-app link, a full page load or a repeat click while already there, brings the credit-pack offer into view, clear of the sticky header and the phone tab bar. Scoped to this one destination; every other route keeps the top reset, and admin Help keeps its own fragment scrolling.
 * @subsystem frontend-shell
 */
import { useEffect } from "react";

/** The element id the pricing page gives the credit-pack offer. */
export const CREDITS_TARGET_ID = "credits";

/** Where every "get more credits" action leads: the credit pack on the pricing page. */
export const CREDITS_HREF = `/pricing#${CREDITS_TARGET_ID}`;

/** True when the URL is the credits destination; the app's top reset yields for it. */
export function isCreditsArrival(pathname: string, hash: string): boolean {
  return pathname === "/pricing" && hash === `#${CREDITS_TARGET_ID}`;
}

// Wouter announces its own navigations as window events of these names
// (wouter v3 patches history.pushState); popstate and hashchange are the
// browser's. replaceState is left out: it rewrites the URL without the
// visitor asking to go anywhere.
export const NAVIGATION_EVENTS = ["pushState", "popstate", "hashchange"] as const;

/**
 * Mounted by the pricing page: it runs once the page exists, so a lazy load
 * that takes its time cannot outrun it, and it stops when the page leaves.
 */
export function useCreditsLanding(): void {
  useEffect(() => {
    let frame = 0;
    const land = () => {
      cancelAnimationFrame(frame);
      if (!isCreditsArrival(window.location.pathname, window.location.hash)) return;
      // After this commit's layout, and after the app's own scroll effects.
      frame = requestAnimationFrame(() => {
        document.getElementById(CREDITS_TARGET_ID)?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
      });
    };
    land();
    for (const e of NAVIGATION_EVENTS) window.addEventListener(e, land);
    return () => {
      cancelAnimationFrame(frame);
      for (const e of NAVIGATION_EVENTS) window.removeEventListener(e, land);
    };
  }, []);
}
