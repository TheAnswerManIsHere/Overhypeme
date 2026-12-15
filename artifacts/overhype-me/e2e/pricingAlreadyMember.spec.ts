/**
 * @purpose The second-checkout redirect (launch Phase 10, section D; Testing Plan, "Browser"), in a browser: a signed-in buyer whose subscription can still bill presses Join Legendary, lands on the checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2), the membership checkout refuses, the page says "You already have a membership." with Manage billing, which goes to the Stripe billing portal in the same tab; at phone and desktop width.
 * @subsystem membership
 *
 * The session is real; the catalogue, the refusal and the portal answer are
 * stubbed, since the refusal itself is proven on the server through the real
 * route on the fake Stripe account (`api-server/src/__tests__/phase10.checkoutRefusal.test.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const CATALOGUE = {
  plans: [
    {
      id: "prod_legendary", name: "Legendary", description: null,
      metadata: { overhype_membership: "true", overhype_credits_monthly: "40", overhype_credits_annual: "400" },
      prices: [
        { id: "price_m", unit_amount: 399, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
        { id: "price_y", unit_amount: 2499, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
      ],
    },
  ],
};
const PORTAL = "https://billing.stripe.test/p/session_e2e";

async function stubReads(page: Page): Promise<string[]> {
  const checkouts: string[] = [];
  await page.route("**/api/stripe/plans", (r) => r.fulfill({ json: CATALOGUE }));
  await page.route("**/api/member-pictures", (r) => r.fulfill({ json: { pictures: [], credits: 0 } }));
  await page.route("**/api/me/credits*", (r) => r.fulfill({ json: { balance: 0, lines: [], hasOlder: false } }));
  // The attempt is new; then the account's own rows say nothing yet (the purchase is minutes old) and Stripe, asked by the server, refuses.
  await page.route("**/api/stripe/checkout/attempt*", (r) => r.fulfill({ json: { state: "none", kind: "membership" } }));
  await page.route("**/api/stripe/checkout", (r) => {
    checkouts.push(r.request().postData() ?? "");
    return r.fulfill({ status: 409, json: { error: "You already have a membership.", code: "membership_already_active" } });
  });
  await page.route("**/api/stripe/portal", (r) => r.fulfill({ json: { url: PORTAL } }));
  await page.route(`${PORTAL}*`, (r) => r.fulfill({ contentType: "text/html", body: "<title>Stripe billing portal (stub)</title><p>portal</p>" }));
  return checkouts;
}

for (const viewport of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1440, height: 900 }]) {
  test(`${viewport.name}: a second membership checkout says "You already have a membership." and Manage billing opens the portal in this tab`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const checkouts = await stubReads(page);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/pricing");
    await page.getByTestId("pricing-join").click();
    await page.waitForURL(/\/checkout\?price=price_y&attempt=/);

    const notice = page.getByTestId("pricing-already-member");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("You already have a membership.");
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(checkouts).toHaveLength(1);

    const manage = page.getByTestId("pricing-already-member-manage");
    await expect(manage).toBeInViewport();
    await manage.click();
    await expect(page).toHaveURL(PORTAL);
  });
}
