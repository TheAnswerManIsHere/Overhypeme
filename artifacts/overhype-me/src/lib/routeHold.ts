/**
 * @purpose The router's side of Profile's unsaved-changes guard (plan PLAN_PROFILE_REDESIGN.md, Editing model; PR #1584 round 2): while the guard would ask, the router keeps reporting the guarded page's address, so a Back or Forward that moved the address before anything could stop it cannot unmount the page, whatever order the browser runs its listeners in and whatever renders meanwhile. The hold is derived on every read from the one mounted guard (is one mounted, and would it ask?), never a flag someone must clear, so it ends with the guard. Everywhere else, and whenever no guard holds, the router sees the browser's address exactly as wouter's own hook would.
 * @subsystem accounts-auth
 */
import { useSyncExternalStore } from "react";
import { navigate } from "wouter/use-browser-location";

/** What the mounted guard says the router should see, or null when it would not ask. */
export interface HeldAddress {
  pathname: string;
  search: string;
}

type Holder = () => HeldAddress | null;

let holder: Holder | null = null;
const listeners = new Set<() => void>();

/** Location events wouter itself listens to (it patches history to announce pushState and replaceState). */
const LOCATION_EVENTS = ["popstate", "pushState", "replaceState", "hashchange"] as const;

function subscribe(callback: () => void): () => void {
  for (const e of LOCATION_EVENTS) addEventListener(e, callback);
  listeners.add(callback);
  return () => {
    for (const e of LOCATION_EVENTS) removeEventListener(e, callback);
    listeners.delete(callback);
  };
}

/**
 * The guard mounts its holder and gets back the function that removes it.
 * Removing it (or any change in whether it would ask) tells the router to
 * read the address again.
 */
export function holdRoute(read: Holder): () => void {
  holder = read;
  routeHoldChanged();
  return () => {
    if (holder === read) holder = null;
    routeHoldChanged();
  };
}

/** The guard's answer to "would you ask?" may have changed: the router reads again. */
export function routeHoldChanged(): void {
  for (const callback of [...listeners]) callback();
}

/** The address the router renders: the held page while the guard would ask, else the browser's. */
export function routedPathname(): string {
  return holder?.()?.pathname ?? location.pathname;
}

export function routedSearch(): string {
  return holder?.()?.search ?? location.search;
}

/** Search for the router's `searchHook`: held with the pathname, so a page never reads one address's path with another's query. */
export const useRoutedSearch = (): string => useSyncExternalStore(subscribe, routedSearch, routedSearch);

/** wouter's browser-location hook, reading the address through the hold. */
export const useRoutedLocation = (): [string, typeof navigate] => [
  useSyncExternalStore(subscribe, routedPathname, routedPathname),
  navigate,
];
useRoutedLocation.searchHook = useRoutedSearch;
