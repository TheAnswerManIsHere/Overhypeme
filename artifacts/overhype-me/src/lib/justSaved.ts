/**
 * @purpose The one-use mark a save leaves for the page it lands on, so that page opens its share window once (plan docs/plans/PLAN_ONE_BUILDER.md, PI-2). It lives in the history entry, never in the address, so a copied link carries nothing and a reload or a later visit finds it spent.
 * @subsystem studio
 */
export const JUST_SAVED = { justSaved: true } as const;

/** Whether this visit came straight from a save. True once. */
export function takeJustSaved(): boolean {
  if ((window.history.state as { justSaved?: unknown } | null)?.justSaved !== true) return false;
  window.history.replaceState(null, "", window.location.href);
  return true;
}
