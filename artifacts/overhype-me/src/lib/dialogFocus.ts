/**
 * @purpose Focus containment for the app's own modal windows (Issue #1596, launch accessibility pass, increment 1): the windows built without the shared Radix dialog get what it gives — focus moves in when the window opens, Tab and Shift+Tab stay inside it, Escape closes it where the window has no Escape of its own, and focus returns to where it was when it closes.
 * @subsystem frontend-shell
 */
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";

const FOCUSABLE = [
  "a[href]", "button:not([disabled])", "input:not([disabled]):not([type=hidden])", "select:not([disabled])",
  "textarea:not([disabled])", "[tabindex]:not([tabindex='-1'])", "[contenteditable=true]",
].join(",");

/** True when the element takes up space on screen. */
export function isVisible(el: Element): boolean {
  return el.getClientRects().length > 0;
}

/**
 * The visible elements inside `root` that Tab stops on, in document order. An
 * element taken out of the tab order (tabindex="-1") is focusable but never a
 * Tab stop, so it is never a window's first or last control.
 */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  // A disabled control can carry a tabindex (the animated Button gets tabindex="0" from its press
  // gesture) and still never take focus: as a window's first or last stop it would swallow every
  // Tab (Issue #1618, the moderation review window).
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.getAttribute("tabindex") !== "-1" && !el.matches(":disabled") && isVisible(el));
}

/** Moves focus to `el` as a reading position: focusable from script only, no ring, no scroll. */
export function focusReadingPosition(el: HTMLElement): void {
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.setAttribute("data-focus-target", "");
  el.focus({ preventScroll: true });
}

/**
 * Gives focus back when a window closes: to `previous`, the element that had it
 * when the window opened, while that is still on the page. A window that opened
 * on its own (a first visit's name sheet) or whose opener has gone has nothing
 * to return to, so focus goes to the page's content as a reading position, as
 * the skip link puts it, rather than falling to the page body (Issue #1596,
 * increment 2).
 *
 * A window that closed because a link inside it moved to another page gives
 * nothing back: the new page's heading or section takes focus (lib/routeFocus.ts),
 * and returning it to the opener would take it from there. `openedOn` is the
 * pathname when the window opened; a different one now means the page changed.
 */
export function returnFocus(previous: HTMLElement | null, openedOn?: string): void {
  if (openedOn !== undefined && window.location.pathname !== openedOn) return;
  if (previous && previous !== document.body && document.contains(previous)) {
    previous.focus({ preventScroll: true });
    return;
  }
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const main = document.getElementById("main-content");
  if (main) focusReadingPosition(main);
}

/** Keeps Tab and Shift+Tab inside `root`; returns true when it moved focus. */
export function containTab(e: KeyboardEvent, root: HTMLElement): boolean {
  if (e.key !== "Tab" || e.defaultPrevented) return false;
  // Focus inside another window opened over this one (a Radix dialog or popover
  // in a portal) is that window's to manage.
  const owner = document.activeElement?.closest('[role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper]');
  if (owner && owner !== root && !root.contains(owner)) return false;
  const focusable = focusableIn(root);
  if (focusable.length === 0) { e.preventDefault(); return true; }
  const first = focusable[0]!;
  const last = focusable[focusable.length - 1]!;
  const active = document.activeElement;
  if (!root.contains(active)) { e.preventDefault(); first.focus(); return true; }
  // The panel itself holds focus when a window opens on it: it is an edge in both directions.
  if (active === root) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return true; }
  if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); return true; }
  if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); return true; }
  return false;
}

/** What opens over a page or a window without being a dialog, and takes Escape for itself. */
export const OPEN_LAYERS = '[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]';

/** The open windows, oldest first: only the newest one holds the keyboard (a sheet opened over a window). */
const open: object[] = [];

export interface DialogFocusOptions {
  /** Closes the window on Escape; leave it out when the window handles Escape itself. */
  onEscape?: () => void;
  /**
   * Where focus goes on opening: its first control (the default), or the panel
   * itself, for a window whose keys act on what was last focused.
   */
  initialFocus?: "first" | "panel";
}

/**
 * For a window that is mounted while open: `ref` is its panel (the element
 * carrying role="dialog").
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, opts: DialogFocusOptions = {}): void {
  const onEscape = useRef(opts.onEscape);
  onEscape.current = opts.onEscape;
  const initialFocus = opts.initialFocus ?? "first";
  useEffect(() => {
    const token = {};
    open.push(token);
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openedOn = window.location.pathname;
    const panel = ref.current;
    if (panel && !panel.contains(document.activeElement)) {
      const first = initialFocus === "first" ? focusableIn(panel)[0] : undefined;
      if (first) first.focus({ preventScroll: true });
      else focusReadingPosition(panel);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const root = ref.current;
      if (!root || open[open.length - 1] !== token) return;
      if (e.key === "Escape" && onEscape.current) {
        // Escape inside a popover or menu opened over this window is that layer's to close.
        const owner = document.activeElement?.closest(`[role="dialog"], [role="alertdialog"], ${OPEN_LAYERS}`);
        if (e.defaultPrevented || (owner && owner !== root && root.contains(owner) === false)) return;
        e.preventDefault();
        onEscape.current();
        return;
      }
      containTab(e, root);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      open.splice(open.indexOf(token), 1);
      returnFocus(previous, openedOn);
    };
    // Once per opening: the window mounts when it opens and unmounts when it closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Keyboard parity for a clickable row or card that holds other controls and so
 * cannot itself be a <button> (Issue #1596): Enter or Space on the focused
 * row does what a click on it does. Keys pressed on a control inside the row
 * are that control's.
 */
export function activateOnKey(activate: () => void): (e: ReactKeyboardEvent<HTMLElement>) => void {
  return (e) => {
    if (e.target !== e.currentTarget) return;
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    activate();
  };
}

/**
 * Keeps focus when a form is replaced by what it produced (Issue #1596, increment 2): a sent
 * message, a report's reference, the next step. The control that had focus is gone, so focus fell
 * to the page body; this puts it on the element `ref` names, as a reading position, so Tab
 * continues from the result. It acts each time `shown` turns truthy. Focus somewhere else is left
 * alone. A control that is disabled rather than removed is lib/focusKeeper.ts's.
 */
export function useFocusWhenLost(ref: RefObject<HTMLElement | null>, shown: unknown): void {
  useEffect(() => {
    const el = ref.current;
    const active = document.activeElement;
    if (shown && el && (!active || active === document.body)) focusReadingPosition(el);
  }, [ref, shown]);
}

/**
 * Keeps focus with an inline reveal (Issue #1618, increment 2b): a button that, pressed, is
 * replaced by the confirmation or form it opens, and comes back when that closes (Cancel, or the
 * action done). Both swaps remove the control that has focus, so the browser drops it to the page
 * body. Opening puts focus on the revealed part's first control; closing puts it back on the
 * opener. Focus the reader or the page has put somewhere else is left alone; a reveal whose whole
 * card is gone after the action is its list's to catch (`useFocusWhenLost`).
 *
 * Give `panel` to the revealed part and `opener` to the button that opens it.
 */
export function useRevealFocus<P extends HTMLElement = HTMLElement, O extends HTMLElement = HTMLButtonElement>(open: boolean): {
  panel: RefObject<P | null>;
  opener: RefObject<O | null>;
} {
  const panel = useRef<P | null>(null);
  const opener = useRef<O | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const target = open ? (panel.current ? focusableIn(panel.current)[0] : undefined) : opener.current;
    if (!target) return;
    // Lost: on the page body, or on a reading position around the reveal, where the focus keeper
    // put it while the busy button was disabled (lib/focusKeeper.ts).
    const active = document.activeElement;
    const lost = !active || active === document.body || (active.hasAttribute("data-focus-target") && active.contains(target));
    if (lost) target.focus({ preventScroll: true });
  }, [open]);
  return { panel, opener };
}
