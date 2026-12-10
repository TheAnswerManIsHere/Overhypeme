/**
 * @purpose Proves in a browser that an account in without an invite (launch Phase 18, increment 1; plan PLAN_PHASE18_SEED.md, *Testing Plan*, Browser) is not sent anywhere on arrival, is told the site is invite-only, with the way to ask on the support page, when the server refuses a contribution with INVITE_REQUIRED, and is not trapped: the page stays where it was and the account browses, opens deletion and signs out as before.
 * @subsystem accounts-auth
 */
import { expect, test, type Page } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, currentUser, signInThroughForm } from "./helpers/testAccounts";

/** The seeded account, read by the app as one that came in without an invite. */
async function asUninvited(page: Page): Promise<void> {
  await page.route("**/api/auth/user", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (body.user) body.user.eligibility = "uninvited";
    await route.fulfill({ response: res, json: body });
  });
}

/** A contribution, refused by the server as the gate refuses an uninvited account. */
async function refusedContribution(page: Page): Promise<void> {
  await page.route("**/api/users/me", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await route.fulfill({ status: 403, json: { error: "Overhype.me is invite-only for now.", code: "INVITE_REQUIRED" } });
  });
  await page.evaluate(() => fetch("/api/users/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" }));
}

test("an uninvited account browses freely, is told it is invite-only when refused, and is not trapped", async ({ page }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await asUninvited(page);

  // Not sent anywhere on arrival: the account page loads and stays.
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/profile$/);

  // A refused contribution says why, and leaves the page as it was.
  await refusedContribution(page);
  const notice = page.getByTestId("invite-only-notice");
  await expect(notice).toBeVisible();
  await expect(page.getByText(/invite-only for now/i).first()).toBeVisible();
  await expect(page).toHaveURL(/\/profile$/);

  // The way to ask is in it.
  await page.getByTestId("invite-only-support").click();
  await expect(page).toHaveURL(/\/support/);

  // Nothing is trapped: the account browses, opens deletion and signs out as before.
  await page.goto("/");
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/account/deletion");
  await expect(page).toHaveURL(/\/account\/deletion/);
  await page.evaluate(() => fetch("/api/auth/logout", { method: "POST" }));
  await expect.poll(() => currentUser(page)).toBeNull();
});
