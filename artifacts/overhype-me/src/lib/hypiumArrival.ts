/**
 * @purpose A new membership's Hypium that the server says has not arrived yet (docs/plans/PLAN_UPGRADE_RETURN.md): which purchase it is, kept for its account so a reload still knows, and the read that answers whether that purchase's own grant has arrived. Never guessed from the balance, which other events move.
 * @subsystem membership
 */
import { useSyncExternalStore } from "react";
import { useAuth } from "@workspace/replit-auth-web";

const KEY = "overhype.hypiumArriving";

export const ON_ITS_WAY = "Your Hypium is on its way. This updates by itself.";

export interface Arrival { userId: string; priceId: string; attemptId: string; since: number; /** Another tab stopped waiting: ask now, and refresh this page's own reads, before believing it. */ askNow?: boolean }

const listeners = new Set<() => void>();
let current: Arrival | null = load();

function load(): Arrival | null {
  try {
    const a = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<Arrival> | null;
    if (!a || typeof a.userId !== "string" || typeof a.priceId !== "string" || typeof a.attemptId !== "string" || typeof a.since !== "number") return null;
    // However long ago: it is on its way until that purchase's own grant arrives.
    return a as Arrival;
  } catch {
    return null;
  }
}

function publish(next: Arrival | null): void {
  current = next;
  for (const l of listeners) l();
}

function set(next: Arrival | null): void {
  try {
    if (next) window.localStorage.setItem(KEY, JSON.stringify(next));
    else window.localStorage.removeItem(KEY);
  } catch { /* this page still knows; a reload will not */ }
  publish(next);
}

export function hypiumArriving(a: Omit<Arrival, "since">): void { set({ ...a, since: Date.now() }); }

/** The wait is over: arrived, or signed out. */
export function hypiumArrived(): void { set(null); }

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab bought, or saw it arrive.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    const kept = load();
    // The tab that saw it arrive refreshed only its own page; this one still holds the old cost.
    if (kept || current) publish(kept ?? { ...current!, askNow: true });
  };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

/** This account's Hypium still on its way, or null. */
export function useHypiumArriving(): Arrival | null {
  const { user } = useAuth();
  const arrival = useSyncExternalStore(subscribe, () => current, () => null);
  return arrival && arrival.userId === user?.id ? arrival : null;
}

export type ArrivalAnswer = "outstanding" | "arrived" | "unread";

/** Ask whether that purchase's Hypium has arrived. A read that fails is `unread`, never `outstanding`. */
export async function readArrival(priceId: string, attemptId: string, f: typeof fetch = fetch): Promise<ArrivalAnswer> {
  try {
    const res = await f(`/api/stripe/checkout/attempt?${new URLSearchParams({ price: priceId, attempt: attemptId }).toString()}`, { credentials: "include" });
    const body = res.ok ? ((await res.json()) as { hypium?: unknown }) : null;
    return body?.hypium === "outstanding" || body?.hypium === "arrived" ? body.hypium : "unread";
  } catch {
    return "unread";
  }
}

/** Every few seconds for the first minute, then as often as the balance itself is read. */
export function nextCheckMs(waited: number, ordinary: number): number {
  return waited < 60_000 ? 3_000 : ordinary;
}
