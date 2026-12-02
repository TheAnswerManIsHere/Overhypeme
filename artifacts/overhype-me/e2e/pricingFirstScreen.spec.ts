/**
 * Issue #1447 — the pricing page's first screen.
 *
 * On a phone, an iPad in portrait and a desktop, everything the plan puts on
 * the first screen is inside the viewport and uncovered by the site header or
 * the bottom navigation, without scrolling: the headline, the free-Overhype
 * line, the three offers with their prices and buttons, the Monthly/Annual
 * switch, the credits note and, signed in, the account strip. It is checked
 * signed out and with the longest signed-in strip (Legendary, Annual). The
 * catalogue and the account reads are typed stubs; the session is real.
 * Whether the page reads clearly is David's UAT.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "iPad portrait", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
];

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
    {
      id: "prod_pack", name: "Credit pack", description: null,
      metadata: { overhype_credit_pack: "true", overhype_credits: "30" },
      prices: [{ id: "price_pack", unit_amount: 499, currency: "usd", recurring: null }],
    },
  ],
};

async function stubPricingReads(page: Page): Promise<void> {
  await page.route("**/api/stripe/plans", (r) => r.fulfill({ json: CATALOGUE }));
  await page.route("**/api/member-pictures", (r) => r.fulfill({ json: { pictures: [], credits: 400 } }));
  await page.route("**/api/stripe/subscription", (r) => r.fulfill({
    json: { subscription: null, appSubscription: { plan: "annual", cancelAtPeriodEnd: false }, membershipTier: "legendary", isLifetime: false },
  }));
}

/** Inside the viewport, and the topmost element at its centre is itself or inside it. */
async function expectOnFirstScreen(page: Page, locator: Locator, what: string): Promise<void> {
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

async function checkFirstScreen(page: Page, signedIn: boolean): Promise<void> {
  await page.goto("/pricing");
  await expect(page.getByTestId("pricing-offer-pack-price")).toHaveText("$4.99");
  if (signedIn) await expect(page.getByTestId("pricing-account-membership")).toHaveText("Membership: Legendary · Annual");
  // Scrolling is never the way to reach these.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await expectOnFirstScreen(page, page.getByRole("heading", { level: 1, name: "Overhype your friends." }), "the headline");
  await expectOnFirstScreen(page, page.getByTestId("pricing-free-line"), "the free-Overhype line");
  for (const offer of ["free", "pack", "legendary"]) {
    await expectOnFirstScreen(page, page.getByTestId(`pricing-offer-${offer}-price`), `the ${offer} price`);
  }
  await expectOnFirstScreen(page, page.getByTestId("pricing-offer-pack-per"), "the pack's cost per Overhype");
  await expectOnFirstScreen(page, page.getByTestId("pricing-offer-legendary-per"), "Legendary's cost per Overhype");
  await expectOnFirstScreen(page, page.getByRole("radiogroup", { name: "Billing" }), "the Monthly/Annual switch");
  await expectOnFirstScreen(page, page.getByTestId("credit-pack-buy"), "the pack's Buy button");
  await expectOnFirstScreen(page, page.getByTestId("membership-credits-note"), "the credits note");
  if (signedIn) {
    await expectOnFirstScreen(page, page.getByTestId("pricing-account"), "the account strip");
    await expectOnFirstScreen(page, page.getByTestId("pricing-manage-membership"), "Manage membership");
  } else {
    await expectOnFirstScreen(page, page.getByTestId("pricing-free-signup"), "Sign up");
    await expectOnFirstScreen(page, page.getByTestId("pricing-join"), "Join");
  }
}

test.describe("Pricing page first screen (Issue #1447)", () => {
  for (const vp of VIEWPORTS) {
    test(`${vp.name} (${vp.width}x${vp.height}), signed out: everything on the first screen`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedIdentity(page);
      await stubPricingReads(page);
      await checkFirstScreen(page, false);
    });

    test(`${vp.name} (${vp.width}x${vp.height}), signed in as Legendary Annual: everything on the first screen`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await stubPricingReads(page);
      await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await checkFirstScreen(page, true);
    });
  }
});
