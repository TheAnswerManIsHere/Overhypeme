/**
 * @purpose E2E helper for the photo confirmation (launch Phase 14, increment 5): confirms the dialog every photo upload, and a stored photo's first new use, now opens before anything is sent; and the header a page-level upload carries instead.
 * @subsystem tooling
 */
import { expect, type Page } from "@playwright/test";

/** The header an upload carries the confirmed wording version in. */
export const PHOTO_CONFIRMATION_HEADER = "X-Photo-Confirmation";

/** Waits for the photo confirmation and presses Confirm, as the member does. */
export async function confirmPhoto(page: Page): Promise<void> {
  const dialog = page.getByTestId("photo-confirmation");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("photo-confirmation-text")).toBeVisible();
  await page.getByTestId("photo-confirmation-confirm").click();
  await expect(dialog).toHaveCount(0);
}

/** The current wording version, for an upload a spec sends from the page itself (it carries the header, so no dialog opens). */
export async function photoConfirmationVersion(page: Page): Promise<string> {
  const res = await page.request.get("/api/photo-confirmation");
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { version: string }).version;
}
