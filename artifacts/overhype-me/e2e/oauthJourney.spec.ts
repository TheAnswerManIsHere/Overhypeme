/**
 * Google and Apple sign-up journeys in production mode (launch Phase 5, plan T6,
 * Increment 3b, #795): each provider through the fake sign-in page the
 * production-mode launcher serves when given E2E_FAKE_OAUTH_PORT
 * (artifacts/api-server/src/testing/fakeOAuthIssuer.ts). The server's real
 * callback, identity resolution, session and redirect code run; only the provider
 * is fake. Linked sign-in methods (Issue #846): a provider account the site has
 * not seen stops at "Already have an account?", where "Create a new account"
 * makes the account and "Sign in and connect it" connects it to an existing one.
 *
 * @purpose Proves in a browser that a Google sign-up the provider vouches for goes, through "Create a new account", to the one set-up screen (a reload brings the draft back) and can then act; that one it does not vouch for is refused until the emailed link verifies it, then sets up and acts; that Apple's string-valued claim works the same; that an unvouched claim from an unseen Google account matching an existing account is refused with the way back in named, while the connected Google account itself still signs in; that a provider account with a different email, connected from Profile, then opens that account; that "Sign in and connect it" works through the other provider, another account of the same provider, and a password; and that "Last used" marks the method of the last successful sign-in only.
 * @subsystem accounts-auth
 */
import { expect, test, type Page } from "@playwright/test";

import { mailSinkDir, waitForEmailLink } from "./helpers/mailSink";
import { clickFinishSetUp } from "./helpers/finishSetUp";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, submitLoginForm } from "./helpers/testAccounts";
import { followSeededInvite } from "./helpers/seedInvite";

async function currentUser(page: Page): Promise<Record<string, unknown> | null> {
  const res = await page.request.get("/api/auth/user");
  return ((await res.json()) as { user: Record<string, unknown> | null }).user;
}

async function patchPronouns(page: Page, pronouns: string): Promise<{ status: number; code?: string }> {
  return page.evaluate(async (value) => {
    const csrf = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.slice("csrf_token=".length);
    const res = await fetch("/api/users/me", {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": csrf } : {}) },
      body: JSON.stringify({ pronouns: value }),
    });
    return { status: res.status, code: ((await res.json().catch(() => ({}))) as { code?: string }).code };
  }, pronouns);
}

/** Fills the fake provider's page: the email, optionally its permanent account id, and whether it vouches. */
async function approveOnFakeProvider(page: Page, provider: "Google" | "Apple", email: string, vouched: "yes" | "no", subject?: string): Promise<void> {
  await expect(page.getByRole("heading", { name: new RegExp(`fake ${provider}`, "i") })).toBeVisible();
  await page.getByLabel("Email", { exact: true }).fill(email);
  if (subject) await page.getByLabel("Account id (optional)").fill(subject);
  await page.getByLabel("Provider vouches for the email").selectOption({ label: vouched });
}

/** Starts a provider sign-in from the login page and approves it on the fake provider's page. */
async function signInWith(page: Page, provider: "Google" | "Apple", email: string, vouched: "yes" | "no", expectClose = true, subject?: string, from?: string): Promise<Page> {
  await page.goto(from ? `/login?from=${encodeURIComponent(from)}` : "/login");
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: new RegExp(`continue with ${provider}`, "i") }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  await approveOnFakeProvider(popup, provider, email, vouched, subject);
  // On success the callback page sends the opener on and closes the popup; a
  // refusal is a redirect, so it lands in the popup itself. The close listener
  // is attached before the click: the callback can close the popup before the
  // click resolves, and a close that already happened is never seen
  // (launch Phase 15, increment 3d's CI run, trace: pageClosed ahead of the wait).
  const closed = expectClose ? popup.waitForEvent("close", { timeout: 30_000 }) : null;
  await popup.getByRole("button", { name: "Approve" }).click().catch((err: unknown) => {
    // The popup closing under the click is the success being waited for.
    if (!(closed && popup.isClosed())) throw err;
  });
  if (closed) {
    await closed;
    // The callback page sent this window on: wait for it to leave the sign-in page.
    await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
    await page.waitForLoadState("load");
  }
  return popup;
}

/** A provider account the site has not seen stops at the step; "Create a new account" makes it, with the invite this browser followed (launch Phase 18). */
async function createAtStep(page: Page): Promise<void> {
  await page.waitForURL(/\/sign-in\/connect/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /already have an account\?/i })).toBeVisible();
  expect(await currentUser(page), "nothing is signed in, or created, before the choice").toBeNull();
  // Without an invite the step offers no new account, only the invite panel (#1816).
  await expect(page.getByTestId("invite-only-panel")).toBeVisible();
  await expect(page.getByTestId("sign-in-connect-create")).toHaveCount(0);
  await expect(page.getByTestId("sign-in-connect-existing")).toBeVisible();
  // Following an invite and coming back offers it.
  await followSeededInvite(page);
  await page.reload();
  await page.getByTestId("sign-in-connect-create").click();
}

/** Signs out through the browser's own cookies, without racing a page that is still navigating. */
async function signOut(page: Page): Promise<void> {
  const csrf = (await page.context().cookies()).find((c) => c.name === "csrf_token")?.value;
  const res = await page.request.post("/api/auth/logout", { headers: csrf ? { "X-CSRF-Token": csrf } : {} });
  expect(res.ok(), `sign-out (${res.status()})`).toBe(true);
  await expect.poll(() => currentUser(page)).toBeNull();
}

async function finishSetUp(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: /one quick set-up/i })).toBeVisible({ timeout: 30_000 });
  // A Google or Apple account starts with no display name (identity-flow
  // Phase 2): the name field is required, and this browser holds none.
  const name = page.getByRole("textbox", { name: "Your name" });
  if (!(await name.inputValue())) await name.fill("Oauth Tester");
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("3");
  await page.getByLabel("Day", { exact: true }).fill("9");
  await page.getByLabel("Year", { exact: true }).fill("1988");
  await page.waitForResponse((r) => r.url().endsWith("/api/users/me/onboarding/draft") && r.request().method() === "PUT");
  await page.reload();
  await expect(page.getByLabel("Year", { exact: true }), "the draft survives a reload").toHaveValue("1988", { timeout: 30_000 });
  // Agreeing to the Terms is set-up's own explicit step (launch Phase 14, increment 4).
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  // The set-up was accepted, so the optional photo step follows.
  const skip = page.getByRole("button", { name: "Skip for now" });
  await expect(skip, "the photo step follows an accepted set-up").toBeVisible({ timeout: 30_000 });
  await skip.click();
}

test.describe.configure({ mode: "serial" });

const run = Date.now();
const vouchedGoogle = `oauth-google+${run}@example.test`;
// The vouched Google account's permanent id: the fake provider's default pairs it with the email.
const vouchedGoogleSubject = `google|${vouchedGoogle}`;

test.beforeAll(() => {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
});

test("Google, email vouched for: \"Create a new account\", then set-up, then the account acts", async ({ page }) => {
  await signInWith(page, "Google", vouchedGoogle, "yes");
  await createAtStep(page);
  await page.waitForURL(/\/onboard/, { timeout: 30_000 });
  expect((await currentUser(page))?.["eligibility"]).toBe("unonboarded");
  expect((await patchPronouns(page, "she/her")).code, "nothing writes before set-up").toBe("ONBOARDING_REQUIRED");
  await finishSetUp(page);
  await expect.poll(async () => (await currentUser(page))?.["eligibility"]).toBe("eligible");
  expect((await patchPronouns(page, "she/her")).status, "after set-up a write lands").toBe(200);
});

test("Google, email not vouched for: refused until the emailed link verifies it, then set-up, then acts", async ({ page }) => {
  const email = `oauth-unvouched+${run}@example.test`;
  await signInWith(page, "Google", email, "no");
  await createAtStep(page);
  await page.waitForURL(/\/check-email/, { timeout: 30_000 });
  expect((await currentUser(page))?.["eligibility"]).toBe("unverified");
  expect((await patchPronouns(page, "she/her")).code).toBe("EMAIL_VERIFICATION_REQUIRED");
  const askedAt = new Date();
  await page.getByRole("button", { name: "Send the link again" }).click();
  await expect(page.getByText(/sent\. check your inbox/i)).toBeVisible();
  await page.goto(await waitForEmailLink({ to: email, linkPath: "/verify-email", since: askedAt }));
  await finishSetUp(page);
  await expect.poll(async () => (await currentUser(page))?.["eligibility"]).toBe("eligible");
  expect((await patchPronouns(page, "she/her")).status).toBe(200);
});

test("Apple, email vouched for (Apple's string claim): straight to set-up, then the account acts", async ({ page }) => {
  await signInWith(page, "Apple", `oauth-apple+${run}@example.test`, "yes");
  await createAtStep(page);
  await page.waitForURL(/\/onboard/, { timeout: 30_000 });
  await finishSetUp(page);
  await expect.poll(async () => (await currentUser(page))?.["eligibility"]).toBe("eligible");
  expect((await patchPronouns(page, "he/him")).status).toBe(200);
});

test("an unvouched claim from an unseen Google account, matching an existing account, is refused, naming the way back in", async ({ page }) => {
  const popup = await signInWith(page, "Google", vouchedGoogle, "no", false, `google|someone-else-${run}`);
  // The refusal is a redirect, so it shows in the sign-in window itself.
  await popup.waitForURL(/\/login\?error=unverified_provider_email/, { timeout: 30_000 });
  await expect(popup.getByText(/didn't confirm your email address/i)).toBeVisible();
  expect(await currentUser(page)).toBeNull();
});

test("the connected Google account itself still signs in when the provider reports its email unverified (C6)", async ({ page }) => {
  await signInWith(page, "Google", vouchedGoogle, "no", true, vouchedGoogleSubject);
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(vouchedGoogle);
});

test("\"Last used\" marks the method of the last successful sign-in, and a cancelled attempt changes nothing", async ({ page }) => {
  await signInWith(page, "Google", vouchedGoogle, "yes");
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(vouchedGoogle);
  await signOut(page);
  await page.goto("/login");
  await expect(page.getByTestId("last-used-google")).toBeVisible();
  await expect(page.getByTestId("last-used-apple")).toHaveCount(0);
  // Start an Apple sign-in and close the window without approving. It is closed
  // once Apple's page shows, as a person would: a window closed while it is
  // still being sent on to the provider can leave the close hanging until the
  // test times out (Issue #1647, CI trace: the close never returned).
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: /continue with apple/i }).click();
  const popup = await popupPromise;
  await expect(popup.getByRole("heading", { name: /fake apple/i })).toBeVisible();
  await popup.close();
  await page.reload();
  await expect(page.getByTestId("last-used-google")).toBeVisible();
});

test("a Google account with a different email, connected from Profile, then opens the account", async ({ page }) => {
  // The vouched Google account's own account: a fresh sign-in is its proof (it has no password).
  await signInWith(page, "Google", vouchedGoogle, "yes");
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(vouchedGoogle);
  await page.goto("/profile");
  await page.getByTestId("sign-in-connect-apple").click();
  const hidden = `hidden-${run}@privaterelay.example.test`;
  await approveOnFakeProvider(page, "Apple", hidden, "yes", `apple|relay-${run}`);
  await page.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL(/\/profile/, { timeout: 30_000 });
  await expect(page.getByText(`Connected as ${hidden}`)).toBeVisible({ timeout: 30_000 });
  await signOut(page);
  await signInWith(page, "Apple", hidden, "yes", true, `apple|relay-${run}`);
  await expect.poll(async () => (await currentUser(page))?.["email"], "the same account, not a new one").toBe(vouchedGoogle);
});

test("\"Sign in and connect it\": an unseen Apple account connects through the account's Google sign-in", async ({ page }) => {
  // Started from the Library: connecting returns there.
  await signInWith(page, "Apple", `another-apple-${run}@example.test`, "yes", true, `apple|another-${run}`, "/library");
  await page.waitForURL(/\/sign-in\/connect/, { timeout: 30_000 });
  await page.getByTestId("sign-in-connect-existing").click();
  await page.getByRole("button", { name: /^sign in with google$/i }).click();
  await approveOnFakeProvider(page, "Google", vouchedGoogle, "yes", vouchedGoogleSubject);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByTestId("sign-in-connect-confirm")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("sign-in-connect-confirm-button").click();
  await page.waitForURL((url) => url.pathname === "/library", { timeout: 30_000 });
  await signOut(page);
  await signInWith(page, "Apple", `another-apple-${run}@example.test`, "yes", true, `apple|another-${run}`);
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(vouchedGoogle);
});

test("\"Sign in and connect it\": an unseen Google account connects through another Google account of the same person", async ({ page }) => {
  const second = `second-google-${run}@example.test`;
  await signInWith(page, "Google", second, "yes", true, `google|second-${run}`);
  await page.waitForURL(/\/sign-in\/connect/, { timeout: 30_000 });
  await page.getByTestId("sign-in-connect-existing").click();
  await page.getByRole("button", { name: /sign in with another google account/i }).click();
  await approveOnFakeProvider(page, "Google", vouchedGoogle, "yes", vouchedGoogleSubject);
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByTestId("sign-in-connect-confirm-button").click({ timeout: 30_000 });
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });
  await signOut(page);
  await signInWith(page, "Google", second, "yes", true, `google|second-${run}`);
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(vouchedGoogle);
});

test("\"Sign in and connect it\" with a password: the password sign-in is the proof", async ({ page }) => {
  const subject = `google|password-path-${run}`;
  await signInWith(page, "Google", `password-path-${run}@example.test`, "yes", true, subject);
  await page.waitForURL(/\/sign-in\/connect/, { timeout: 30_000 });
  await page.getByTestId("sign-in-connect-existing").click();
  const choose = page.getByTestId("sign-in-connect-choose");
  await choose.getByLabel("Email").fill(FREE_ACCOUNT.email);
  await choose.getByLabel("Password", { exact: true }).fill(TEST_ACCOUNT_PASSWORD);
  await choose.getByRole("button", { name: /^sign in$/i }).click();
  await expect(page.getByTestId("sign-in-connect-confirm")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel(/your overhype\.me password/i), "a password sign-in already proved it").toHaveCount(0);
  await page.getByTestId("sign-in-connect-confirm-button").click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });
  await signOut(page);
  await signInWith(page, "Google", `password-path-${run}@example.test`, "yes", true, subject);
  await expect.poll(async () => (await currentUser(page))?.["email"]).toBe(FREE_ACCOUNT.email);
});

test("a password sign-in on the sign-in page resumes a waiting connection (the reset detour ends there), and \"Not now\" leaves it", async ({ page }) => {
  await signInWith(page, "Google", `resume-${run}@example.test`, "yes", true, `google|resume-${run}`);
  await page.waitForURL(/\/sign-in\/connect/, { timeout: 30_000 });
  // As after "Forgot password" and its reset: the person signs in on the ordinary sign-in page.
  await submitLoginForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await expect(page.getByTestId("sign-in-connect-confirm")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("sign-in-connect-not-now").click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });
  expect((await page.request.get("/api/auth/pending-identity")).status(), "the waiting sign-in is dropped").toBe(404);
});
