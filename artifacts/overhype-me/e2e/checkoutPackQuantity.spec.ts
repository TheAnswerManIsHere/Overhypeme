/**
 * Phase 17, Plan 2, B6 — several Hypium packs in one checkout, on our own
 * checkout page.
 *
 * At phone and desktop width, a signed-in buyer on a pack's checkout sees the
 * quantity control on the first screen beside the order summary, presses +
 * twice by pointer and once by keyboard, and the line, its Hy and the total
 * are what the stand-in Stripe.js reports back; − is off at one pack. Pay then
 * confirms the one session. Stripe's form is the stand-in
 * (`helpers/checkoutStubs.ts`); the server's range and grant are proven on the
 * fake Stripe account (`api-server/src/__tests__/checkoutPage.attempts.test.ts`).
 */
import { expect, test } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { expectInViewUncovered } from "./helpers/viewport";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { stubCheckoutPurchase, stubStripeJs } from "./helpers/checkoutStubs";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
];

test.describe("Several packs in one checkout (Phase 17, Plan 2, B6)", () => {
  for (const vp of VIEWPORTS) {
    test(`${vp.name}: the quantity control changes the order through Stripe, and Pay confirms one session`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedIdentity(page);
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await page.addInitScript(() => { (window as unknown as { __checkoutStubUnitCents: number }).__checkoutStubUnitCents = 299; });
      await stubStripeJs(page);
      const sent = await stubCheckoutPurchase(page, { kind: "pack" });
      await page.goto("/checkout?price=price_pack&attempt=11111111-2222-4333-8444-555555555555");
      await expect(page.getByTestId("stripe-stub-form")).toBeVisible();

      const value = page.getByTestId("checkout-quantity-value");
      await expect(value).toHaveText("1");
      await expect(page.getByTestId("checkout-quantity-less")).toBeDisabled();
      await expectInViewUncovered(page, page.getByTestId("checkout-quantity"), "the quantity control");

      await page.getByTestId("checkout-quantity-more").click();
      await expect(value).toHaveText("2");
      await page.getByTestId("checkout-quantity-more").focus();
      await page.keyboard.press("Enter");
      await expect(value).toHaveText("3");
      await expect(page.getByTestId("checkout-quantity-total")).toHaveText("30 Hy (3 packs of 10). Up to 99 packs in one payment.");
      await expect(page.getByTestId("checkout-summary-amount")).toHaveText("$8.97");

      await page.getByTestId("stripe-stub-pay").click();
      await page.waitForURL(/\/pricing/);
      expect(sent.starts).toHaveLength(1);
      expect(sent.confirms.length).toBeGreaterThanOrEqual(1);
    });
  }
});
