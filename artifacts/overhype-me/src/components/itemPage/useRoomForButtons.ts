/**
 * @purpose Gives the main buttons beside a meme's or an Overhype's picture their room (docs/plans/PLAN_BUTTONS_IN_VIEW.md, MNC-3): where a long fact above them would push them past the foot of the window, or under a notice or the sign that there is more below, it says how tall the fact may be, and the fact scrolls. Null where they fit, and on a phone, whose buttons are pinned.
 * @subsystem public-site
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";

/** Two lines of the fact and a little of the third, so it always reads as a fact that goes on. */
const LEAST_PX = 84;
const GAP_PX = 12;
/** The sign-in-failed notice stands this far over what is under it (index.css). */
const FAILED_GAP_PX = 8;
/** The height of the page's sign (PageMoreBelow). */
const SIGN_PX = 32;

export function useRoomForButtons(): { column: (el: HTMLElement | null) => void; factHeight: number | null } {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [factHeight, setFactHeight] = useState<number | null>(null);
  const last = useRef<number | null>(null);
  const read = useCallback(() => {
    if (!el) return;
    const buttons = el.querySelector<HTMLElement>("[data-main-buttons]");
    const fact = el.querySelector<HTMLElement>("[data-item-fact]");
    let next: number | null = null;
    if (buttons && fact && getComputedStyle(buttons).position === "sticky") {
      // Where the buttons come to rest in the page, whatever has been scrolled: under everything before them.
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      let top = el.getBoundingClientRect().top + window.scrollY;
      for (const part of el.children) {
        if (part.contains(buttons)) break;
        top += (part.contains(fact) ? fact.scrollHeight : (part as HTMLElement).offsetHeight) + gap;
      }
      const root = getComputedStyle(document.documentElement);
      const [firstVisit, signInFailed] = ["--analytics-notice-h", "--auth-failed-h"].map((v) => parseFloat(root.getPropertyValue(v)) || 0) as [number, number];
      const notices = firstVisit + (signInFailed && signInFailed + FAILED_GAP_PX);
      const over = top + buttons.offsetHeight + GAP_PX - (window.innerHeight - notices - SIGN_PX);
      if (over > 0) next = Math.max(LEAST_PX, fact.scrollHeight - over);
      if (next !== null && next >= fact.scrollHeight) next = null;
    }
    if (next !== last.current) { last.current = next; setFactHeight(next); }
  }, [el]);
  useLayoutEffect(() => {
    if (!el) return;
    read();
    window.addEventListener("resize", read);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    sizes?.observe(el);
    // The first-visit notice comes and goes over the foot of the window.
    const notice = new MutationObserver(read);
    notice.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => { window.removeEventListener("resize", read); sizes?.disconnect(); notice.disconnect(); };
  }, [el, read]);
  return { column: setEl, factHeight };
}
