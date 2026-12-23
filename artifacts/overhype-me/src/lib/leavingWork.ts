/**
 * @purpose Leaving a page for Pricing without losing what is on it (docs/plans/PLAN_UPGRADE_RETURN.md): every open piece of work is saved first, and when this browser refuses to keep one the member is asked before anything is lost. Also which control they left by, so the page they come back to opens there.
 * @subsystem membership
 */
/** Save now; false when the browser would not keep it. Nothing to save is true. */
type Save = () => boolean;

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

/** Save everything open, then go; or ask first, if some of it could not be kept. */
export function leaveWithWork(go: () => void): void {
  const kept = [...open].map((save) => { try { return save(); } catch { return false; } });
  if (kept.every(Boolean) || !ask) { go(); return; }
  ask(go);
}

const SPOT = "overhype.leftBy";

/** The control the member is leaving by, named by its `data-spot`. */
export function noteSpot(spot: string): void {
  try { window.sessionStorage.setItem(SPOT, JSON.stringify({ path: window.location.pathname, spot })); } catch { /* the page opens at its top */ }
}

/** The spot this page was left by, once. */
export function takeSpot(): string | null {
  try {
    const left = JSON.parse(window.sessionStorage.getItem(SPOT) ?? "null") as { path?: string; spot?: string } | null;
    if (!left || left.path !== window.location.pathname) return null;
    window.sessionStorage.removeItem(SPOT);
    return typeof left.spot === "string" ? left.spot : null;
  } catch {
    return null;
  }
}
