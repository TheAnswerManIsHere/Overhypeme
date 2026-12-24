/**
 * The purchase suites' own helper that closes a celebration in the way of a test's next step (`closeCelebrations`, Issue #2259),
 * on the product's own celebration. A working Close must be given as long as any other press, and one that does not work must
 * never pass because the celebration ended by itself: either mistake shows in the suites only as a red run that means nothing,
 * or a green one that hides a broken Close.
 */
import { expect, test, type Page } from "@playwright/test";
import { celebration, closeCelebrations } from "./acceptance/purchaseKit";

/** frame: how long each frame takes to draw; broken: Close is there and does nothing; next: another follows the one that is closed, its Close broken; kit: the page carries the celebration tests' own kit; taken: the page ends it this long after, as when it has a question for the buyer. */
interface Shown { frame?: number; broken?: boolean; next?: boolean; kit?: boolean; taken?: number }

/** The product's celebration of a pack, over a page with something typed in it. */
async function celebrate(page: Page, o: Shown = {}): Promise<void> {
  await closeCelebrations(page);
  await page.route("**/under-a-celebration", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Beneath</title><textarea>typed</textarea>" }));
  await page.goto("/under-a-celebration");
  await page.evaluate(async ({ frame, broken, next, kit, taken }) => {
    if (kit) Object.assign(window, { __celebrationKit: {} });
    const from = "/src/components/checkout/celebration/stage.ts";
    const { celebrate } = (await import(/* @vite-ignore */ from)) as typeof import("../src/components/checkout/celebration/stage");
    const show = (dead: boolean, then?: () => void) => {
      const end = celebrate({ direction: "forge", purchase: { legendary: false, hy: 10, period: null, words: "10 Hypium added." }, name: "Casey Tester", turn: 0, device: "full", onClosed: () => then?.() });
      const close = [...document.querySelectorAll("[data-celebration] button")].find((b) => b.textContent === "Close")!;
      // A copy has none of its listeners.
      if (dead) close.replaceWith(close.cloneNode(true));
      if (taken) { (close as HTMLButtonElement).disabled = true; setTimeout(end, taken); }
    };
    if (frame) {
      const draw = () => { const until = performance.now() + frame; while (performance.now() < until) { /* a slow machine */ } requestAnimationFrame(draw); };
      requestAnimationFrame(draw);
    }
    show(!!broken, next ? () => show(true) : undefined);
  }, o);
}
/** The next thing a test asks of the page, which the celebration is in the way of. It reads true with the celebration still up, so only the helper can fail it. */
const carryOn = (page: Page) => expect(page.locator("textarea")).toHaveValue("typed", { timeout: 12_000 });

test("a working Close on a machine that draws two frames a second is pressed", async ({ page }) => {
  await celebrate(page, { frame: 450 });
  await expect(page.locator("textarea")).toHaveValue("typed", { timeout: 30_000 });
  await expect(page.locator("[data-celebration]")).toHaveCount(0);
});

test("a Close that does nothing fails the test it is in the way of, though a pack's celebration would have ended by itself", async ({ page }) => {
  await celebrate(page, { broken: true });
  await expect(carryOn(page)).rejects.toThrow();
  expect(await page.evaluate(() => document.querySelectorAll("[data-celebration]").length), "still up").toBe(1);
});

test("a second celebration whose Close does nothing, in the place of the one that was closed, fails it too", async ({ page }) => {
  await celebrate(page, { next: true });
  await expect(carryOn(page)).rejects.toThrow();
});

test("one the page itself takes away as Close is reached for is let go, as nothing is in the way any more", async ({ page }) => {
  await celebrate(page, { taken: 1_500 });
  await carryOn(page);
});

test("the celebration tests' own pages are left as a buyer has them: it ends by itself", async ({ page }) => {
  await celebrate(page, { kit: true });
  await page.removeLocatorHandler(celebration(page));
  await expect(page.locator("[data-celebration]")).toHaveCount(1);
  await expect(page.locator("[data-celebration]")).toHaveCount(0, { timeout: 15_000 });
});
