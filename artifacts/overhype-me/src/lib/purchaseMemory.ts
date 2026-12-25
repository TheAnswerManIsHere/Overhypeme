/**
 * @purpose What this browser remembers so a purchase can end where it began when the address cannot carry it (docs/plans/PLAN_UPGRADE_RETURN.md): the page to come back to, kept against the account and the attempt, for a bank that finishes in another tab; and the checkout a sign-in is part of, under an opaque reference for a password reset and in this tab for a Google or Apple sign-in. Everything here lapses by itself and is forgotten on sign-out.
 * @subsystem membership
 */
import { adoptDrafts, draftsOfThisTab } from "@/lib/makingDrafts";
import { adoptSpot, spotOfThisTab } from "@/lib/leavingWork";
import { checkoutDestination, placeToReturn } from "@/lib/pricingRoute";

const RETURN = "overhype.purchaseReturn.";
const SIGN_IN = "overhype.purchaseSignIn.";
const TAB_SIGN_IN = "overhype.purchaseSignIn";

const RETURN_MS = 24 * 60 * 60 * 1000;
/** Longer than the hour a reset link works, so one opened at its end still finds its purchase. */
const SIGN_IN_MS = 2 * 60 * 60 * 1000;

/** The reference's shape, as the server accepts it on a reset link. */
const REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `drafts`: which unfinished work each page of the tab was on (`lib/makingDrafts.ts`), for a purchase that finishes in another tab. `spot`: the control the member left by (`lib/leavingWork.ts`), for the same. */
type Kept = { address: string; at: number; drafts?: Record<string, string>; spot?: string | null };

function read(store: () => Storage, key: string, maxAge: number): string | null {
  try {
    const kept = JSON.parse(store().getItem(key) ?? "null") as Partial<Kept> | null;
    if (!kept || typeof kept.address !== "string" || typeof kept.at !== "number") return null;
    return Math.abs(Date.now() - kept.at) < maxAge ? kept.address : null;
  } catch {
    return null;
  }
}

function write(store: () => Storage, key: string, address: string, work?: Pick<Kept, "drafts" | "spot">): boolean {
  try {
    store().setItem(key, JSON.stringify({ address, at: Date.now(), ...work } satisfies Kept));
    return true;
  } catch {
    return false; // Storage refused: the address in the bar still carries it in this tab.
  }
}

function drop(store: () => Storage, matches: (key: string) => boolean): void {
  try {
    const s = store();
    for (const key of Object.keys(s)) if (matches(key)) s.removeItem(key);
  } catch { /* nothing was kept */ }
}

const local = () => window.localStorage;
const tab = () => window.sessionStorage;
const returnKey = (userId: string, attemptId: string) => `${RETURN}${userId}.${attemptId}`;

/** Drops what has lapsed, so an abandoned purchase leaves nothing behind. */
function sweep(): void {
  drop(local, (key) => (key.startsWith(RETURN) && read(local, key, RETURN_MS) === null)
    || (key.startsWith(SIGN_IN) && read(local, key, SIGN_IN_MS) === null));
}

/** Keep the page this account's attempt came from. */
export function rememberReturn(userId: string, attemptId: string, from: string): void {
  sweep();
  write(local, returnKey(userId, attemptId), from, { drafts: draftsOfThisTab(), spot: spotOfThisTab() });
}

/** The page this account's attempt came from; never another account's or another attempt's. */
export function recallReturn(userId: string, attemptId: string): string | null {
  return placeToReturn(read(local, returnKey(userId, attemptId), RETURN_MS));
}

/** Back in whichever tab this is: open the work the purchase was made from, at the control it was left by. */
export function adoptReturnedWork(userId: string, attemptId: string): void {
  try {
    const kept = JSON.parse(window.localStorage.getItem(returnKey(userId, attemptId)) ?? "null") as Partial<Kept> | null;
    adoptDrafts(kept?.drafts);
    adoptSpot(kept?.spot);
  } catch { /* the newest work is opened instead */ }
}

export function forgetReturn(userId: string, attemptId: string): void {
  drop(local, (key) => key === returnKey(userId, attemptId));
}

/** Keep the checkout a password reset interrupts, answering the reference its emailed link carries. Null when it is not a purchase, or cannot be kept. */
export function keepSignIn(from: string | null): string | null {
  const checkout = checkoutDestination(from);
  if (!checkout) return null;
  sweep();
  const reference = crypto.randomUUID();
  return write(local, SIGN_IN + reference, checkout) ? reference : null;
}

/** The checkout a reference stands for. */
export function signInFor(reference: string | null): string | null {
  return reference && REFERENCE.test(reference) ? checkoutDestination(read(local, SIGN_IN + reference, SIGN_IN_MS)) : null;
}

export function forgetSignIn(reference: string | null): void {
  if (reference) drop(local, (key) => key === SIGN_IN + reference);
}

/** The parameter a reference travels in, on the forgot-password page and on the emailed link. */
export const CONTINUE_PARAM = "continue";

export function forgotPasswordHref(email: string, reference: string | null): string {
  const query = new URLSearchParams({ ...(email ? { email } : {}), ...(reference ? { [CONTINUE_PARAM]: reference } : {}) }).toString();
  return `/forgot-password${query ? `?${query}` : ""}`;
}

/** The reference this page's address carries. */
export function referenceHere(): string | null {
  return new URLSearchParams(window.location.search).get(CONTINUE_PARAM);
}

/** Say what this tab's Google or Apple sign-in is for: a purchase, or, with anything else, no purchase. */
export function noteTabSignIn(from: string | null): void {
  const checkout = checkoutDestination(from);
  if (!checkout || !write(tab, TAB_SIGN_IN, checkout)) drop(tab, (key) => key === TAB_SIGN_IN);
}

/** The checkout this tab's Google or Apple sign-in is for. */
export function tabSignIn(): string | null {
  return checkoutDestination(read(tab, TAB_SIGN_IN, SIGN_IN_MS));
}

/** Forget every purchase in progress: part of forgetting this browser. */
export function forgetPurchases(): void {
  drop(local, (key) => key.startsWith(RETURN) || key.startsWith(SIGN_IN));
  noteTabSignIn(null);
}
