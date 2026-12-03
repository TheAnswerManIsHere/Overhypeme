/**
 * @purpose Remembers, for this browser tab, that the visit began on something shared — a shared meme (`/m/:slug`), a shared Overhype (`/o/:slug`) or a personalised share link — so an action that needs an account opens sign-up on Create account (Issue #1541, Q7: 1), surviving a refresh after the share parameters are stripped.
 * @subsystem accounts-auth
 */

const STORAGE_KEY = "overhype.sharedArrival";

type TabStorage = Pick<Storage, "getItem" | "setItem">;

function tabStorage(): TabStorage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Whether a landing path is a shared item's own page. */
export function isSharedLandingPath(path: string): boolean {
  const clean = path.split(/[?#]/)[0] ?? "";
  return /^\/(m|o)\/[^/]+\/?$/.test(clean);
}

// The page load's own signal, kept for when the tab's storage is unavailable.
let thisLoadArrived = false;

/**
 * Called once per page load, before rendering, with the landing path and
 * whether the address carried personalised-link parameters. A shared landing
 * marks the tab; anything else leaves an earlier mark in place.
 */
export function recordSharedArrival(landingPath: string, personalisedLink: boolean, storage: TabStorage | null = tabStorage()): void {
  if (!personalisedLink && !isSharedLandingPath(landingPath)) return;
  thisLoadArrived = true;
  try {
    storage?.setItem(STORAGE_KEY, "1");
  } catch {
    // Private mode or a full quota: this page load still knows.
  }
}

/** Whether this tab's visit began on something shared. */
export function isSharedArrival(storage: Pick<Storage, "getItem"> | null = tabStorage()): boolean {
  if (thisLoadArrived) return true;
  try {
    return storage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Test-only: forgets this page load's signal. */
export function resetSharedArrivalForTests(): void {
  thisLoadArrived = false;
}
