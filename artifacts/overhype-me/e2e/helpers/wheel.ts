import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Turns the wheel down, where the mouse is, until `target` shows in full (or, given a smaller `ratio`, that much of it).
 * A turn at a time, as a hand would: one long turn stops at the end there is at that moment, and a font that arrives
 * just after it can wrap a row onto two and leave the target below the edge again.
 */
export async function wheelDownTo(page: Page, target: Locator, ratio = 1): Promise<void> {
  await expect(async () => {
    await page.mouse.wheel(0, 3_000);
    await expect(target).toBeInViewport({ ratio, timeout: 500 });
  }).toPass({ timeout: 15_000 });
}
