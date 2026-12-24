/**
 * Three helpers of the acceptance suites, on a page as slow as CI's runners can be. Each of them once turned a required check red on
 * pull requests that had broken nothing: it pressed a control something else was still lying over (Issue #2272), went on before a
 * setting was saved (Issue #2273), and timed a sound on a machine too slow for the celebration that makes it (Issue #2267).
 */
import { expect, test, type Page } from "@playwright/test";
import { setReadOnlySwitch } from "./acceptance/aiSpendKit";
import { heardAfter, onPhone } from "./acceptance/purchaseCelebrationKit";
import { pressLocked, type Person } from "./acceptance/purchaseKit";

async function standIn(page: Page, at: string, body: string): Promise<void> {
  await page.route(`**${at}`, (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><title>Stand-in</title>${body}` }));
  await page.goto(at);
}

test("a locked control is pressed once the page has settled, not whatever lies over it before", async ({ page }) => {
  await standIn(page, "/settling", `
    <button aria-disabled="true" style="position: absolute; top: 40px; left: 40px; width: 120px; height: 40px" onclick="document.title = 'Offer'">Private</button>
    <a href="#elsewhere" style="position: absolute; top: 40px; left: 40px; width: 120px; height: 40px; background: white">Make a meme</a>
    <script>setTimeout(() => { document.querySelector("a").style.top = "200px"; }, 1500);</script>`);
  await pressLocked(page.getByRole("button", { name: "Private" }));
  await expect(page).toHaveTitle("Offer");
  expect(new URL(page.url()).hash).toBe("");
});

test("the read-only switch is saved by the time its helper is done", async ({ page }) => {
  await standIn(page, "/admin/operations", `
    <p data-testid="read-only-state">On: the site is read-only</p>
    <button data-testid="read-only-toggle" onclick="setTimeout(() => { document.querySelector('p').textContent = 'Off: the site is open'; }, 1500)">Switch</button>`);
  await setReadOnlySwitch(page, false);
  expect(await page.getByTestId("read-only-state").textContent()).toMatch(/^Off/);
});

test("a celebration's first sound is timed by its own clock, on a machine that starts by drawing two frames a second", async ({ page }) => {
  await standIn(page, "/heard", "<button>Buy</button>");
  await onPhone({} as Person, page, { steady: true });
  await page.getByRole("button", { name: "Buy" }).click();
  await page.evaluate(async () => {
    const from = "/src/components/checkout/celebration/stage.ts";
    const { celebrate } = (await import(/* @vite-ignore */ from)) as typeof import("../src/components/checkout/celebration/stage");
    const began = performance.now();
    const draw = () => { const until = performance.now() + (performance.now() - began < 2_000 ? 600 : 50); while (performance.now() < until) { /* a slow machine */ } setTimeout(draw); };
    draw();
    // The Sky is the last of the five to be heard, at 3.1 seconds. Its still is first heard at 8.
    celebrate({ direction: "sky", purchase: { legendary: true, hy: 20, period: "month", words: "You're Legendary." }, name: "Casey Tester", turn: 0, device: "full", onClosed: () => {} });
  });
  expect(await heardAfter(page)).toBeLessThan(3_800);
  await expect(page.locator(".still"), "it is still being drawn").toHaveCount(0);
});
