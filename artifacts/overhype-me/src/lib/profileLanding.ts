/**
 * @purpose Landing at a section of Profile (Issue #1531, plan PLAN_PROFILE_REDESIGN.md): an arrival at `/profile#<section>`, by an email link, a full page load, an in-app link, the billing portal's return or the round trip through sign-in, brings that section into view, clear of the sticky header, once the page has loaded and while the sections above it are still filling in. Stops the moment the visitor scrolls, taps or types. Every other route keeps the top reset.
 * @subsystem frontend-shell
 */
import { useEffect } from "react";

/**
 * The element ids Profile gives its sections, one per group of the redesign:
 * You, Account, Membership and credits, Email and notifications, Delete account.
 * `email` predates them and is what every email footer already links to.
 */
export const PROFILE_SECTIONS = {
  you: "you",
  account: "account",
  membership: "membership",
  email: "email",
  deleteAccount: "delete-account",
} as const;

export type ProfileSection = (typeof PROFILE_SECTIONS)[keyof typeof PROFILE_SECTIONS];

const SECTION_IDS: ReadonlySet<string> = new Set(Object.values(PROFILE_SECTIONS));

/** The space a landed section leaves above it for the sticky header (h-14 on phones, h-16 above). */
export const PROFILE_SECTION_ANCHOR = "scroll-mt-20 md:scroll-mt-24";

/** The address that opens Profile at one section. */
export function profileSectionHref(section: ProfileSection): string {
  return `/profile#${section}`;
}

/** The section this address lands on, or null when it is not a Profile section address. */
export function profileSectionArrival(pathname: string, hash: string): ProfileSection | null {
  if (pathname !== "/profile" || !hash.startsWith("#")) return null;
  const id = hash.slice(1);
  return SECTION_IDS.has(id) ? (id as ProfileSection) : null;
}

/** True when the URL lands at a Profile section; the app's top reset yields for it. */
export function isProfileSectionArrival(pathname: string, hash: string): boolean {
  return profileSectionArrival(pathname, hash) !== null;
}

/**
 * How long to wait for the section to exist: Profile renders a skeleton until
 * the profile read returns, and a section such as Membership renders after its
 * own read.
 */
const FIND_MS = 15_000;
/**
 * How long, once found, to keep the section in place while the page above it
 * is still filling in (credits, the handle card, the subscription): each of
 * those reads lands on its own and pushes everything below it down.
 */
const HOLD_MS = 6_000;

// Wouter announces its own navigations as window events of these names; popstate
// and hashchange are the browser's (the same set as `creditsLanding.ts`).
const NAVIGATION_EVENTS = ["pushState", "popstate", "hashchange"] as const;
// Any of these is the visitor taking over the scroll position.
const TAKEOVER_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Lands on one section and keeps it there until the page settles; returns the stop. */
function landOn(section: ProfileSection): () => void {
  const started = performance.now();
  let foundAt = 0;
  let frame = 0;
  let stopped = false;

  const align = () => {
    cancelAnimationFrame(frame);
    // After this commit's layout, and after the app's own scroll effects.
    frame = requestAnimationFrame(() => {
      if (stopped) return;
      const now = performance.now();
      const el = document.getElementById(section);
      if (!el) {
        if (now - started > FIND_MS) stop();
        return;
      }
      if (!foundAt) foundAt = now;
      el.scrollIntoView({ block: "start", behavior: "instant" as ScrollBehavior });
      if (now - foundAt > HOLD_MS) stop();
    });
  };

  // A section appearing, or anything above it growing, re-aligns.
  const mutations = new MutationObserver(align);
  mutations.observe(document.body, { childList: true, subtree: true });
  const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(align);
  resizes?.observe(document.body);
  const deadline = window.setTimeout(() => stop(), FIND_MS + HOLD_MS);
  for (const e of TAKEOVER_EVENTS) window.addEventListener(e, stop, { capture: true, passive: true });

  function stop() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frame);
    mutations.disconnect();
    resizes?.disconnect();
    window.clearTimeout(deadline);
    for (const e of TAKEOVER_EVENTS) window.removeEventListener(e, stop, { capture: true });
  }

  align();
  return stop;
}

/**
 * Mounted by Profile, above its loading and signed-out states, so an arrival
 * is honoured however long the page takes to exist and stops when Profile
 * leaves.
 */
export function useProfileSectionLanding(): void {
  useEffect(() => {
    let stop: (() => void) | null = null;
    const land = () => {
      stop?.();
      stop = null;
      const section = profileSectionArrival(window.location.pathname, window.location.hash);
      if (section) stop = landOn(section);
    };
    land();
    for (const e of NAVIGATION_EVENTS) window.addEventListener(e, land);
    return () => {
      stop?.();
      for (const e of NAVIGATION_EVENTS) window.removeEventListener(e, land);
    };
  }, []);
}
