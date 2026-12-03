/**
 * @purpose E2E helper: a locator is inside the viewport and is the topmost element at its top and bottom edge, so nothing (the sticky header, the phone tab bar) covers it. Shared by the pricing first-screen and pricing entry-point specs.
 * @subsystem public-site
 */
import { expect, type Locator, type Page } from "@playwright/test";

export async function expectInViewUncovered(page: Page, locator: Locator, what: string): Promise<void> {
  await expect(locator, what).toBeVisible();
  const box = await locator.boundingBox();
  const vp = page.viewportSize()!;
  expect(box, `${what} is laid out`).not.toBeNull();
  expect(box!.y, `${what} starts on screen`).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height, `${what} ends above the fold (${vp.height}px)`).toBeLessThanOrEqual(vp.height);
  const uncovered = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const points: Array<[number, number]> = [[r.left + r.width / 2, r.top + 2], [r.left + r.width / 2, r.bottom - 2]];
    return points.every(([x, y]) => {
      const top = document.elementFromPoint(x, y);
      return !!top && (el === top || el.contains(top));
    });
  });
  expect(uncovered, `${what} is not covered by the header or the navigation`).toBe(true);
}
