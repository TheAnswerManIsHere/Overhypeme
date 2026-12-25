/**
 * @purpose The one browser check both item pages' pictures are held to (plan docs/plans/PLAN_ITEM_PAGES.md, C1).
 * @subsystem public-site
 */
import { expect, type Page } from "@playwright/test";

/**
 * The item pages' picture (plan PLAN_ITEM_PAGES.md, C1): whole, at its own
 * proportions, and reaching either its column's width or the window's height
 * less the page's chrome — whichever limits it — without passing either.
 */
export async function expectPictureFillsItsSpace(page: Page, prefix: string, shape: { w: number; h: number }, where: string): Promise<void> {
  const m = await page.getByTestId(`${prefix}-image`).evaluate((img: HTMLImageElement) => {
    const frame = img.closest<HTMLElement>("[data-testid$='-page']")!;
    const column = img.parentElement!.parentElement!;
    const style = getComputedStyle(column);
    const columnWidth = column.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    // Resolved by the browser: on a phone it adds the pinned buttons' and the tab bar's measured heights.
    const probe = frame.appendChild(document.createElement("div"));
    probe.style.cssText = "position: absolute; height: var(--item-chrome)";
    const chrome = probe.offsetHeight;
    probe.remove();
    const box = img.getBoundingClientRect();
    const parent = img.parentElement!.getBoundingClientRect();
    return { w: box.width, h: box.height, columnWidth, available: window.innerHeight - chrome, clipped: parent.height < box.height - 0.5 || parent.width < box.width - 0.5 };
  });
  expect(Math.abs(m.h / m.w - shape.h / shape.w), `the picture keeps its shape, ${where}`).toBeLessThan(0.01);
  expect(m.clipped, `nothing of the picture is cut off, ${where}`).toBe(false);
  expect(m.w, `within its column, ${where}`).toBeLessThanOrEqual(m.columnWidth + 1);
  expect(m.h, `within the window, ${where}`).toBeLessThanOrEqual(m.available + 1);
  expect(m.w >= m.columnWidth - 1 || m.h >= m.available - 1, `as large as the space allows (${Math.round(m.w)}×${Math.round(m.h)} in ${Math.round(m.columnWidth)} wide, ${Math.round(m.available)} tall), ${where}`).toBe(true);
}
