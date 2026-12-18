/**
 * @purpose Proves in a browser that a visitor with no followed invite gets no sign-up form and no Google or Apple button on Create account, only the invite panel, and that following an invite brings the form back (#1816); that a named invite, followed through its real link, fills in First Name, Last Name and Email, with Display Name following them, and the account is created with the person's own changes (#1600); and that an account in without an invite (launch Phase 18, increment 1; plan PLAN_PHASE18_SEED.md, *Testing Plan*, Browser) is not sent anywhere on arrival, is told the site is invite-only, with the way to ask on the support page, when the server refuses a contribution with INVITE_REQUIRED, and is not trapped: the page stays where it was and the account browses, opens deletion and signs out as before.
 * @subsystem accounts-auth
 */
import { expect, test, type Page } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, currentUser, signInThroughForm } from "./helpers/testAccounts";
import { POOL_INVITEE, followSeededInvite, followSeededInviteIndexed, seededInviteEmail } from "./helpers/seedInvite";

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

test("Create account offers no form, and no Google or Apple, until an invite is followed (#1816)", async ({ page }) => {
  await page.goto("/signup");
  const panel = page.getByTestId("invite-only-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(/by invite for now/i);
  await expect(page.getByPlaceholder("your@email.com")).toHaveCount(0);
  await expect(page.getByText(/continue with (google|apple)/i)).toHaveCount(0);

  // Sign in is untouched, Google and Apple included.
  await page.getByTestId("invite-only-sign-in").click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByPlaceholder("your@email.com")).toBeVisible();
  await expect(page.getByText(/continue with google/i)).toBeVisible();

  // Following an invite brings the form back.
  await followSeededInvite(page);
  await page.goto("/signup");
  await expect(page.getByPlaceholder("your@email.com")).toBeVisible();
  await expect(page.getByText(/continue with apple/i)).toBeVisible();
  await expect(panel).toHaveCount(0);
});

test("a named invite's link fills in the sign-up form, and the account takes the person's changes (#1600)", async ({ page }) => {
  // Find a working pool invite, then drop that cookie and follow its real link,
  // as the invite email does: the landing page reads the token from the fragment.
  const { token, index } = await followSeededInviteIndexed(page);
  await page.context().clearCookies();
  await page.goto(`/invite#t=${token}`);
  await page.getByRole("button", { name: /create my account/i }).click();
  await expect(page).toHaveURL(/\/signup/);

  await expect(page.getByPlaceholder("First")).toHaveValue(POOL_INVITEE.firstName);
  await expect(page.getByPlaceholder("Last")).toHaveValue(POOL_INVITEE.lastName);
  await expect(page.getByPlaceholder("your@email.com")).toHaveValue(seededInviteEmail(index));
  const displayName = page.getByPlaceholder(/How facts will address you/);
  await expect(displayName).toHaveValue(`${POOL_INVITEE.firstName} ${POOL_INVITEE.lastName}`);
  await expect(page.getByTestId("display-name-public")).toContainText(/shown publicly/i);

  // Display Name follows First and Last until it is edited.
  await page.getByPlaceholder("First").fill("Ivana");
  await expect(displayName).toHaveValue(`Ivana ${POOL_INVITEE.lastName}`);

  // Every field stays editable, the address included; the invite still admits the sign-up.
  const email = `invite-named+${Date.now()}@example.test`;
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder("Min 8 characters").fill(TEST_ACCOUNT_PASSWORD);
  await page.getByRole("button", { name: /create account/i }).and(page.locator('[type="submit"]')).click();
  await expect(page.getByRole("heading", { name: "CHECK YOUR EMAIL" })).toBeVisible();
  const user = await currentUser(page);
  expect(user?.["email"]).toBe(email);
  expect(user?.["displayName"]).toBe(`Ivana ${POOL_INVITEE.lastName}`);
});
