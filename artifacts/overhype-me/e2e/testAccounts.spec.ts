/**
 * The real login form against the real server: a wrong password is refused
 * where the visitor is and leaves no session, and the right one signs the
 * account in as the tier its seed says (paid is `legendary` through its admin
 * grant; Launch Phase 2, increment 2; #631). What Profile then shows each tier
 * is `Profile.header.test.tsx`; the free account's own tier is what
 * `adminPermissions.spec.ts` previews as, and most journeys sign in as it.
 *
 * Precondition: `scripts/seed-e2e-test-accounts.ts` has run against this
 * stack's database (the CI E2E job runs it before the suites).
 */
import { expect, test } from "@playwright/test";

import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, currentUser, signInThroughForm, submitLoginForm } from "./helpers/testAccounts";

test("a wrong password is refused in place and leaves no session; the right one signs in as the account's own tier", async ({ page }) => {
  await submitLoginForm(page, PAID_ACCOUNT.email, `${TEST_ACCOUNT_PASSWORD}-wrong`);
  await expect(page.getByText("Invalid email or password")).toBeVisible();
  // PR292 R5: the error is shown where the visitor is, and they stay there.
  await expect(page, "after a wrong password the visitor should still be on /login").toHaveURL(/\/login\/?(\?.*)?$/);
  expect(await currentUser(page)).toBeNull();

  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  const user = await currentUser(page);
  expect(user?.["email"]).toBe(PAID_ACCOUNT.email);
  expect(user?.["membershipTier"]).toBe("legendary");
});
