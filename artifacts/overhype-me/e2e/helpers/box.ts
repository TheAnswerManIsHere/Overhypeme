/**
 * @purpose E2E helper: an element's box, measured once the page has laid it out. `boundingBox()` answers null for an element that is not rendered yet, and a test that reads it straight after the page loads crashes on `null.y` when the element arrives late (Issue #1862). This waits for the element to be visible, which is exactly when Playwright can measure it, and fails with the element named if it never is.
 * @subsystem public-site
 */
import { expect, type Locator } from "@playwright/test";

export type Box = { x: number; y: number; width: number; height: number };

/** The element's box, once it is laid out. Every box read in the browser tests goes through here (scripts/__tests__/e2e-boxes.test.mjs). */
export async function boxOf(locator: Locator, what = String(locator)): Promise<Box> {
  await expect(locator, `${what} is laid out`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${what} is laid out`).not.toBeNull();
  return box!;
}
