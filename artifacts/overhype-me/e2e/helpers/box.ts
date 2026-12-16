/**
 * @purpose E2E helper: an element's box, measured once the page has laid it out. `boundingBox()` answers null for an element that is not rendered yet, and a test that reads it straight after the page loads crashes on `null.y` when the element arrives late (Issue #1862). This waits until Playwright can measure the element, and fails with the element named if it never can. (Not until it is visible: an element hidden with `visibility: hidden` has a box and is measured as it stands.)
 * @subsystem public-site
 */
import { expect, type Locator } from "@playwright/test";

export type Box = { x: number; y: number; width: number; height: number };

/** The element's box, once it is laid out. Every box read in the browser tests goes through here (scripts/__tests__/e2e-boxes.test.mjs). */
export async function boxOf(locator: Locator, what = String(locator)): Promise<Box> {
  let box: Box | null = null;
  await expect.poll(async () => (box = await locator.boundingBox()), { message: `${what} is laid out` }).not.toBeNull();
  return box!;
}
