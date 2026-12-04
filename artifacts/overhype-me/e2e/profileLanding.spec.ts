/**
 * @purpose Landing at a Profile section (Issue #1531, plan PLAN_PROFILE_REDESIGN.md increment 1), in a browser at phone and desktop width: an email footer's tagged `/profile?utm_…#email` link, and each section's `/profile#<section>`, land on that section in view and uncovered after a cold load while a read above it is still slow; the billing portal's return lands at Membership with its return parameter stripped and the fragment kept; a signed-out arrival keeps the fragment through sign-in and lands there; plain `/profile` still opens at the top.
 * @subsystem frontend-shell
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { expectInViewUncovered } from "./helpers/viewport";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

/** Past the held-back credits read (1200ms), so a section that landed early has had to hold its place. */
const SETTLE_MS = 1800;

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
];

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
    await new Promise((done) => setTimeout(done, 1200));
    await r.fulfill({
      json: {
        balance: 7,
        hasOlder: false,
        lines: Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, kind: "admin_grant", credits: 1, balanceAfter: i + 1, picture: null, createdAt: "2026-11-01T00:00:00Z" })),
      },
    });
  });
}

/** What shows the visitor they arrived: the section's heading (or, for You, the page's name heading). */
function sectionHeading(page: Page, section: string): Locator {
  switch (section) {
    case "you": return page.locator("h1:visible, h2:visible").first();
    case "account": return page.locator("#account h2");
    case "membership": return page.locator("#membership h2");
    case "email": return page.locator("#email h2");
    default: return page.locator("#delete-account h2");
  }
}

async function expectLandedOn(page: Page, section: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/profile#${section}$`));
  await expect(page.locator(`#${section}`)).toBeAttached();
  await page.waitForTimeout(SETTLE_MS);
  await expectInViewUncovered(page, sectionHeading(page, section), `the ${section} section's heading`);
}

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("Profile lands at a section (#1531)", () => {
  for (const vp of VIEWPORTS) {
    test.describe(`${vp.name} (${vp.width}x${vp.height})`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await stubReads(page);
      });

      test.describe("signed in", () => {
        // One form sign-in per viewport, its session reused by every test here:
        // an account may sign in 30 times in 15 minutes
        // (`api-server/src/routes/localAuth.ts`, LOGIN_EMAIL_MAX), and the
        // shard's other specs sign in as this same account.
        let session: Session;
        test.beforeAll(async ({ browser }, testInfo) => {
          const { baseURL, storageState } = testInfo.project.use;
          const context = await browser.newContext({ baseURL, storageState });
          await signInThroughForm(await context.newPage(), FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
          session = await context.storageState();
          await context.close();
        });
        test.use({ storageState: async ({}, use) => { await use(session); } });

        test("an email footer's preferences link lands at Email choices", async ({ page }) => {
          await page.goto("/profile?utm_source=email&utm_medium=email&utm_campaign=welcome#email");
          await expect(page).toHaveURL(/#email$/);
          await page.waitForTimeout(SETTLE_MS);
          await expectInViewUncovered(page, sectionHeading(page, "email"), "the email section's heading");
        });

        for (const section of ["account", "membership", "delete-account"]) {
          test(`/profile#${section} lands there on a full load`, async ({ page }) => {
            await page.goto(`/profile#${section}`);
            await expectLandedOn(page, section);
          });
        }

        test("/profile#you opens at the top of the page, on the name", async ({ page }) => {
          await page.goto("/profile#you");
          await expectLandedOn(page, "you");
        });

        test("the billing portal's return lands at Membership, the return parameter stripped and the fragment kept", async ({ page }) => {
          await page.goto("/profile?from_portal=1#membership");
          await expectLandedOn(page, "membership");
          expect(new URL(page.url()).search).toBe("");
        });

        test("plain /profile still opens at the top", async ({ page }) => {
          await page.goto("/profile");
          await expect(page.locator("#membership")).toBeAttached();
          await page.waitForTimeout(SETTLE_MS);
          expect(await page.evaluate(() => window.scrollY)).toBe(0);
        });
      });

      test("signed out, the fragment survives sign-in and lands there", async ({ page }) => {
        await page.goto("/profile#email");
        const gate = page.locator(`a[href*="from=${encodeURIComponent("/profile#email")}"]`);
        await expect(gate).toBeVisible();
        // The gate may open either side of the sign-in page; this account signs in.
        const href = (await gate.getAttribute("href"))!.replace(/^\/signup/, "/login");
        await page.goto(href);
        await page.getByPlaceholder("your@email.com").fill(FREE_ACCOUNT.email);
        await page.getByPlaceholder("Enter your password").fill(TEST_ACCOUNT_PASSWORD);
        await page.getByRole("button", { name: /sign in/i }).and(page.locator('[type="submit"]')).click();
        await page.waitForURL(/\/profile#email$/);
        await page.waitForTimeout(SETTLE_MS);
        await expectInViewUncovered(page, sectionHeading(page, "email"), "the email section's heading");
      });
    });
  }
});
