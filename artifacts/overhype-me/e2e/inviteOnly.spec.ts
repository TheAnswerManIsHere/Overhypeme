/**
 * @purpose Proves in a browser that an account in without an invite (launch Phase 18, increment 1; plan PLAN_PHASE18_SEED.md, *Testing Plan*, Browser) is not sent anywhere on arrival and, when the server refuses one of its contributions with INVITE_REQUIRED, is told the site is invite-only by whatever page it is on, with the way to ask on the support page. The app's own fetch is what hears the refusal, so only a running app shows it.
 * @subsystem accounts-auth
 *
 * What the Create account page shows without an invite, and fills in from a
 * named one (#1816, #1600), is `src/pages/Login.test.tsx`'s; following an
 * invite's link is `src/pages/Invite.test.tsx`'s; and what the server does with
 * an invite is the API suite's (`phase13.invites.test.ts`,
 * `phase18.inviteParticipation.test.ts`). What this test was seen to notice:
 * docs/tests/BROWSER_TEST_PROOF.md.
 */
import { expect, test } from "@playwright/test";
import { stubPublicFacts } from "./helpers/apiStubs";

test("an uninvited account stays where it is, and a refused contribution tells it the site is invite-only and where to ask", async ({ page }) => {
  await stubPublicFacts(page, { facts: [] });
  await page.route("**/api/auth/user", (route) => route.fulfill({
    json: { user: { id: "e2e-uninvited", displayName: "Una", pronouns: "she/her", role: "registered", eligibility: "uninvited" }, entitlements: {} },
  }));
  await page.route("**/api/users/me", (route) => (route.request().method() === "PATCH"
    ? route.fulfill({ status: 403, json: { error: "Overhype.me is invite-only for now.", code: "INVITE_REQUIRED" } })
    : route.fallback()));
  await page.goto("/pricing");
  await expect(page.getByRole("heading", { level: 1, name: /keep overhyping/i })).toBeVisible();

  // Any request of the app's, refused as the gate refuses an uninvited account.
  await page.evaluate(() => fetch("/api/users/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" }));
  await expect(page.getByTestId("invite-only-notice")).toBeVisible();
  await expect(page.getByLabel("Notifications (F8)").getByText("Overhype.me is invite-only for now", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/pricing$/);
  await page.getByTestId("invite-only-support").click();
  await expect(page).toHaveURL(/\/support\?category=account$/);
});
