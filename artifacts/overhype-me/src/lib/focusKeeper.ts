/**
 * @purpose Focus is never lost to the page body when the control that has it is disabled (Issue #1596, launch accessibility pass, increment 2): a Send or Save button that disables itself while busy, or once nothing is left to save. The browser drops focus to the body then, and the next Tab starts from the top of the page. Installed once for the app: focus moves to the control's form or section as a reading position, and back to the control when it is enabled again, unless the reader or the page has put focus elsewhere meanwhile. A control removed from the page is not this module's: a result that replaces a form takes focus itself (`useFocusWhenLost`), and a route change moves it to the new heading (`routeFocus`).
 * @subsystem frontend-shell
 */
import { focusReadingPosition } from "@/lib/dialogFocus";

const HOLDER = "form, section, [role='region'], [role='dialog'], main";

type Disableable = HTMLElement & { disabled?: boolean };

/** Starts keeping focus in `doc`; returns the function that stops it. */
export function installFocusKeeper(doc: Document = document): () => void {
  let watch: { control: Disableable; holder: HTMLElement | null; observer: MutationObserver } | null = null;
  const stop = () => { watch?.observer.disconnect(); watch = null; };

  const onFocusOut = (e: FocusEvent) => {
    if (e.relatedTarget) return;
    const control = e.target as Disableable;
    if (!(control instanceof HTMLElement)) return;
    // After the browser has finished moving focus: act only if it fell to the body because the control is disabled.
    setTimeout(() => {
      const active = doc.activeElement;
      if (active && active !== doc.body) return;
      if (!control.isConnected || !control.disabled) return;
      stop();
      const holder = control.parentElement?.closest<HTMLElement>(HOLDER) ?? null;
      if (holder) focusReadingPosition(holder);
      const observer = new MutationObserver(() => {
        if (!control.isConnected) { stop(); return; }
        if (control.disabled) return;
        const now = doc.activeElement;
        if (!now || now === doc.body || now === holder) control.focus({ preventScroll: true });
        stop();
      });
      observer.observe(control, { attributes: true, attributeFilter: ["disabled"] });
      watch = { control, holder, observer };
    }, 0);
  };
  // Focus put anywhere but the holder ends the watch: the reader has moved on.
  const onFocusIn = (e: FocusEvent) => { if (watch && e.target !== watch.holder) stop(); };

  doc.addEventListener("focusout", onFocusOut, true);
  doc.addEventListener("focusin", onFocusIn, true);
  return () => {
    stop();
    doc.removeEventListener("focusout", onFocusOut, true);
    doc.removeEventListener("focusin", onFocusIn, true);
  };
}
