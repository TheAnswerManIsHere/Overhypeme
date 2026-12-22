/**
 * @purpose What the web app knows about read-only mode (launch Phase 16, increment 4): whether the site is paused for changes, learned from the public config read and from any request the server refused with READ_ONLY_MODE, so the site-wide notice shows and a refused action says why while the form keeps what the visitor typed.
 * @subsystem operations
 */

import { READ_ONLY_CODE, READ_ONLY_REFUSED_TITLE, READ_ONLY_REFUSED_MESSAGE, READ_ONLY_REFUSED_FULL, isReadOnlyAnswer } from "./readOnlyCopy";

export { READ_ONLY_CODE, READ_ONLY_REFUSED_TITLE, READ_ONLY_REFUSED_MESSAGE, READ_ONLY_REFUSED_FULL };

/**
 * The maintenance sentence (David, Issue #1107): the site-wide banner, and the
 * explanation on every control grayed out while the site is paused (#1109).
 */
export const READ_ONLY_EXPLANATION =
  "Overhype.me is undergoing maintenance. Real men get pedicures. Keep browsing but the site is read-only until we're done waiting for our toes to dry.";

/** The warning admin screens show instead of the banner while paused (David, #1109 Q30/Q31). */
export const READ_ONLY_ADMIN_WARNING =
  "The site is paused for the public. Admin changes still save. If you're about to restore the database or run a repair, stop: changes made now can be lost or collide.";

/** Added to the admin warning while paid AI work is paused, before the link to the Costs page (PLAN_AI_SPEND_ALERT.md, PI-10). */
export const READ_ONLY_ADMIN_AI_PAUSED = "Paid AI work is paused, which keeps the site read-only until you";

type Listener = (on: boolean) => void;

let on = false;
/** Until when a background read that contradicts this tab's own save is ignored (Issue #1114). */
let heldUntil = 0;
/**
 * The value this tab last saved. Kept apart from `on`, which a refused request
 * can change during the hold: reads are judged against what was saved, never
 * against what the notice currently shows (PR #1422, review round 1).
 */
let saved = false;
const listeners = new Set<Listener>();
const refusalListeners = new Set<() => void>();

export function isReadOnlyNow(): boolean {
  return on;
}

export function setReadOnlyNow(next: boolean): void {
  if (next === on) return;
  on = next;
  for (const l of listeners) l(on);
}

/**
 * How long, after this tab saves the switch, a background read of the public
 * config that disagrees with the save is ignored (Issue #1114). Each server
 * trusts its copy of the switch for 30 s (api-server `lib/readOnlyMode.ts`,
 * `READ_ONLY_REFRESH_MS`), so on a live site with more than one server, one
 * that has not picked the save up can answer with the old value for up to
 * 30 s after it; the 5 s on top covers that answer's time in flight.
 */
export const SAVE_HOLD_MS = 35_000;

/**
 * This tab saved the switch: the notice follows the save at once (Issue
 * #1111) and holds it against contradicting background reads for
 * SAVE_HOLD_MS (Issue #1114). A refused request still shows the notice.
 */
export function noteReadOnlySaved(next: boolean): void {
  saved = next;
  heldUntil = Date.now() + SAVE_HOLD_MS;
  setReadOnlyNow(next);
}

/**
 * A background read of the switch (the notice's own once-a-minute read, or
 * the tab returning). Within SAVE_HOLD_MS of this tab's own save, a value that
 * contradicts the save came from a server that has not picked it up yet, so
 * it is ignored; a value agreeing with the save, or any value after the hold,
 * is taken. The comparison is with the saved value, not the notice: a refusal
 * during the hold turns the notice on, and a later read agreeing with a saved
 * "off" must still clear it.
 */
export function applyReadOnlyRead(flag: boolean): void {
  if (flag !== saved && Date.now() < heldUntil) return;
  setReadOnlyNow(flag);
}

export function onReadOnlyChange(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function onReadOnlyRefusal(l: () => void): () => void {
  refusalListeners.add(l);
  return () => refusalListeners.delete(l);
}

/** A request was refused because the site is paused. */
export function noteReadOnlyRefusal(): void {
  setReadOnlyNow(true);
  for (const l of refusalListeners) l();
}

/**
 * Reads an API response for the read-only refusal without consuming it: the
 * caller's own handling (an error message, a form that keeps its input) still
 * reads the original.
 */
export async function inspectForReadOnly(response: Response): Promise<void> {
  if (response.status !== 503) return;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    if (body?.code === READ_ONLY_CODE) noteReadOnlyRefusal();
  } catch {
    /* not JSON: not ours */
  }
}

/**
 * Whether a failed request was refused because the site is read-only: its own
 * response is a 503 carrying READ_ONLY_CODE. Accepts the API client's error
 * (status + parsed data) or a response's status and parsed body. A caller uses
 * it to skip its own generic failure toast, since the refusal already raised
 * one that says why and only one toast shows at a time (Issue #1107). Decided
 * from this request alone, never from whether the site is known to be paused:
 * a request can fail for another reason while it is.
 */
export function isReadOnlyRefusal(failure: unknown, body?: unknown): boolean {
  if (!failure || typeof failure !== "object") return false;
  const f = failure as { status?: unknown; data?: unknown };
  return isReadOnlyAnswer(f.status, body !== undefined ? body : f.data);
}

/**
 * Before a full-page navigation that the server would refuse while paused
 * (linking a sign-in provider), asks the public config whether the site is
 * paused now. A navigation is not a fetch, so a refusal would land on the
 * server's raw error page instead of reaching the app (#1109 D8). When paused,
 * it raises the refusal (banner and popup) and answers false; when it cannot
 * tell, it answers true and the server stays the guarantee.
 */
export async function confirmNotReadOnly(): Promise<boolean> {
  if (on || (await fetchReadOnlyFlag()) === true) {
    noteReadOnlyRefusal();
    return false;
  }
  return true; // open, or cannot tell: the server stays the guarantee
}

/** The switch as the public config reports it now; null when it cannot be read. */
export async function fetchReadOnlyFlag(): Promise<boolean | null> {
  try {
    const res = await fetch("/api/config", { credentials: "include" });
    if (!res.ok) return null;
    const body = (await res.json()) as { readOnlyMode?: unknown };
    return typeof body.readOnlyMode === "boolean" ? body.readOnlyMode : null;
  } catch {
    return null;
  }
}

/**
 * Read the switch and show what it says. A failed read keeps what is known; one
 * contradicting this tab's own recent save is held off (Issue #1114, `applyReadOnlyRead`).
 */
export async function refreshReadOnlyNotice(): Promise<void> {
  const flag = await fetchReadOnlyFlag();
  if (flag !== null) applyReadOnlyRead(flag);
}

/** Whether paid AI work is paused, for an admin's screen; false when it cannot be read (or this admin may not). */
export async function fetchAiPaused(): Promise<boolean> {
  try {
    const res = await fetch("/api/admin/costs/pause", { credentials: "include" });
    if (!res.ok) return false;
    return ((await res.json()) as { state?: { paused?: unknown } }).state?.paused === true;
  } catch {
    return false;
  }
}

/** Test seam. */
export function __resetReadOnlyNoticeForTests(): void {
  on = false;
  heldUntil = 0;
  saved = false;
  listeners.clear();
  refusalListeners.clear();
}
