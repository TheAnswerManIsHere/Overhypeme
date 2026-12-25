/**
 * @purpose Standing ways into the pricing page (#1502, plan PLAN_PRICING_ENTRY_POINTS.md), in a browser: the credit pack landing in view and uncovered, on phones, a tablet and a desktop, after an arrival at /pricing#credits from another page with a slow pricing load, from the pricing page scrolled away, by a repeat click, and by a full load; the footer's Pricing link; and the header's credits chip fitting a 320-wide phone header and the desktop bar near its breakpoint, with long and negative balances.
 * @subsystem membership
 *
 * Who sees the chip, and where it and the Hypium card's button go, are unit tests
 * (`Navbar.phone.test.tsx`, `CreditsChip.test.tsx`, `CreditsCard.test.tsx`).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { stubPricingReads } from "./helpers/pricingStubs";
import { expectInViewUncovered } from "./helpers/viewport";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { boxOf } from "./helpers/box";

/** Pricing's address from a page inside the app: it carries that page, to come back to (PLAN_UPGRADE_RETURN.md). */
const pricingFrom = (from: string, hash = "") => `/pricing?from=${encodeURIComponent(from)}${hash}`;

/** The credit pack's name, price and Buy action are all in view and uncovered; `from` is the page the address carries, when it was reached from one. */
async function expectLandedOnPack(page: Page, from?: string): Promise<void> {
  await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; }).toBe(from ? pricingFrom(from, "#credits") : "/pricing#credits");
  await expect(page.getByTestId("pricing-offer-pack-price")).toHaveText("$2.99");
  // The landing runs a frame after the page settles.
  await page.waitForTimeout(150);
  await expectInViewUncovered(page, page.getByTestId("pricing-offer-pack").getByRole("heading", { name: "Hypium pack" }), "the pack's name");
  await expectInViewUncovered(page, page.getByTestId("pricing-offer-pack-price"), "the pack's price");
  await expectInViewUncovered(page, page.getByTestId("credit-pack-buy"), "the pack's Buy button");
}

/** The chip in whichever bar this viewport shows. */
const chip = (page: Page) => page.locator('[data-testid="nav-credits-chip"]:visible');

test("the chip lands on the credit pack: from another page with a slow pricing load, scrolled away, on a full load, at every size", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await stubPricingReads(page);
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);

  // From another page, with the pricing view's first load held back.
  await page.route("**/src/pages/Pricing.tsx*", async (r) => { await new Promise((res) => setTimeout(res, 1500)); await r.continue(); });
  await page.goto("/library");
  await expect(chip(page)).toHaveAttribute("href", pricingFrom("/library", "#credits"));
  await expect(page.getByTestId("footer-pricing"), "the footer's own way in").toHaveAttribute("href", pricingFrom("/library"));
  await chip(page).click();
  await expectLandedOnPack(page, "/library");

  // Scrolled away on the destination itself, the URL unchanged: a repeat click lands again.
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" as ScrollBehavior }));
  await chip(page).click();
  await expectLandedOnPack(page, "/library");

  // A full page load, as the Overhype maker's own link does, at each size.
  for (const size of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    await page.goto("about:blank");
    await page.goto("/pricing#credits");
    await test.step(`${size.width} wide`, () => expectLandedOnPack(page));
  }
});

/** Each control is whole on screen, answers a tap at its middle, and starts after the one before it ends. */
async function expectSideBySide(controls: Locator[], width: number): Promise<void> {
  let end = 0;
  const tops: number[] = [];
  for (const [i, c] of controls.entries()) {
    await expect(c).toBeVisible();
    const box = await boxOf(c);
    expect(box.x, `control ${i} starts after control ${i - 1} ends`).toBeGreaterThanOrEqual(end);
    end = box.x + box.width;
    tops.push(box.y);
    expect(await c.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && (el === top || el.contains(top));
    }), `control ${i} is the topmost element at its centre`).toBe(true);
  }
  expect(end, "the last ends on screen").toBeLessThanOrEqual(width);
  expect(Math.max(...tops) - Math.min(...tops), "all on one row").toBeLessThan(24);
}

test("the header holds the chip beside its neighbours on the narrowest phone and near the desktop breakpoint, whatever the balance", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  for (const [balance, shown] of [[-3, "−3"], [123456, "123456"]] as const) {
    await stubPricingReads(page, balance);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/library");
    await expect(chip(page)).toHaveAttribute("data-state", "loaded");
    await expect(page.getByTestId("nav-credits-balance").locator("visible=true")).toHaveText(shown);
    const header = page.locator("header").first();
    await expectSideBySide([
      header.getByRole("button", { name: /OVERHYPE/ }),
      header.getByRole("button", { name: "Search" }),
      chip(page),
      header.getByRole("button", { name: "Open your profile" }),
    ], 320);
  }
  // The longest balance is still on screen.
  for (const width of [768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const nav = page.locator("nav").first();
    await expectSideBySide([
      nav.getByPlaceholder("Search facts, creators, tags, Overhypes…"),
      chip(page),
      nav.getByRole("button", { name: "Open your profile" }),
    ], width);
  }
});
