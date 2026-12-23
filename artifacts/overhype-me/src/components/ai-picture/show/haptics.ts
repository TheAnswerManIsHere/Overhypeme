/**
 * @purpose Vibration for the drawing show (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): navigator.vibrate where there is one; on iPhone, whose only web haptic is the tick of a real finger on a switch or its label, the show's own touch surface is such a label.
 * @subsystem visual-pipeline
 */
export interface Haptics {
  haptic(pattern: number | number[]): void;
  /** On iPhone, what to lay over the show, and the part of it a finger must land on; null elsewhere. */
  surface: { element: HTMLElement; target: HTMLElement } | null;
}

let made = 0;

export function createHaptics(): Haptics {
  const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
  if (typeof nav.vibrate === "function") {
    let last = -Infinity;
    return {
      surface: null,
      haptic(p) {
        const t = performance.now();
        if (t - last < 60) return;
        last = t;
        try { nav.vibrate!(p); } catch { /* blocked before a gesture */ }
      },
    };
  }
  const none: Haptics = { surface: null, haptic() { /* only a finger can tick */ } };
  const input = document.createElement("input");
  if (!("switch" in input)) return none;
  input.type = "checkbox";
  input.id = `drawing-show-tick-${++made}`;
  input.setAttribute("switch", "");
  input.tabIndex = -1;
  input.style.cssText = "position:absolute;left:0;top:0;opacity:0;pointer-events:none";
  const label = document.createElement("label");
  label.htmlFor = input.id;
  label.style.cssText = "position:absolute;inset:0;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none";
  const surface = document.createElement("div");
  surface.setAttribute("aria-hidden", "true");
  surface.append(input, label);
  return { ...none, surface: { element: surface, target: label } };
}
