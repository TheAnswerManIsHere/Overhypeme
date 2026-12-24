/**
 * @purpose The keyboard walk (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 2): Tab through a page or an open window from its start to its end and back with Shift+Tab, and report every way the keyboard is let down — a stop the eye cannot see (no focus indicator, or covered), focus lost to the page body part-way, a Shift+Tab walk that does not retrace the Tab walk, a control the pointer can use and Tab never reaches, a positive tabindex, and CSS that reorders Tab stops away from the order they are read in.
 *
 * Why these checks prove the properties the plan names, from first principles:
 * - Tab order is document order once no element has a positive tabindex (the
 *   HTML focus-navigation algorithm), so "tabindex > 0 is zero" plus "no CSS
 *   reorders a container holding Tab stops" makes Tab order equal reading order
 *   without a fragile geometric comparison.
 * - A control the pointer can reach announces itself with a pointer cursor set
 *   on it (not inherited). One with no Tab stop on it, inside it or around it
 *   is a pointer-only control: the negative case.
 * - A radio group or tab list with more than one Tab stop has no arrow keys:
 *   the Authoring Practices make the group one stop and the arrows move within
 *   it, so a group of separate stops is a custom widget built without them.
 * - Focus "lost to the body" part-way shows up as the Tab walk ending early,
 *   which the reachability check then fails on, since the controls after it
 *   were never reached.
 */
import type { Page } from "@playwright/test";
import { startOfPage } from "./journey";

export interface Stop {
  /** A short, stable description: tag, test id or accessible text. */
  name: string;
  /** Whether the element shows a focus indicator (an outline or a box shadow while :focus-visible). */
  ring: boolean;
  /** Whether some part of the element is on screen and not covered by something else. */
  seen: boolean;
  /** The element's place in the walk that first reached it, so a wrap is told apart from a repeated name. */
  id: number;
}

export interface Walk {
  forward: Stop[];
  backward: Stop[];
  /** How the forward walk ended: back at the first stop, focus left the document, or the step cap was hit. */
  ended: "wrapped" | "left-document" | "cap";
}

export interface Problems {
  noRing: string[];
  hidden: string[];
  unreachable: string[];
  positiveTabIndex: string[];
  reordered: string[];
  /** Radio groups and tab lists that are more than one Tab stop: their arrow keys are missing (WAI-ARIA Authoring Practices). */
  manyStopGroups: string[];
  shiftTabMismatch: string | null;
  cap: boolean;
}

const CAP = 400;

/**
 * Describes and checks whatever has focus now. Runs in the page. `null` when
 * nothing inside `scope` has focus.
 */
function inspect(scopeSelector: string | null): Stop | null {
  const scope = scopeSelector ? document.querySelector(scopeSelector) : document.body;
  const host = document.activeElement as HTMLElement | null;
  if (!host || host === document.body || !scope || !scope.contains(host)) return null;
  // Focus inside a shadow root (a widget such as the bug-report button) is reported on its host; look inside.
  let el = host;
  while (el.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const testId = el.getAttribute("data-testid");
  const text = (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? el.textContent ?? "")
    .replace(/\s+/g, " ").replace(/\d+/g, "#").trim().slice(0, 50);
  const name = testId ? `${tag}[data-testid="${testId}"]` : `${tag}${el.id ? `#${el.id}` : ""} "${text}"`;
  const style = getComputedStyle(el);
  const drawn = (s: CSSStyleDeclaration) => (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== "none";
  // The indicator is on the control, or on a box around it that rings while focus is within (a field with a prefix).
  // A frame, or Turnstile's widget (a closed shadow root around its frame), is another company's step:
  // its indicator is theirs (Q5: 1). Our side is that Tab reaches it and leaves it, which the walk checks.
  const vendor = tag === "iframe" || !!el.closest('[data-testid="turnstile-widget"]');
  let ring = vendor || (el.matches(":focus-visible") && drawn(style));
  for (let up = el.parentElement, i = 0; !ring && up && i < 3; up = up.parentElement, i++) {
    // Only a box that draws its ring because focus is within: a card's resting shadow is not an indicator.
    if (/focus-within:(ring|outline)/.test(String(up.className)) && drawn(getComputedStyle(up))) ring = true;
  }
  // Seen: some sampled point of the element is on screen and the topmost thing there is it, or inside it.
  const r = el.getBoundingClientRect();
  const points: Array<[number, number]> = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  const seen = r.width > 0 && r.height > 0 && points.some(([fx, fy]) => {
    const x = r.left + r.width * fx, y = r.top + r.height * fy;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const top = (el.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y);
    return !!top && (top === el || el.contains(top) || top.contains(el) || (el as HTMLInputElement).labels?.[0]?.contains(top) === true);
  });
  const counter = window as unknown as { __keyboardWalkIds?: number };
  if (!el.dataset.keyboardWalkId) el.dataset.keyboardWalkId = String(counter.__keyboardWalkIds = (counter.__keyboardWalkIds ?? 0) + 1);
  return { name, ring, seen, id: Number(el.dataset.keyboardWalkId) };
}

/** Tab through `scope` (a CSS selector for an open window, or the whole page) and back. */
async function walk(page: Page, scope: string | null = null): Promise<Walk> {
  const forward: Stop[] = [];
  let ended: Walk["ended"] = "cap";
  // Start before the first stop: focus the document itself (or the window), with no stop selected.
  await page.evaluate((sel) => {
    document.querySelectorAll("[data-keyboard-walk-id]").forEach((el) => el.removeAttribute("data-keyboard-walk-id"));
    const root = sel ? document.querySelector<HTMLElement>(sel) : null;
    if (root) { if (!root.hasAttribute("tabindex")) root.setAttribute("tabindex", "-1"); root.focus({ preventScroll: true }); }
  }, scope);
  // The whole page: start at its top. Blurring alone would leave the Tab starting point on
  // whatever the state's setup focused (a Submit button), and the walk would skip what is above it.
  if (!scope) await startOfPage(page);
  for (let i = 0; i < CAP; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(inspect, scope);
    if (!stop) { ended = "left-document"; break; }
    // Tab moving between stops inside a frame (Turnstile) leaves focus on the frame: one stop from the page's side.
    if (forward.length > 0 && forward[forward.length - 1]!.id === stop.id) continue;
    if (forward.some((s) => s.id === stop.id)) { ended = "wrapped"; break; }
    forward.push(stop);
  }
  // Back from the last stop: Shift+Tab should retrace the same stops in reverse.
  const backward: Stop[] = [];
  if (forward.length > 0) {
    await page.keyboard.press("Shift+Tab");
    let current = await page.evaluate(inspect, scope);
    for (let i = 0; i < CAP && current && backward.length < forward.length; i++) {
      if (backward[backward.length - 1]?.id !== current.id) backward.push(current);
      await page.keyboard.press("Shift+Tab");
      current = await page.evaluate(inspect, scope);
    }
  }
  return { forward, backward, ended };
}

/**
 * The page-level checks that do not need a walk. Runs in the page.
 * Returns the pointer-only controls, the positive tabindexes and the reordered containers inside `scope`.
 */
function audit(scopeSelector: string | null): { unreachable: string[]; positiveTabIndex: string[]; reordered: string[]; manyStopGroups: string[] } {
  const scope = (scopeSelector ? document.querySelector(scopeSelector) : document.body) as HTMLElement | null;
  if (!scope) return { unreachable: [], positiveTabIndex: [], reordered: [], manyStopGroups: [] };
  const name = (el: Element) => {
    const testId = el.getAttribute("data-testid");
    if (testId) return `${el.tagName.toLowerCase()}[data-testid="${testId}"]`;
    const text = (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.getAttribute("placeholder") ?? el.getAttribute("name") ?? el.textContent ?? "").replace(/\s+/g, " ").replace(/\d+/g, "#").trim().slice(0, 50);
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} "${text}"`;
  };
  const visible = (el: Element) => {
    if (el.getClientRects().length === 0) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.opacity !== "0" && !el.closest("[inert],[aria-hidden='true']");
  };
  const TABBABLE = "a[href],button,input:not([type=hidden]),select,textarea,iframe,[tabindex],[contenteditable=true],summary";
  const isStop = (el: Element) => el.matches(TABBABLE) && el.getAttribute("tabindex") !== "-1" && !(el as HTMLButtonElement).disabled;
  const all = Array.from(scope.querySelectorAll<HTMLElement>("*"));

  const positiveTabIndex = all.filter((el) => Number(el.getAttribute("tabindex")) > 0).map(name);

  // Pointer-only: a pointer cursor set on the element itself (not inherited), visible, enabled,
  // and no Tab stop on it, inside it, or around it; a label reaches its control.
  const unreachable: string[] = all.filter((el) => {
    if (!visible(el)) return false;
    const s = getComputedStyle(el);
    // Or a click handler of our own with no pointer cursor: React keeps an element's props on the element.
    // Its handlers that only stop a click or close a backdrop have no words of their own to act on.
    const handled = (e: Element) => typeof (e as unknown as Record<string, { onClick?: unknown } | undefined>)[Object.keys(e).find((k) => k.startsWith("__reactProps$")) ?? ""]?.onClick === "function";
    if (s.cursor !== "pointer" && !(!el.matches(TABBABLE) && handled(el) && Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))) return false;
    if (s.cursor === "pointer" && el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer") return false;
    if (el.closest("[aria-disabled='true'],:disabled")) return false;
    if (isStop(el) || Array.from(el.querySelectorAll(TABBABLE)).some(isStop)) return false;
    let up = el.parentElement;
    while (up && up !== document.body) { if (isStop(up)) return false; up = up.parentElement; }
    if (el.tagName === "LABEL") {
      // A label reaches its control; over a disabled one the pointer does nothing either.
      const control = (el as HTMLLabelElement).control;
      if (control && (isStop(control) || (control as HTMLInputElement).disabled)) return false;
    }
    return true;
  }).map(name);

  // A control taken out of the Tab order (tabindex="-1") that the pointer can still use: a
  // pointer-only control whatever its cursor. A roving-focus member is not one: inside a
  // composite widget (tabs, radio group, menu, listbox, toolbar, grid) one member is the Tab
  // stop and the arrow keys reach the rest.
  const COMPOSITE = '[role="tablist"],[role="radiogroup"],[role="menu"],[role="menubar"],[role="listbox"],[role="toolbar"],[role="grid"],[role="tree"]';
  const CONTROL = 'button,a[href],input:not([type=hidden]),select,textarea,[role="button"],[role="link"],[role="checkbox"],[role="switch"]';
  for (const el of all) {
    if (el.getAttribute("tabindex") !== "-1" || !el.matches(CONTROL) || !visible(el)) continue;
    if ((el as HTMLButtonElement).disabled || el.closest("[aria-disabled='true']")) continue;
    const composite = el.closest(COMPOSITE);
    if (composite && Array.from(composite.querySelectorAll(CONTROL)).some(isStop)) continue;
    unreachable.push(name(el));
  }

  // A container that reorders two or more Tab stops away from document order.
  const reordered = all.filter((el) => {
    const s = getComputedStyle(el);
    const flips = /reverse/.test(s.flexDirection) || /reverse/.test(s.flexWrap);
    const kids = Array.from(el.children).filter((c) => isStop(c) || c.querySelector(TABBABLE));
    if (kids.length < 2) return false;
    if (flips && s.display.includes("flex")) return true;
    return (s.display.includes("flex") || s.display.includes("grid")) && kids.some((c) => getComputedStyle(c).order !== "0");
  }).map(name);

  // A radio group or tab list is one Tab stop; the arrow keys move within it.
  const manyStopGroups = Array.from(scope.querySelectorAll('[role="radiogroup"],[role="tablist"]'))
    .filter((g) => visible(g) && Array.from(g.querySelectorAll('[role="radio"],[role="tab"]')).filter(isStop).length > 1)
    .map(name);

  return { unreachable, positiveTabIndex, reordered, manyStopGroups };
}

/** Walks `scope` and runs every check; the result lists only what failed. */
export async function check(page: Page, scope: string | null = null): Promise<{ walk: Walk; problems: Problems }> {
  // Turnstile's widget arrives after the page; walk once it has, so both directions see the same stops.
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[data-testid="turnstile-widget"]')).every((w) => w.childElementCount > 0 || w.shadowRoot), undefined, { timeout: 15_000 })
    .catch(() => { /* a widget that never loads is walked as it stands */ });
  const { unreachable, positiveTabIndex, reordered, manyStopGroups } = await page.evaluate(audit, scope);
  const w = await walk(page, scope);
  const backwardNames = [...w.backward].reverse().map((s) => s.name);
  const forwardNames = w.forward.map((s) => s.name);
  // Shift+Tab from the end retraces the forward walk's tail; the walks agree on every stop both made.
  const tail = forwardNames.slice(forwardNames.length - backwardNames.length);
  let shiftTabMismatch: string | null = null;
  if (backwardNames.length === 0 && forwardNames.length > 0) shiftTabMismatch = "Shift+Tab from the end reached no stop";
  else if (tail.join("\n") !== backwardNames.join("\n")) {
    const at = tail.findIndex((n, i) => n !== backwardNames[i]);
    shiftTabMismatch = `stop ${at + 1} of the tail: Tab gave ${tail[at]}, Shift+Tab gave ${backwardNames[at]}`;
  }
  const uniq = (xs: string[]) => [...new Set(xs)];
  return {
    walk: w,
    problems: {
      noRing: uniq(w.forward.filter((s) => !s.ring).map((s) => s.name)),
      hidden: uniq(w.forward.filter((s) => !s.seen).map((s) => s.name)),
      unreachable: uniq(unreachable),
      positiveTabIndex: uniq(positiveTabIndex),
      reordered: uniq(reordered),
      manyStopGroups: uniq(manyStopGroups),
      shiftTabMismatch,
      cap: w.ended === "cap",
    },
  };
}

/** Problems with nothing in them, for comparing in one assertion. */
export const NONE: Problems = { noRing: [], hidden: [], unreachable: [], positiveTabIndex: [], reordered: [], manyStopGroups: [], shiftTabMismatch: null, cap: false };

/**
 * Marks the topmost open window (a dialog or panel holding the keyboard) so a walk can be
 * scoped to it, and returns the selector for it; `null` when no window is open.
 */
export async function markTopWindow(page: Page): Promise<string | null> {
  const marked = await page.evaluate(() => {
    const open = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[aria-modal="true"]'))
      .filter((d) => d.getClientRects().length > 0);
    const top = open[open.length - 1];
    if (!top) return false;
    top.setAttribute("data-keyboard-walk-scope", "");
    return true;
  });
  return marked ? "[data-keyboard-walk-scope]" : null;
}
