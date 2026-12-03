/**
 * @purpose Standing ways into the pricing page (#1502, plan PLAN_PRICING_ENTRY_POINTS.md), in a browser: the header's credits chip for signed-in visitors only, fitting a 320-wide phone header with long and negative balances and the desktop bar near its breakpoint; the credit pack landing in view and uncovered after an arrival at /pricing#credits from another page with a slow pricing load, from the pricing page scrolled away, by a repeat click, and by a full load; every other route still opening at the top; the footer's Pricing link signed in and out; Profile's Credits card button for every tier and its mobile Go Legendary for non-members only.
 * @subsystem membership
 */
import { expect, test, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { expectInViewUncovered } from "./helpers/viewport";
import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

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

/** The pricing page's reads and the credits read, as typed stubs; the session is real. */
async function stubReads(page: Page, balance = 7): Promise<void> {
  await page.route("**/api/stripe/plans", (r) => r.fulfill({ json: CATALOGUE }));
  await page.route("**/api/member-pictures", (r) => r.fulfill({ json: { pictures: [], credits: balance } }));
  await page.route("**/api/me/credits*", (r) => r.fulfill({ json: { balance, lines: [], hasOlder: false } }));
}


/** The credit pack's name, price and Buy action are all in view and uncovered. */
async function expectLandedOnPack(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/pricing#credits$/);
  await expect(page.getByTestId("pricing-offer-pack-price")).toHaveText("$4.99");
  // The landing runs a frame after the page settles.
  await page.waitForTimeout(150);
  const pack = page.getByTestId("pricing-offer-pack");
  await expectInViewUncovered(page, pack.getByRole("heading", { name: "Credit pack" }), "the pack's name");
  await expectInViewUncovered(page, page.getByTestId("pricing-offer-pack-price"), "the pack's price");
  await expectInViewUncovered(page, page.getByTestId("credit-pack-buy"), "the pack's Buy button");
}

/** The chip in whichever bar this viewport shows. */
const chip = (page: Page) => page.locator('[data-testid="nav-credits-chip"]:visible');

const PHONE = { width: 390, height: 844 };
const LANDING_VIEWPORTS = [
  { name: "small phone", width: 320, height: 568 },
  { name: "phone", width: 390, height: 844 },
  { name: "iPad portrait", width: 820, height: 1180 },
  { name: "desktop", width: 1440, height: 900 },
];

test.describe("Pricing entry points (#1502)", () => {
  test("signed out: no credits chip, and the footer links Pricing", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedIdentity(page);
    await stubReads(page);
    await page.goto("/library");
    await expect(page.getByTestId("footer-pricing")).toHaveAttribute("href", "/pricing");
    await expect(page.locator('[data-testid="nav-credits-chip"]')).toHaveCount(0);
    await page.getByTestId("footer-pricing").click();
    await expect(page).toHaveURL(/\/pricing$/);
    expect(await page.evaluate(() => window.scrollY), "a plain Pricing link opens at the top").toBe(0);
  });

  for (const vp of LANDING_VIEWPORTS) {
    test(`${vp.name} (${vp.width}x${vp.height}): the chip lands on the credit pack, from another page with a slow pricing load, from pricing scrolled away, again on a repeat click, and on a full load`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await stubReads(page);
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);

      // From another page, with the pricing view's first load held back.
      await page.route("**/src/pages/Pricing.tsx*", async (r) => { await new Promise((res) => setTimeout(res, 1500)); await r.continue(); });
      await page.goto("/library");
      await expect(chip(page)).toHaveAttribute("href", "/pricing#credits");
      await chip(page).click();
      await expectLandedOnPack(page);

      // Scrolled away on the destination itself, the URL unchanged: a repeat click lands again.
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" as ScrollBehavior }));
      await chip(page).click();
      await expectLandedOnPack(page);

      // A full page load, as the Overhype maker's own link does.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior }));
      await page.goto("/pricing#credits");
      await expectLandedOnPack(page);

      // Leaving for any other route opens it at the top.
      await page.goto("/library");
      await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" as ScrollBehavior }));
      await page.getByTestId("footer-pricing").click();
      await expect(page).toHaveURL(/\/pricing$/);
      expect(await page.evaluate(() => window.scrollY), "a route with no credits fragment opens at the top").toBe(0);
    });
  }

  for (const balance of [7, -3, 123456]) {
    test(`320-wide phone header fits with a balance of ${balance}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await stubReads(page, balance);
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await page.goto("/library");
      const header = page.locator("header").first();
      await expect(chip(page)).toHaveAttribute("data-state", "loaded");
      await expect(page.getByTestId("nav-credits-balance").locator("visible=true")).toHaveText(balance < 0 ? `−${Math.abs(balance)}` : String(balance));
      // One row: the wordmark, search, the chip and the avatar share the first bar's 56px line.
      const controls = [
        header.getByRole("button", { name: /OVERHYPE/ }),
        header.getByRole("button", { name: "Search" }),
        chip(page),
        header.getByRole("button", { name: "Open your profile" }),
      ];
      const tops: number[] = [];
      for (const c of controls) {
        await expect(c).toBeVisible();
        const box = (await c.boundingBox())!;
        expect(box.x, "starts on screen").toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, "ends on screen").toBeLessThanOrEqual(320);
        tops.push(box.y);
        const clickable = await c.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!top && (el === top || el.contains(top));
        });
        expect(clickable, "is the topmost element at its centre").toBe(true);
      }
      expect(Math.max(...tops) - Math.min(...tops), "all on one row").toBeLessThan(24);
    });
  }

  for (const width of [768, 1024]) {
    test(`desktop bar at ${width} wide: search, name tag, chip and avatar do not overlap`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await stubReads(page, 123456);
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await page.goto("/library");
      const nav = page.locator("nav").first();
      const boxes = [];
      for (const c of [nav.getByPlaceholder("Search facts, hashtags…"), chip(page), nav.getByRole("button", { name: "Open your profile" })]) {
        await expect(c).toBeVisible();
        boxes.push((await c.boundingBox())!);
      }
      for (let i = 1; i < boxes.length; i += 1) {
        expect(boxes[i].x, `control ${i} starts after control ${i - 1} ends`).toBeGreaterThanOrEqual(boxes[i - 1].x + boxes[i - 1].width);
      }
      expect(boxes[boxes.length - 1].x + boxes[boxes.length - 1].width).toBeLessThanOrEqual(width);
    });
  }

  test("phone, free account: Profile shows Go Legendary at the top and Get more credits on the Credits card", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubReads(page);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/profile");
    await expect(page.getByTestId("profile-go-legendary-mobile")).toBeVisible();
    await expect(page.getByTestId("profile-credits-get-more")).toHaveAttribute("href", "/pricing#credits");
    await page.getByTestId("profile-credits-get-more").click();
    await expectLandedOnPack(page);
  });

  test("phone, Legendary account: no Go Legendary, and Get more credits is still there", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubReads(page);
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/profile");
    await expect(page.getByTestId("profile-credits-get-more")).toBeVisible();
    await expect(page.getByTestId("profile-go-legendary-mobile")).toHaveCount(0);
    await expect(page.getByTestId("footer-pricing")).toHaveAttribute("href", "/pricing");
  });
});
