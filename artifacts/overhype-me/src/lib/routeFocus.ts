/**
 * @purpose Keyboard focus on navigation (Issue #1596, launch accessibility pass, increment 1): after a route change focus moves to the new page's main heading, so a keyboard or screen-reader user starts reading the page they asked for instead of the link they left. An arrival at a section (a Profile section, the credit pack) puts focus in that section instead, however it arrives — another page, the same page, Back or Forward, or a first load — so Tab continues where the reader is. Focus is never taken while a dialog is open, never moved to nothing while a lazily loaded page is still arriving, and never taken back from something the visitor or the page has focused since.
 * @subsystem frontend-shell
 */
import { useEffect, useRef } from "react";
import { CREDITS_TARGET_ID, NAVIGATION_EVENTS, isCreditsArrival } from "@/lib/creditsLanding";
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
 * Moves focus to `target` once it exists, as a reading position. Waits while a
 * dialog is showing and while a lazily loaded page is still arriving; gives up
 * when the visitor or the page has focused something since, or after WAIT_MS.
 * Returns the stop.
 */
function handOff(target: FocusTarget): () => void {
  const origin = document.activeElement;
  let stopped = false;
  let frame = 0;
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
  const schedule = () => {
    if (frame || stopped) return;
    frame = requestAnimationFrame(() => { frame = 0; attempt(); });
  };
  const observer = new MutationObserver(schedule);
  const deadline = window.setTimeout(() => stop(), WAIT_MS);
  function stop() {
    stopped = true;
    observer.disconnect();
    window.clearTimeout(deadline);
    cancelAnimationFrame(frame);
  }
  observer.observe(document.body, { childList: true, subtree: true });
  // After this commit's layout and the app's own scroll effects.
  schedule();
  return stop;
}

/**
 * Mounted once inside the router. Heading focus follows a change of pathname,
 * never the first load (the browser starts a fresh page at its top). A
 * section arrival follows the same signals its scroll landing does (lib/
 * creditsLanding.ts, lib/profileLanding.ts): the first load at a section
 * address, and every navigation event, so a same-page fragment change, a
 * repeat of the same section link and Back or Forward all land focus too.
 */
export function useRouteFocus(location: string): void {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const target = routeFocusTarget(window.location.pathname, window.location.hash);
    // A section arrival is the listener's below.
    if (target.kind !== "heading") return;
    return handOff(target);
  }, [location]);

  useEffect(() => {
    let stop: (() => void) | null = null;
    const arrive = () => {
      const target = routeFocusTarget(window.location.pathname, window.location.hash);
      if (target.kind !== "section") return;
      stop?.();
      stop = handOff(target);
    };
    arrive();
    for (const e of NAVIGATION_EVENTS) window.addEventListener(e, arrive);
    return () => {
      stop?.();
      for (const e of NAVIGATION_EVENTS) window.removeEventListener(e, arrive);
    };
  }, []);
}
