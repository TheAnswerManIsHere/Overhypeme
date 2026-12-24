/**
 * @purpose Landing at a Profile section (Issue #1531, plan PLAN_PROFILE_REDESIGN.md increment 1), in a browser at phone and desktop width: an email footer's tagged `/profile?utm_…#email` link, and each section's `/profile#<section>`, land on that section in view and uncovered after a cold load while a read above it is still slow; the billing portal's return lands at Membership with its return parameter stripped and the fragment kept; a signed-out arrival keeps the fragment through sign-in and lands there; plain `/profile` still opens at the top.
 * @subsystem frontend-shell
 */
import { expect, test, type Page } from "@playwright/test";
import { expectInViewUncovered } from "./helpers/viewport";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD } from "./helpers/testAccounts";

/** How long the credits read is held back, and a wait past it, so a section that landed early has had to hold its place. */
const CREDITS_MS = 1200;
const SETTLE_MS = 600;

/**
 * The Stripe reads stubbed so the Membership card renders without Stripe, and the
 * credits read (a card ABOVE most sections) held back so the page grows above a
 * section after it has landed: the landing must hold its place, not just jump once.
 */
async function stubReads(page: Page): Promise<void> {
  await page.route("**/api/stripe/subscription", (r) => r.fulfill({ json: { subscription: null, appSubscription: null, membershipTier: "registered", isLifetime: false } }));
  await page.route("**/api/stripe/payment-history", (r) => r.fulfill({ json: { history: [] } }));
  await page.route("**/api/stripe/plans", (r) => r.fulfill({ json: { plans: [] } }));
  await page.route("**/api/me/credits*", async (r) => {
    await new Promise((done) => setTimeout(done, CREDITS_MS));
    await r.fulfill({
      json: {
        balance: 7,
        hasOlder: false,
        lines: Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, kind: "admin_grant", credits: 1, balanceAfter: i + 1, picture: null, createdAt: "2026-11-01T00:00:00Z" })),
      },
    });
  });
}

/** Profile has loaded, the late credits have been drawn, and whatever they moved has settled. */
async function settle(page: Page): Promise<void> {
  await expect(page.getByTestId("profile-credits").getByText("Get more"), "the credits card").toBeAttached();
  await expect(page.getByTestId("profile-credits").locator("li").first(), "the late credits are drawn").toBeAttached();
  await page.waitForTimeout(SETTLE_MS);
}

/** What shows the visitor they arrived: the section's own heading, first in it. */
async function expectLandedOn(page: Page, section: string): Promise<void> {
  await settle(page);
  await expect(page).toHaveURL(new RegExp(`/profile(\\?utm[^#]*)?#${section}$`));
  await expectInViewUncovered(page, page.locator(`#${section} > h2`), `the ${section} section's heading`);
}

/** A full load of `address`, as a link in an email is, which must land on `section`. */
const loadAndLand = (page: Page, address: string, section: string) => test.step(address, async () => {
  await page.goto("about:blank");
  await page.goto(address);
  await expectLandedOn(page, section);
});

test("every address of a Profile section lands on it, the first through sign-in; plain /profile opens at the top", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubReads(page);

  await test.step("signed out, the fragment survives sign-in", async () => {
    await page.goto("/profile#email");
    // The way in, on either side of the sign-in page; the footer's Pricing link carries this page too.
    const at = `?from=${encodeURIComponent("/profile#email")}`;
    const gate = page.locator(`a[href^="/signup${at}"], a[href^="/login${at}"]`);
    await expect(gate).toBeVisible();
    // The gate may open either side of the sign-in page; this account signs in.
    await page.goto((await gate.getAttribute("href"))!.replace(/^\/signup/, "/login"));
    await page.getByPlaceholder("your@email.com").fill(FREE_ACCOUNT.email);
    await page.getByPlaceholder("Enter your password").fill(TEST_ACCOUNT_PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).and(page.locator('[type="submit"]')).click();
    await expectLandedOn(page, "email");
  });

  await loadAndLand(page, "/profile?utm_source=email&utm_medium=email&utm_campaign=welcome#email", "email");
  await loadAndLand(page, "/profile#you", "you");
  await loadAndLand(page, "/profile#account", "account");
  await loadAndLand(page, "/profile#delete-account", "delete-account");

  // The desktop's bars are taller, and leave a space of their own above a section.
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadAndLand(page, "/profile#email", "email");
  await loadAndLand(page, "/profile?from_portal=1#membership", "membership");
  expect(new URL(page.url()).search, "the portal's return parameter is stripped").toBe("");

  await page.goto("about:blank");
  await page.goto("/profile");
  await settle(page);
  expect(await page.evaluate(() => window.scrollY), "plain /profile opens at the top").toBe(0);
});
