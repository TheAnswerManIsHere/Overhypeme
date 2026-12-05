/**
 * @purpose Steps for keyboard journeys (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 2): reach a control with Tab or Shift+Tab alone, failing if focus falls to the page body or leaves the page on the way, and the checks a journey makes after each step — focus kept on something on screen, and windows holding and returning focus. A journey never clicks: a control it cannot reach this way is a pointer-only control, which fails it.
 */
import { expect, type Locator, type Page } from "@playwright/test";

/** What has focus, for messages: the element's tag, test id or text. Looks inside shadow roots. */
export async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    let el = document.activeElement as HTMLElement | null;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
    if (!el || el === document.body) return "body";
    const id = el.getAttribute("data-testid");
    return `${el.tagName.toLowerCase()}${id ? `[data-testid="${id}"]` : ""} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  });
}

/** Puts the keyboard at the page's start, as a visitor arriving by keyboard: nothing focused. */
export async function startOfPage(page: Page): Promise<void> {
  // Blurring alone leaves the browser's Tab starting point where focus was; a marker at the
  // top of the page, focused from script, moves it there. It is no Tab stop itself.
  await page.evaluate(() => {
    let mark = document.getElementById("keyboard-journey-start");
    if (!mark) {
      mark = document.createElement("span");
      mark.id = "keyboard-journey-start";
      mark.tabIndex = -1;
      document.body.prepend(mark);
    }
    mark.focus({ preventScroll: true });
    mark.blur();
    window.scrollTo(0, 0);
  });
}

/**
 * Presses Tab (or Shift+Tab) until `target` has focus. Fails if focus is lost
 * to the page body on the way, or after `max` presses.
 */
export async function tabTo(page: Page, target: Locator, opts: { back?: boolean; max?: number } = {}): Promise<void> {
  const key = opts.back ? "Shift+Tab" : "Tab";
  const max = opts.max ?? 80;
  const passed: string[] = [];
  await expect(target, "the control the journey is heading for").toBeAttached({ timeout: 10_000 });
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false)) return;
    await page.keyboard.press(key);
    const now = await focusedName(page);
    if (now === "body" && passed.length > 0) {
      throw new Error(`${key} left the page before reaching the control; stops passed: ${passed.join(" → ")}`);
    }
    passed.push(now);
  }
  throw new Error(`${key} did not reach the control in ${max} presses; stops passed: ${passed.slice(-12).join(" → ")}`);
}

/** Asserts focus is on an element on screen, never the page body: after a submit, a step or a window closing. */
export async function expectFocusKept(page: Page, where: string): Promise<void> {
  await expect.poll(() => focusedName(page), { message: `focus after ${where}`, timeout: 5_000 }).not.toBe("body");
  const onScreen = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  });
  expect(onScreen, `focus after ${where} is on screen`).toBe(true);
}

/** Asserts focus is inside `container`. */
export async function expectFocusIn(container: Locator, where: string): Promise<void> {
  await expect.poll(() => container.evaluate((el) => el.contains(document.activeElement)), { message: `focus inside after ${where}`, timeout: 5_000 }).toBe(true);
}

/** Replaces Turnstile with one that verifies at once, so a journey completes without the vendor's network (its own step is checked separately). */
export async function passingTurnstile(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as unknown as { turnstile: unknown }).turnstile = {
      render: (_el: HTMLElement, opts: { callback: (t: string) => void }) => { setTimeout(() => opts.callback("e2e-token"), 0); return "e2e-widget"; },
      reset: () => {},
      remove: () => {},
    };
  });
}
