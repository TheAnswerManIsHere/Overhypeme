/**
 * @purpose Keyboard focus on navigation (Issue #1596, launch accessibility pass, increment 1): after a route change focus moves to the new page's main heading, so a keyboard or screen-reader user starts reading the page they asked for instead of the link they left. An arrival at a section (a Profile section, the credit pack) puts focus in that section instead, so Tab continues where the reader is. Focus is never taken while a dialog is open, never moved to nothing while a lazily loaded page is still arriving, and never taken back from something the visitor or the page has focused since.
 * @subsystem frontend-shell
 */
import { useEffect, useRef } from "react";
import { CREDITS_TARGET_ID, isCreditsArrival } from "@/lib/creditsLanding";
import { profileSectionArrival } from "@/lib/profileLanding";
import { focusReadingPosition, isVisible } from "@/lib/dialogFocus";

export type FocusTarget = { kind: "heading" } | { kind: "section"; id: string };

/** Where focus goes for this address: a section arrival's section, else the page's main heading. */
export function routeFocusTarget(pathname: string, hash: string): FocusTarget {
  if (isCreditsArrival(pathname, hash)) return { kind: "section", id: CREDITS_TARGET_ID };
  const section = profileSectionArrival(pathname, hash);
  if (section) return { kind: "section", id: section };
  return { kind: "heading" };
}

/** How long a page may take to arrive before the hand-off gives up and leaves focus where it is. */
const WAIT_MS = 10_000;

/** True while any modal dialog is showing: its own focus management owns the page. */
export function dialogOpen(doc: Document = document): boolean {
  return [...doc.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].some(isVisible);
}

/** The page's main heading: the first visible h1 inside <main>, else anywhere outside a dialog. */
export function mainHeading(doc: Document = document): HTMLElement | null {
  const usable = (h: HTMLElement) => isVisible(h) && !h.closest('[role="dialog"], [role="alertdialog"]');
  return [...doc.querySelectorAll<HTMLElement>("main h1")].find(usable)
    ?? [...doc.querySelectorAll<HTMLElement>("h1")].find(usable)
    ?? null;
}

/**
 * Runs the hand-off once per change of `location`, never on the first load
 * (the browser starts a fresh page at its top). Returns nothing; mounted once
 * inside the router.
 */
export function useRouteFocus(location: string): void {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const origin = document.activeElement;
    const target = routeFocusTarget(window.location.pathname, window.location.hash);
    let stopped = false;
    const stop = () => {
      stopped = true;
      observer.disconnect();
      window.clearTimeout(deadline);
      cancelAnimationFrame(frame);
    };
    // The visitor, or the page itself (an autofocused field), has put focus somewhere since.
    const movedOn = () => {
      const active = document.activeElement;
      return active !== null && active !== document.body && active !== origin && document.contains(active);
    };
    const attempt = () => {
      if (stopped) return;
      if (dialogOpen()) return;
      if (movedOn()) { stop(); return; }
      const el = target.kind === "section" ? document.getElementById(target.id) : mainHeading();
      if (!el || !isVisible(el)) return;
      focusReadingPosition(el);
      stop();
    };
    // One attempt per frame however many mutations land in it: each attempt reads layout.
    let frame = 0;
    const schedule = () => {
      if (frame || stopped) return;
      frame = requestAnimationFrame(() => { frame = 0; attempt(); });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    const deadline = window.setTimeout(stop, WAIT_MS);
    // After this commit's layout and the app's own scroll effects.
    schedule();
    return stop;
  }, [location]);
}
