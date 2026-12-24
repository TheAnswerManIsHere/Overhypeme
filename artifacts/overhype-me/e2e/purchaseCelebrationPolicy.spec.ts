/**
 * The celebration after a purchase as the production build serves it (docs/plans/PLAN_PURCHASE_CELEBRATION.md).
 * Under the site's real security policy its code and lettering load and it draws; the lane then fails on any
 * violation the browser reported (assertNoCspReports.mjs).
 */
import { expect, test } from "@playwright/test";
import { stubCheckoutPurchase, stubStripeJs } from "./helpers/checkoutStubs";
import { seedIdentity } from "./helpers/identity";
import { stubPricingReads } from "./helpers/pricingStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

test("a purchase is celebrated from the production build", async ({ page }) => {
  await seedIdentity(page);
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPricingReads(page, 0);
  await stubStripeJs(page);
  await stubCheckoutPurchase(page);
  await page.goto("/pricing");
  await page.getByTestId("pricing-join").click();
  await page.getByTestId("stripe-stub-pay").click();
  const celebration = page.getByRole("dialog", { name: "Purchase complete" });
  await expect(celebration).toBeVisible();
  await expect(celebration).toContainText("240 Hy for the year");
  await expect(celebration.locator("canvas")).toBeVisible();
  expect(await page.evaluate(() => [...document.fonts].some((f) => /oswald/i.test(f.family) && f.status === "loaded")), "its lettering's font").toBe(true);
  await celebration.getByRole("button", { name: "Close" }).click();
  await expect(celebration).toHaveCount(0);
});
