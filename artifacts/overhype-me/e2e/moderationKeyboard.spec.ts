/**
 * The review window's header on a phone: which fact is open, the way to the
 * next and previous one, and Close all fit beside the decision, which is on a
 * bar that never scrolls. The keys are named where there is a keyboard, in
 * lowercase (the button style capitalises). Everything else about reviewing by key or button
 * is src/pages/admin/moderation.test.tsx, which cannot see layout.
 */
import { expect, test } from "@playwright/test";
import { THREE, stubQueue } from "./helpers/moderationStubs";

test("on a phone, a review's header keeps its number, both step buttons and Close in view", async ({ context, page }) => {
  const login = await context.request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await stubQueue(page, THREE);
  await page.goto("/admin/moderation");
  await page.getByText(`"${THREE[0]!.text}"`, { exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: `Review #${THREE[0]!.id}` });
  // The window opens scrolled to its top; the header must stay when its body is scrolled down.
  await dialog.getByText("Submitted Fact").hover();
  await page.mouse.wheel(0, 2_000);
  await expect(dialog.getByRole("button", { name: /Provisional Approve/ })).toBeInViewport();
  for (const el of [dialog.getByRole("heading", { name: `Review #${THREE[0]!.id}` }), dialog.getByTestId("review-previous"), dialog.getByTestId("review-next"), dialog.getByRole("button", { name: "Close" })]) {
    await expect(el).toBeInViewport({ ratio: 1 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "no sideways scroll").toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  const words = async (id: string) => (await dialog.getByTestId(id).innerText()).replace(/\s+/g, " ");
  expect(await words("review-previous")).toBe("← Previous (j)");
  expect(await words("review-next")).toBe("Next → (k)");
});
