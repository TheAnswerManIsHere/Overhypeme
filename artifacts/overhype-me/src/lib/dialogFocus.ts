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
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((el) => el.getAttribute("tabindex") !== "-1" && isVisible(el));
}

/** Moves focus to `el` as a reading position: focusable from script only, no ring, no scroll. */
export function focusReadingPosition(el: HTMLElement): void {
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.setAttribute("data-focus-target", "");
  el.focus({ preventScroll: true });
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
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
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
