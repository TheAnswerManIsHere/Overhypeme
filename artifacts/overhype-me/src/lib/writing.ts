/**
 * @purpose Where words being written are kept while a member goes to Pricing or signs in (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3), for a day, each under the account writing them. Private writing (support, reports, counter-notices, Profile) stays in the tab it was written in (Q1: 1), and a second tab that a purchase finishes in is told where it is, never what it says; facts and comments are kept in the browser, and in their own tab besides, so that two tabs writing the same one each get their own back. What is sent takes away only itself. Written signed out, it follows the writer only through a sign-in that leads back to its own page, where it is what opens; what the account already had there waits behind it. Signing out removes all of it. No password, challenge or emailed link's token is ever part of it.
 * @subsystem accounts-auth
 */
import { keepingStopped } from "@/lib/keeping";
import { stableSerialize, type LoadedDraft, type StorageAdapter } from "@/lib/form-draft-storage";
import { behindPurchase, placeToReturn } from "@/lib/pricingRoute";

const PREFIX = "overhype.writing.";
const DRAFT = `${PREFIX}draft.`;
/** This tab's own copy of what is kept in the browser, where another tab may since have written over it. */
const MINE = `${PREFIX}mine.`;
/** The page this tab's sign-in leads back to. */
const LEADS_TO = `${PREFIX}signInLeadsTo`;
/** This tab's own mark. */
const TAB = `${PREFIX}tab`;
/** The page a purchase brought this tab back to. */
const CAME_BACK_TO = `${PREFIX}cameBackTo`;
/** In the browser: which page something private is being written on, and in which tab. Never the writing. */
const WHERE = `${PREFIX}where`;
const KEEP_MS = 24 * 60 * 60 * 1000;
const GUEST = "guest";

export type WritingStore = "tab" | "browser";
interface Kept { savedAt: number; page: string; value: unknown; passing?: true }

const storeOf = (s: WritingStore): Storage => (s === "tab" ? window.sessionStorage : window.localStorage);
const here = () => window.location.pathname;

function read(store: Storage, key: string): Kept | null {
  try {
    const k = JSON.parse(store.getItem(key) ?? "null") as Partial<Kept> | null;
    if (!k || typeof k.savedAt !== "number" || typeof k.page !== "string" || !("value" in k)) return null;
    return Date.now() - k.savedAt < KEEP_MS ? (k as Kept) : null;
  } catch {
    return null;
  }
}

function quietly<T>(run: () => T, otherwise: T): T {
  try { return run(); } catch { return otherwise; }
}

export interface WritingPlace {
  /** The form, and what it is about when it can be about more than one thing (a fact, a notice). */
  form: string;
  /** Null when signed out. Never read or written before this is known. */
  userId: string | null;
  store: WritingStore;
  /** Good for this journey only, as an emailed link's token is: gone on any page that is neither its own nor on the way, and never brought back once replaced. */
  passing?: boolean;
}

/** A `useFormDraft` store, one for each time the form is opened. Saving throws when the browser refuses, so the member can be asked before leaving. */
export function writingAdapter<T>({ form, userId, store: which, passing = false }: WritingPlace): StorageAdapter<T> {
  const keyFor = (owner: string) => `${DRAFT}${owner}.${form}`;
  const key = keyFor(userId ?? GUEST);
  /** Taken now: by the last save the member may be on another page already. */
  const page = here();
  const mine = which === "browser" && userId ? `${MINE}${userId}.${form}` : null;
  /** The account's own words that others, written signed out, took the place of. */
  const replaced = `${key}~replaced`;
  /** The words this opening of the form last read or kept. */
  let last: string | null = null;
  const loaded = (k: Kept): LoadedDraft<T> => { last = stableSerialize(k.value); return { value: k.value as T, savedAt: k.savedAt }; };
  /** Gone, unless other words have been kept there since. */
  const remove = (store: Storage, at: string) => {
    const kept = read(store, at);
    if (!kept || stableSerialize(kept.value) === last) store.removeItem(at);
  };
  /** This account's now, in the browser's place and this tab's own. Throws, with nothing changed, when the browser refuses. */
  const take = (store: Storage, k: Kept) => {
    store.setItem(key, JSON.stringify(k));
    if (!mine) return;
    // Read first, so never left holding what this replaces.
    window.sessionStorage.removeItem(mine);
    quietly(() => window.sessionStorage.setItem(mine, JSON.stringify(k)), undefined);
  };
  return {
    load(): LoadedDraft<T> | null {
      return quietly(() => {
        const store = storeOf(which);
        const own = (mine && read(window.sessionStorage, mine)) || read(store, key);
        // Written before signing in: this writer's only when the sign-in led back here, and then what they were just writing.
        const guest = userId ? read(store, keyFor(GUEST)) : null;
        if (guest && guest.page === signInLeadsTo()) {
          quietly(() => {
            if (own && !passing && stableSerialize(own.value) !== stableSerialize(guest.value)) store.setItem(replaced, JSON.stringify(own));
            try { take(store, guest); } catch (refused) { store.removeItem(replaced); throw refused; }
            store.removeItem(keyFor(GUEST));
          }, undefined);
          return loaded(guest);
        }
        if (userId) store.removeItem(keyFor(GUEST));
        if (own) return loaded(own);
        store.removeItem(key);
        const before = read(store, replaced);
        if (!before) return null;
        take(store, before);
        store.removeItem(replaced);
        return loaded(before);
      }, null);
    },
    save(value: T): number {
      const savedAt = Date.now();
      if (keepingStopped()) return savedAt;
      const kept = stableSerialize({ savedAt, page, value, ...(passing && { passing }) } satisfies Kept);
      storeOf(which).setItem(key, kept);
      if (mine) window.sessionStorage.setItem(mine, kept);
      last = stableSerialize(value);
      if (which === "tab") sayWhere(page, savedAt);
      return savedAt;
    },
    clear(): void {
      quietly(() => { remove(storeOf(which), key); }, undefined);
      if (mine) quietly(() => { remove(window.sessionStorage, mine); }, undefined);
      if (which === "tab") quietly(() => { const where = whereIsIt(); if (where?.tab === thisTab() && where.page === page && !draftKeys(window.sessionStorage).some((k) => read(window.sessionStorage, k)?.page === page)) window.localStorage.removeItem(WHERE); }, undefined);
    },
  };
}

// ── Through a sign-in ────────────────────────────────────────────────

/** The sign-in page says where it leads: `from`, or the page behind the Pricing or checkout it came from. */
export function noteSignInLeadsTo(from: string | null): void {
  const place = behindPurchase(from) ?? placeToReturn(from);
  quietly(() => {
    if (place) window.sessionStorage.setItem(LEADS_TO, new URL(place, "http://localhost").pathname);
    else window.sessionStorage.removeItem(LEADS_TO);
  }, undefined);
}

/** Where a sign-in goes through. On any other page it leads nowhere any more: given up, still signed out, or over, once signed in and gone from the page it led to. */
const ON_THE_WAY = /^\/(login|signup|sign-in|check-email|verify-email|forgot-password|reset-password|onboard|account|invite|pricing|checkout)(\/|$)/;
export function noteSignInOver(path: string, signedIn: boolean): void {
  if (!isOnTheWay(path) && !(signedIn && path === signInLeadsTo())) quietly(() => window.sessionStorage.removeItem(LEADS_TO), undefined);
}

/** Whether `path` is on the way through Pricing, a checkout or a sign-in. */
export const isOnTheWay = (path: string): boolean => ON_THE_WAY.test(path);

/** The member is on `path`: whatever was good for one journey only has ended, unless this is its page or on the way. */
export function endPassing(path: string): void {
  if (isOnTheWay(path)) return;
  quietly(() => {
    const store = window.sessionStorage;
    for (const key of draftKeys(store)) { const k = read(store, key); if (k?.passing && k.page !== path) store.removeItem(key); }
  }, undefined);
}

const signInLeadsTo = (): string | null => quietly(() => window.sessionStorage.getItem(LEADS_TO), null);

function draftKeys(store: Storage, owner = ""): string[] {
  return Object.keys(store).filter((k) => k.startsWith(DRAFT + owner));
}

/** Someone is signed in: what was written signed out goes, except on the page their sign-in leads back to. */
export function settleGuestWriting(): void {
  for (const which of ["tab", "browser"] as const) quietly(() => {
    const store = storeOf(which);
    for (const key of draftKeys(store, `${GUEST}.`)) if (read(store, key)?.page !== signInLeadsTo()) store.removeItem(key);
  }, undefined);
}

/** Whether this tab holds private writing that its sign-in leads back to: the reason to keep the tab open. */
export function writingWaitsHere(): boolean {
  const place = signInLeadsTo();
  return !!place && quietly(() => draftKeys(window.sessionStorage).some((k) => read(window.sessionStorage, k)?.page === place), false);
}

// ── A purchase that finished in another tab ──────────────────────────

export function thisTab(): string {
  const kept = window.sessionStorage.getItem(TAB);
  if (kept) return kept;
  const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
  window.sessionStorage.setItem(TAB, id);
  return id;
}

interface Where { page: string; tab: string; at: number }
function whereIsIt(): Where | null {
  const w = JSON.parse(window.localStorage.getItem(WHERE) ?? "null") as Partial<Where> | null;
  return w && typeof w.page === "string" && typeof w.tab === "string" && typeof w.at === "number" && Date.now() - w.at < KEEP_MS ? (w as Where) : null;
}
function sayWhere(page: string, at: number): void {
  quietly(() => window.localStorage.setItem(WHERE, JSON.stringify({ page, tab: thisTab(), at } satisfies Where)), undefined);
}

/** A purchase brought this tab to `address`. */
export function noteCameBackTo(address: string): void {
  quietly(() => window.sessionStorage.setItem(CAME_BACK_TO, new URL(address, "http://localhost").pathname), undefined);
}

/** Whether this tab was brought here by a purchase whose writing is in another tab. */
export function writingIsElsewhere(): boolean {
  return quietly(() => {
    const where = whereIsIt();
    return !!where && where.page === here() && window.sessionStorage.getItem(CAME_BACK_TO) === here() && where.tab !== thisTab();
  }, false);
}

/** Part of forgetting this browser: every account's writing, in both stores, or only what this tab holds. */
export function clearWriting(stores: readonly WritingStore[] = ["tab", "browser"]): void {
  for (const which of stores) quietly(() => {
    const store = storeOf(which);
    // The others are where facts and comments were kept before they moved here.
    for (const key of Object.keys(store)) if (key.startsWith(PREFIX) || key === "submit_fact_draft" || key.startsWith("comment_draft::")) store.removeItem(key);
  }, undefined);
}
