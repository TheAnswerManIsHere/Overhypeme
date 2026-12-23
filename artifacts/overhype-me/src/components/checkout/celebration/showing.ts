/**
 * @purpose Whether a celebration is on its way or on screen, for the few things on a returning page that wait for it: a reopening window, a picture's sound and moving-on, and the control being brought into view (docs/plans/PLAN_PURCHASE_CELEBRATION.md).
 * @subsystem membership
 */
import { useSyncExternalStore } from "react";

let up = false;
const listeners = new Set<() => void>();

export const isCelebrating = (): boolean => up;
export function setCelebrating(next: boolean): void {
  if (up === next) return;
  up = next;
  for (const l of [...listeners]) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useCelebrating = (): boolean => useSyncExternalStore(subscribe, isCelebrating, () => false);
