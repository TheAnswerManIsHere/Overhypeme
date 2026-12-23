/**
 * @purpose When this browser stops keeping anyone's unfinished work: signing out, here or in another of its tabs (docs/plans/PLAN_UPGRADE_RETURN.md, MNC-5 and MNC-8). Every store asks as it writes, so a save still waiting, one made as the page goes, or a photo refused late puts nothing back. For good: signing out always ends in a new page.
 * @subsystem accounts-auth
 */
let stopped = false;

export const keepingStopped = (): boolean => stopped;
export function stopKeeping(): void { stopped = true; }

/** The last sign-out of this browser; and, in each tab, the last one it has acted on. */
const SIGNED_OUT = "overhype.signedOut";

const NONE = "none";

function mark(store: () => Storage): string | null {
  try { return store().getItem(SIGNED_OUT); } catch { return null; }
}
const browser = () => window.localStorage;
const tab = () => window.sessionStorage;
function acted(): void {
  try { tab().setItem(SIGNED_OUT, mark(browser) ?? NONE); } catch { /* this tab keeps nothing either */ }
}

/** Tell this browser's other tabs, which hold work of their own that this one cannot reach. */
export function tellOtherTabsSignedOut(): void {
  try { browser().setItem(SIGNED_OUT, `${Date.now()}.${Math.random().toString(36).slice(2)}`); } catch { /* they keep nothing it could reach */ }
  acted();
}

/**
 * Whenever another tab has signed out since this one last looked, `forget` what
 * this tab holds. A tab the phone had put to sleep looks as it wakes. Answers
 * its own end.
 */
export function whenSignedOutElsewhere(forget: () => void): () => void {
  // A new tab holds nothing from before it was opened.
  if (!mark(tab)) acted();
  const look = () => {
    const at = mark(browser);
    if (!at || at === mark(tab)) return;
    acted();
    forget();
  };
  const heard = (e: StorageEvent) => { if (e.key === SIGNED_OUT) look(); };
  const woke = () => { if (document.visibilityState === "visible") look(); };
  window.addEventListener("storage", heard);
  window.addEventListener("pageshow", look);
  document.addEventListener("visibilitychange", woke);
  look(); // One the phone had thrown away starts here again, with what it held.
  return () => {
    window.removeEventListener("storage", heard);
    window.removeEventListener("pageshow", look);
    document.removeEventListener("visibilitychange", woke);
  };
}
