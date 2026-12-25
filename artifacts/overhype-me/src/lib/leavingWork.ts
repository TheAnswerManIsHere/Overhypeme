/**
 * @purpose Leaving a page for Pricing without losing what is on it (docs/plans/PLAN_UPGRADE_RETURN.md): every open piece of work is saved first, and when this browser refuses to keep one the member is asked before anything is lost. Also which control they left by, so the page they come back to opens there.
 * @subsystem membership
 */
/** Save now; false when the browser would not keep it. Nothing to save is true. */
type Save = () => boolean | Promise<boolean>;

const open = new Set<Save>();
let ask: ((leave: () => void) => void) | null = null;

/** An open form or making page: saved whenever the member leaves for Pricing. Answers its own removal. */
export function registerWork(save: Save): () => void {
  open.add(save);
  return () => { open.delete(save); };
}

/** The dialog that asks (`CantSaveDialog`). */
export function onCantSave(show: (leave: () => void) => void): () => void {
  ask = show;
  return () => { if (ask === show) ask = null; };
}

let leaving = false;
let over: ReturnType<typeof setTimeout> | undefined;
const stayed = () => { clearTimeout(over); leaving = false; };
/** On the way to Pricing with everything that can be kept, kept: Profile's own question then asks only about what cannot. */
export function isLeavingWithWork(): boolean {
  return leaving;
}

/** A page with typing to guard has opened: the leave before it is over, however lately it began, and a Back from here is asked about (Issue #2313). */
export const leaveIsOver = stayed;

/** Save everything open, then go; or ask first, if some of it could not be kept. */
export function leaveWithWork(go: () => void): void {
  const depart = () => {
    leaving = true;
    // A full page load leaves after this returns; a page that stayed after all asks as usual again.
    clearTimeout(over);
    over = setTimeout(stayed, 1_000);
    go();
  };
  const decide = (kept: boolean[]) => { if (kept.every(Boolean) || !ask) depart(); else ask(depart); };
  const saves = [...open].map((save) => { try { return save(); } catch { return false; } });
  // At once whenever it can be: only a photo's store takes its time.
  if (saves.every((s) => typeof s === "boolean")) decide(saves as boolean[]);
  else void Promise.all(saves.map((s) => Promise.resolve(s).catch(() => false))).then(decide);
}

const SPOT = "overhype.leftBy";

/** The control the member is leaving by, named by its `data-spot`. */
export function noteSpot(spot: string): void {
  try { window.sessionStorage.setItem(SPOT, JSON.stringify({ path: window.location.pathname, spot })); } catch { /* the page opens at its top */ }
}

/** The spot this page was left by, left where it is: for a part of the page that has to open first. */
export function peekSpot(): string | null {
  try {
    const left = JSON.parse(window.sessionStorage.getItem(SPOT) ?? "null") as { path?: string; spot?: string } | null;
    return left?.path === window.location.pathname && typeof left.spot === "string" ? left.spot : null;
  } catch {
    return null;
  }
}

/** The spot this tab noted, whatever its page, for a purchase that may finish in another tab. */
export function spotOfThisTab(): string | null {
  try { return window.sessionStorage.getItem(SPOT); } catch { return null; }
}

/** The tab the purchase came back in opens where the member left; one with a spot of its own keeps it. */
export function adoptSpot(spot: unknown): void {
  if (typeof spot !== "string") return;
  try { if (!window.sessionStorage.getItem(SPOT)) window.sessionStorage.setItem(SPOT, spot); } catch { /* the page opens at its top */ }
}

/** The spot this page was left by, once. */
export function takeSpot(): string | null {
  const spot = peekSpot();
  try { if (spot !== null) window.sessionStorage.removeItem(SPOT); } catch { /* it is only read again */ }
  return spot;
}
