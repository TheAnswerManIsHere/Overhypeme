/**
 * The purchase suites' own helper that closes a celebration in the way of a test's next step (`closeCelebrations`, Issue #2259),
 * on the product's own celebration. A slow machine must not make it give up: that shows in the suites only as a red run that means
 * nothing. Whether Close works is proved by the celebration's own tests (`purchaseCelebration.spec.ts`), not here or by this helper.
 */
import { expect, test, type Page } from "@playwright/test";
import { closeCelebrations } from "./acceptance/purchaseKit";

/** The product's celebration of a pack, over a page with something typed in it. `frame`: how long each frame takes to draw. `stuck`: Close cannot be pressed, so it is there until it ends by itself, at 5.3 seconds. */
async function celebrate(page: Page, o: { frame?: number; stuck?: boolean }): Promise<void> {
  await closeCelebrations(page);
  await page.route("**/under-a-celebration", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>Beneath</title><textarea>typed</textarea>" }));
  await page.goto("/under-a-celebration");
  await page.evaluate(async ({ frame, stuck }) => {
    const from = "/src/components/checkout/celebration/stage.ts";
    const { celebrate } = (await import(/* @vite-ignore */ from)) as typeof import("../src/components/checkout/celebration/stage");
    if (frame) {
      const draw = () => { const until = performance.now() + frame; while (performance.now() < until) { /* a slow machine */ } requestAnimationFrame(draw); };
      requestAnimationFrame(draw);
    }
    celebrate({ direction: "forge", purchase: { legendary: false, hy: 10, period: null, words: "10 Hypium added." }, name: "Casey Tester", turn: 0, device: "full", onClosed: () => {} });
    if (stuck) [...document.querySelectorAll<HTMLButtonElement>("[data-celebration] button")].find((b) => b.textContent === "Close")!.disabled = true;
  }, o);
}

test("a working Close on a machine that draws two frames a second is pressed", async ({ page }) => {
  await celebrate(page, { frame: 450 });
  await expect(page.locator("textarea")).toHaveValue("typed", { timeout: 30_000 });
  await expect(page.locator("[data-celebration]")).toHaveCount(0);
});

test("one that ends by itself as Close is reached for is let go in time for the test's own step", async ({ page }) => {
  await celebrate(page, { stuck: true });
  await expect(page.locator("textarea")).toHaveValue("typed", { timeout: 15_000 });
});
