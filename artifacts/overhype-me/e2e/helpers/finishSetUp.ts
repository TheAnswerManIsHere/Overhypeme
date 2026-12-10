/**
 * @purpose Clicks onboarding's Finish set-up so the click reaches the button, and fails at once, saying so, when the set-up was not sent (Issue #1721): the button sits below Cloudflare's Turnstile widget, a cross-origin frame, and a click sent before the page has painted the scroll that brought the button into view is routed by the browser to the frame painted at that point before the scroll — the widget — so the set-up is never submitted and the next screen never comes.
 */
import { expect, type Page } from "@playwright/test";

/** Resolves once the browser has painted a frame after this call (two animation frames). */
async function nextPaint(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

/**
 * Brings Finish set-up into view and lets the browser paint it there before
 * anything waits on it, then clicks it and requires the set-up request it
 * sends. Call it with the form filled; it waits for the button to be enabled.
 */
export async function clickFinishSetUp(page: Page): Promise<void> {
  const finish = page.getByRole("button", { name: "Finish set-up" });
  // Scrolled and painted first, so the click below needs no scroll of its own:
  // the browser's record of which frame sits under the button is then current.
  await finish.scrollIntoViewIfNeeded();
  await nextPaint(page);
  await expect(finish).toBeEnabled({ timeout: 30_000 });
  await nextPaint(page);
  const sent = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/users/me/onboarding" && r.request().method() === "POST",
    { timeout: 30_000 },
  ).catch(() => null);
  await finish.click();
  const response = await sent;
  expect(response, "clicking Finish set-up sent the set-up (a lost click sends nothing)").not.toBeNull();
  expect(response!.ok(), `the set-up was accepted (${response!.status()})`).toBe(true);
}
