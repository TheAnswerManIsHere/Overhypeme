/**
 * Google and Apple in a real browser, in production mode, through the fake
 * sign-in page the production-mode launcher serves when given
 * E2E_FAKE_OAUTH_PORT (artifacts/api-server/src/testing/fakeOAuthIssuer.ts).
 * The fake is on 127.0.0.1 and the site on localhost, so coming back from it is
 * a return from another site, as it is from Google or Apple.
 *
 * One journey (Issue #1971; docs/tests/BROWSER_TEST_PROOF.md): who a sign-in
 * reaches, what the step offers and where each button leads are held by the
 * server's and the pages' own tests, and a new account made with either
 * provider by the locked acceptance/verifyLinkSignsIn.spec.ts.
 *
 * @purpose Proves in a browser that a member connects an Apple account from Profile and stays signed in through Apple's cross-site return; that Apple then opens the same account from the sign-in window, which closes and moves the page on, and is marked "Last used"; and that a new Google account, started from the Library, connects through that Apple sign-in and the account's password, back to the Library.
 * @subsystem accounts-auth
 */
import { expect, test, type Page } from "@playwright/test";

import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, csrfToken, currentUser, signInThroughForm } from "./helpers/testAccounts";

type Provider = "Google" | "Apple";
interface ProviderAccount { email: string; subject: string }

/** Fills the fake provider's page and approves it. */
async function approveAs(page: Page, provider: Provider, as: ProviderAccount): Promise<void> {
  await expect(page.getByRole("heading", { name: new RegExp(`fake ${provider}`, "i") })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(as.email);
  await page.getByLabel("Account id (optional)").fill(as.subject);
  await page.getByRole("button", { name: "Approve" }).click();
}

/** Signs in from the sign-in page this browser is on, and resolves once the window has closed and the page has moved on. */
async function continueWith(page: Page, provider: Provider, as: ProviderAccount): Promise<void> {
  const opening = page.waitForEvent("popup");
  await page.getByRole("button", { name: new RegExp(`continue with ${provider}`, "i") }).click();
  const popup = await opening;
  // Listened for before the click: the window can close before the click resolves.
  const closed = popup.waitForEvent("close");
  await approveAs(popup, provider, as).catch((err: unknown) => {
    if (!popup.isClosed()) throw err;
  });
  await closed;
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

async function signOut(page: Page): Promise<void> {
  const res = await page.request.post("/api/auth/logout", { headers: { "X-CSRF-Token": await csrfToken(page) } });
  expect(res.ok(), `sign-out (${res.status()})`).toBe(true);
  await expect.poll(() => currentUser(page)).toBeNull();
}

test("Apple connected from Profile opens the account, and a new Google account connects through it", async ({ page }) => {
  const run = `${Date.now()}-${process.pid}`;
  // Neither address is the account's own.
  const apple = { email: `hidden-${run}@privaterelay.example.test`, subject: `apple|relay-${run}` };
  const google = { email: `second-google-${run}@example.test`, subject: `google|second-${run}` };

  await test.step("connect Apple from Profile", async () => {
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/profile");
    await page.getByTestId("sign-in-connect-apple").click();
    await approveAs(page, "Apple", apple);
    await page.waitForURL(/\/profile/);
    await expect(page.getByText(`Connected as ${apple.email}`)).toBeVisible();
  });

  await test.step("Apple opens the same account", async () => {
    await signOut(page);
    await page.goto("/login");
    await continueWith(page, "Apple", apple);
    await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(FREE_ACCOUNT.email);
  });

  await test.step("a new Google account, from the Library, connects through Apple", async () => {
    await signOut(page);
    await page.goto("/login?from=%2Flibrary");
    await expect(page.getByTestId("last-used-apple")).toBeVisible();
    await continueWith(page, "Google", google);
    await page.getByTestId("sign-in-connect-existing").click();
    await page.getByRole("button", { name: /^sign in with apple$/i }).click();
    await approveAs(page, "Apple", apple);
    // Signed in with Apple, which is not this account's password: the step asks for it.
    await page.getByLabel(/your overhype\.me password/i).fill(TEST_ACCOUNT_PASSWORD);
    await page.getByTestId("sign-in-connect-confirm-button").click();
    await page.waitForURL((url) => url.pathname === "/library");
  });
});
