/**
 * Issue #1447 — the pricing page's first screen.
 *
 * On a phone, an iPad in portrait and a desktop, everything the plan puts on
 * the first screen is inside the viewport and uncovered by the site header or
 * the bottom navigation, without scrolling: the headline, the free-Overhype
 * line, the three offers with their prices, billing terms and buttons,
 * Monthly's Recommended mark and saving (Phase 17, Plan 2, B7; a Legendary
 * member's card says it is their plan instead, W28), the
 * Monthly/Annual switch, the credits note and, signed in, the account strip. It is checked
 * signed out and with the longest signed-in strip (Legendary, Annual). The
 * catalogue and the account reads are typed stubs; the session is real.
 * Whether the page reads clearly is David's UAT.
 */
import { expect, test, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { expectInViewUncovered } from "./helpers/viewport";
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
      metadata: { overhype_membership: "true", overhype_credits_monthly: "20", overhype_credits_annual: "240" },
      prices: [
        { id: "price_m", unit_amount: 499, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
        { id: "price_y", unit_amount: 3999, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
      ],
    },
    {
      id: "prod_pack", name: "Hypium pack", description: null,
      metadata: { overhype_credit_pack: "true", overhype_credits: "10" },
      prices: [{ id: "price_pack", unit_amount: 299, currency: "usd", recurring: null }],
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


async function checkFirstScreen(page: Page, signedIn: boolean): Promise<void> {
  await expect(page.getByTestId("pricing-offer-pack-price")).toHaveText("$2.99");
  if (signedIn) await expect(page.getByTestId("pricing-account-membership")).toHaveText("Membership: Legendary · Annual");
  // Scrolling is never the way to reach these.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await expectInViewUncovered(page, page.getByRole("heading", { level: 1, name: "Keep Overhyping." }), "the headline");
  await expectInViewUncovered(page, page.getByTestId("pricing-free-line"), "the free-Overhype line");
  for (const offer of ["free", "pack", "legendary"]) {
    await expectInViewUncovered(page, page.getByTestId(`pricing-offer-${offer}-price`), `the ${offer} price`);
  }
  // Phase 17, Plan 2, B7: billing terms in place of a cost per picture, and Legendary's Hy and saving in its card.
  await expectInViewUncovered(page, page.getByTestId("pricing-offer-pack-terms"), "the pack's billing terms");
  await expectInViewUncovered(page, page.getByTestId("pricing-offer-legendary-terms"), "Legendary's billing terms");
  const legendary = page.getByTestId("pricing-offer-legendary");
  if (signedIn) {
    // Already theirs: the card says so and sells nothing (W28, Issue #1566).
    await expectInViewUncovered(page, legendary.getByText("Your current plan"), "the member's own plan mark");
    await expect(legendary).not.toContainText(/Recommended|Save \d+%/);
  } else {
    await expectInViewUncovered(page, legendary.getByText("Recommended"), "Monthly's Recommended mark");
    await expectInViewUncovered(page, legendary.getByText(/Save 17% on included Hy versus packs/), "Monthly's saving");
  }
  await expectInViewUncovered(page, page.getByRole("radiogroup", { name: "Billing" }), "the Monthly/Annual switch");
  await expectInViewUncovered(page, page.getByTestId("credit-pack-buy"), "the pack's Buy button");
  await expectInViewUncovered(page, page.getByTestId("membership-credits-note"), "the credits note");
  if (signedIn) {
    await expectInViewUncovered(page, page.getByTestId("pricing-account"), "the account strip");
    await expectInViewUncovered(page, page.getByTestId("pricing-manage-membership"), "Manage");
  } else {
    await expectInViewUncovered(page, page.getByTestId("pricing-free-signup"), "Sign up");
    await expectInViewUncovered(page, page.getByTestId("pricing-join"), "Join");
  }
}

/** The page is drawn once and read at each size: what is on the first screen depends on the size alone. */
async function checkEverySize(page: Page, signedIn: boolean): Promise<void> {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await test.step(`${vp.name} (${vp.width}x${vp.height})`, () => checkFirstScreen(page, signedIn));
  }
}

test.describe("Pricing page first screen (Issue #1447)", () => {
  test("signed out: everything on the first screen of a phone, an iPad and a desktop", async ({ page }) => {
    await seedIdentity(page);
    await stubPricingReads(page);
    await page.goto("/pricing");
    await checkEverySize(page, false);
  });

  test("signed in as Legendary Annual: everything on the first screen of a phone, an iPad and a desktop, and Profile offers no Go Legendary", async ({ page }) => {
    await stubPricingReads(page);
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/pricing");
    await checkEverySize(page, true);

    // Already theirs on Profile too (#1502); that a free member is offered it is profileRedesign.spec.ts's.
    await page.goto("/profile");
    await expect(page.getByTestId("profile-credits-get-more")).toBeVisible();
    await expect(page.getByTestId("profile-go-legendary")).toHaveCount(0);
  });
});
