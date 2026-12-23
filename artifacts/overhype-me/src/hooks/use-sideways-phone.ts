/**
 * @purpose Whether this device is a phone held sideways, for the Facts page's "Turn your phone upright" message (Issue #1738; plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md), and the visitor's "Show them anyway" choice, kept for the tab's life. A device fact, never a viewport one: a touch screen whose screen is phone-sized (its short side 500px or less), turned landscape by the screen's orientation (so an upright phone's keyboard never counts), and never an iPad in either of its browser identities, whatever its screen reports (Safari's fingerprinting protection can report a small window's size). Read on the first render and kept current as the device turns. The global short-screen layout (use-mobile.tsx) is untouched.
 * @subsystem public-site
 */
import { useLayoutEffect, useSyncExternalStore } from "react";

/** A screen whose short side is this or less is a phone's: iPhones report 320–440, every iPad 744 or more. */
export const PHONE_SCREEN_MAX_PX = 500;

export interface DeviceSignals {
  /** The primary pointer is coarse: a touch screen. */
  coarse: boolean;
  screenWidth: number;
  screenHeight: number;
  /** `screen.orientation.type`, where the browser has it (Safari from 16.4). */
  orientationType: string | null;
  /** The legacy `window.orientation` (0, ±90, 180), where the browser has it. */
  legacyOrientation: number | null;
  userAgent: string;
  maxTouchPoints: number;
}

/**
 * An iPad, in its mobile identity (`iPad` in the user agent) or its desktop
 * one, which iPadOS Safari presents by default: a Mac's user agent on a device
 * with more than one touch point (a real Mac reports none). An iPhone set to
 * "Request Desktop Website" looks the same and is excluded with it (Q7: 1).
 */
export function isIpad({ userAgent, maxTouchPoints }: Pick<DeviceSignals, "userAgent" | "maxTouchPoints">): boolean {
  return /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

/** The screen turned landscape, from the screen's orientation; unknown is not landscape. */
function landscape({ orientationType, legacyOrientation }: Pick<DeviceSignals, "orientationType" | "legacyOrientation">): boolean {
  if (orientationType) return orientationType.startsWith("landscape");
  if (legacyOrientation != null) return Math.abs(legacyOrientation) === 90;
  return false;
}

/** The decision, from the device's signals alone. */
export function isSidewaysPhone(s: DeviceSignals): boolean {
  // The cheap reading first: most screens are not a phone's.
  const shortSide = Math.min(s.screenWidth, s.screenHeight);
  return s.coarse && shortSide > 0 && shortSide <= PHONE_SCREEN_MAX_PX && !isIpad(s) && landscape(s);
}

export function readDeviceSignals(): DeviceSignals | null {
  if (typeof window === "undefined" || typeof screen === "undefined") return null;
  const legacy = (window as { orientation?: unknown }).orientation;
  return {
    coarse: typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches,
    screenWidth: screen.width,
    screenHeight: screen.height,
    orientationType: screen.orientation?.type ?? null,
    legacyOrientation: typeof legacy === "number" ? legacy : null,
    userAgent: navigator.userAgent ?? "",
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
  };
}

function snapshot(): boolean {
  if (typeof screen === "undefined" || Math.min(screen.width, screen.height) > PHONE_SCREEN_MAX_PX) return false;
  const s = readDeviceSignals();
  return s != null && isSidewaysPhone(s);
}

function subscribe(onChange: () => void) {
  const orientation = typeof screen !== "undefined" ? screen.orientation : undefined;
  orientation?.addEventListener?.("change", onChange);
  window.addEventListener("orientationchange", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    orientation?.removeEventListener?.("change", onChange);
    window.removeEventListener("orientationchange", onChange);
    window.removeEventListener("resize", onChange);
  };
}

/** A phone held sideways, now. */
export function useSidewaysPhone(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** The device's upright height and width (its screen's long and short sides), for sizing cards as on an upright phone. */
export function uprightScreen(): { height: number; width: number } {
  if (typeof screen === "undefined") return { height: 844, width: 390 };
  return { height: Math.max(screen.width, screen.height), width: Math.min(screen.width, screen.height) };
}

/** Where "Show them anyway" is kept: for the tab's life, across reloads and navigation. */
export const SHOW_SIDEWAYS_KEY = "overhype_facts_show_sideways";

// Held at module level and read from storage once, as the identity sheet's
// own tab-lifetime flag is (use-identity-gate.ts).
function readShow(): boolean {
  try { return sessionStorage.getItem(SHOW_SIDEWAYS_KEY) === "1"; } catch { return false; }
}
let shown = typeof window === "undefined" ? false : readShow();
const showListeners = new Set<() => void>();
function chooseShow() {
  shown = true;
  try { sessionStorage.setItem(SHOW_SIDEWAYS_KEY, "1"); } catch { /* blocked storage: the choice lasts this page load only */ }
  showListeners.forEach((l) => l());
}
function subscribeShow(onChange: () => void) {
  showListeners.add(onChange);
  return () => { showListeners.delete(onChange); };
}
const getShown = () => shown;

/** For tests: read the choice from storage again. */
export function reloadShowSidewaysForTest() { shown = readShow(); }

/** Whether the visitor chose "Show them anyway" in this tab, and the way to choose it. */
export function useShowSidewaysAnyway(): [boolean, () => void] {
  return [useSyncExternalStore(subscribeShow, getShown, () => false), chooseShow];
}

/** How long the page is held at its top after the turn-upright message appears, and after every turn while it shows. */
const HOLD_TOP_MS = 1000;

/**
 * Brings the turn-upright message into view while it shows. Turning sideways
 * part-way down a page changes no route, so nothing else resets the scroll, and
 * iPhone Safari moves the page again after the turn (it keeps the old position,
 * clamped to the now-short page, which leaves the footer on screen and the
 * message under the header), so the page is held at its top for a moment.
 */
export function useHoldTopWhile(showing: boolean): void {
  useLayoutEffect(() => {
    if (!showing) return;
    let holdUntil = 0;
    const hold = () => { holdUntil = performance.now() + HOLD_TOP_MS; window.scrollTo(0, 0); };
    const onScroll = () => { if (window.scrollY !== 0 && performance.now() < holdUntil) window.scrollTo(0, 0); };
    hold();
    window.addEventListener("resize", hold);
    window.addEventListener("orientationchange", hold);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("resize", hold);
      window.removeEventListener("orientationchange", hold);
      window.removeEventListener("scroll", onScroll);
    };
  }, [showing]);
}
