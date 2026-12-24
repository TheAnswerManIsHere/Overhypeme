/**
 * Acceptance tests for "the Verify your email link signs you in"
 * (docs/plans/PLAN_VERIFY_LINK_SIGNS_IN.md, Issue #2104). LOCKED once merged:
 * each test maps to one plan item in .agents/acceptance/verify-link-signs-in.json.
 *
 * They run against the production-mode stack (the `acceptance-auth` job),
 * because its captured mail holds the real links and it serves the fake Google
 * and Apple. That stack allows ten sign-ups an hour, so an email account here is
 * prepared in the stack's own database, exactly as sign-up leaves one: a
 * password, no verified address, a joined invite and the page it signed up
 * from. Its link is never prepared: the
 * product sends it when the account first signs in. A Google or Apple account
 * is made through the product. Each test has its own accounts.
 */
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { type Browser, type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { clickFinishSetUp } from "../helpers/finishSetUp";
import { capturedEmails, mailSinkDir, waitForEmailLink } from "../helpers/mailSink";
import { followSeededInvite } from "../helpers/seedInvite";
import { passingTurnstile } from "../helpers/turnstile";
import { csrfToken, currentUser, signInThroughForm, submitLoginForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";

/** Above the mail worker's poll interval, so a queued message has time to be captured. */
const MAIL_WAIT = { timeout: 45_000, intervals: [1_000] };
/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const SOON = { timeout: 15_000 };

// Independent accounts, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });

let sequence = 0;
function unique(label: string): string {
  sequence += 1;
  return `verify-${label}+${Date.now()}-${process.pid}-${sequence}`;
}
const address = (label: string): string => `${unique(label)}@example.test`;

/** Runs SQL in the stack's database, refusing one not marked as a test database, and returns what it printed. */
function sql(statement: string, values: Record<string, string>): string {
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) throw new Error("E2E_DATABASE_URL is not set: it names the database of the stack under test (see the acceptance shard in build.yml).");
  const vars = Object.entries(values).flatMap(([k, v]) => ["-v", `${k}=${v}`]);
  const guard = `DO $$ BEGIN IF current_setting('overhype.test_database', true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'not a test database'; END IF; END $$;`;
  return execFileSync("psql", [url, "-qAt", "-v", "ON_ERROR_STOP=1", ...vars], { encoding: "utf8", input: `${guard}\n${statement}` }).trim();
}

/**
 * The stored form of TEST_ACCOUNT_PASSWORD, read from a seeded paid account by
 * its name: the specs beside this one change seeded accounts' addresses.
 */
const SEEDED_PASSWORD_HASH = `(SELECT password_hash FROM users WHERE display_name = 'Paid Tester' ORDER BY created_at LIMIT 1)`;

/** An account as an email sign-up leaves it: a password, not verified, not set up. Returns its address. */
function signedUpAccount(label: string, signedUpFrom?: string): string {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  const email = address(label);
  const made = sql(
    `WITH account AS (
       INSERT INTO users (email, password_hash, display_name, first_name, last_name, registered_under_onboarding, signup_return_to)
       VALUES (:'email', ${SEEDED_PASSWORD_HASH}, 'Casey Tester', 'Casey', 'Tester', true, nullif(:'from', ''))
       RETURNING id)
     INSERT INTO seed_invites (token_hash, status, sent_at, joined_at, joined_user_id, expires_at, block_token)
     SELECT :'invite', 'joined', now(), now(), id, now() + interval '30 days', :'block' FROM account
     RETURNING 1;`,
    { email, from: signedUpFrom ?? "", invite: createHash("sha256").update(randomUUID()).digest("hex"), block: randomUUID().replace(/-/g, "") },
  );
  expect(made, "the account was prepared").toBe("1");
  return email;
}

/** Every sign-up link emailed to `to` so far. */
function linksTo(to: string): string[] {
  return [...new Set(capturedEmails(to).flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\?token=[0-9a-f]+/g) ?? []))];
}

/** Waits for the one link emailed to `to` that is not in `known`. */
async function newLinkTo(to: string, known: string[] = []): Promise<string> {
  const fresh = () => linksTo(to).filter((l) => !known.includes(l));
  await expect.poll(() => fresh().length, { message: `a new link emailed to ${to}`, ...MAIL_WAIT }).toBe(1);
  return fresh()[0]!;
}

const checkYourEmail = (page: Page) => page.getByRole("heading", { name: /check your email/i });
const setUp = (page: Page) => page.getByRole("heading", { name: /one quick set-up/i });

/** Signs in with the password, which lands an unverified account on "Check your email", and returns the link that sends. */
async function openCheckYourEmail(page: Page, email: string): Promise<string> {
  await signInThroughForm(page, email, TEST_ACCOUNT_PASSWORD);
  await expect(checkYourEmail(page)).toBeVisible();
  return newLinkTo(email);
}

/**
 * A browser that has never been here: no session, nothing shared with any other.
 * Set-up's human check answers by itself, as in every page here that finishes
 * set-up, so no test waits on Cloudflare's frame (Issue #2238); that set-up
 * asks for it is walkNoCaptcha.spec.ts's to prove.
 */
async function anotherBrowser(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await passingTurnstile(page);
  return page;
}

async function accountId(page: Page): Promise<unknown> {
  const id = (await currentUser(page))?.["id"];
  expect(id, "somebody is signed in").toBeTruthy();
  return id;
}

/** Opens a link and expects to be in set-up, signed in to `email`, having typed and pressed nothing. */
async function openLinkAndExpectSetUp(page: Page, link: string, email: string): Promise<void> {
  await page.goto(link);
  await expect(setUp(page)).toBeVisible(SOON);
  expect(await currentUser(page)).toMatchObject({ email, eligibility: "unonboarded" });
}

/** Opens a link whose address is already verified, in a browser signed in to nobody. */
async function expectAlreadyVerified(page: Page, link: string): Promise<void> {
  await page.goto(link);
  const said = page.getByRole("main");
  await expect(said.getByText(/already verified/i).first()).toBeVisible(SOON);
  expect(await currentUser(page), "the link signed nobody in").toBeNull();
  await said.getByRole("button", { name: /^sign in$/i }).or(said.getByRole("link", { name: /^sign in$/i })).click(SOON);
  await expect(page).toHaveURL(/\/login/, SOON);
}

/** Fills set-up in, finishes it and skips the photo. */
async function finishSetUp(page: Page): Promise<void> {
  await expect(setUp(page)).toBeVisible(SOON);
  const name = page.getByRole("textbox", { name: "Your name" });
  if (!(await name.inputValue())) await name.fill("Casey Tester");
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("6");
  await page.getByLabel("Day", { exact: true }).fill("15");
  await page.getByLabel("Year", { exact: true }).fill("1990");
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
}

/** Signs in with the fake Google or Apple, and resolves once its window has closed and this one has moved on. */
async function signInWith(
  page: Page,
  provider: "Google" | "Apple",
  as: { email: string; subject: string; vouched: "yes" | "no" },
  from?: string,
): Promise<void> {
  await page.goto(from ? `/login?from=${encodeURIComponent(from)}` : "/login");
  const opening = page.waitForEvent("popup");
  await page.getByRole("button", { name: new RegExp(`continue with ${provider}`, "i") }).click();
  const popup = await opening;
  await expect(popup.getByRole("heading", { name: new RegExp(`fake ${provider}`, "i") })).toBeVisible();
  await popup.getByLabel("Email", { exact: true }).fill(as.email);
  await popup.getByLabel("Account id (optional)").fill(as.subject);
  await popup.getByLabel("Provider vouches for the email").selectOption({ label: as.vouched });
  // Listened for before the click: the window can close before the click resolves.
  const closed = popup.waitForEvent("close");
  await popup.getByRole("button", { name: "Approve" }).click().catch((err: unknown) => {
    if (!popup.isClosed()) throw err;
  });
  await closed;
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  await page.waitForLoadState("load");
}

/** Creates an account with a provider that does not vouch for its address, and returns the link that sends. */
async function signUpWith(page: Page, provider: "Google" | "Apple", as: { email: string; subject: string }, from?: string): Promise<string> {
  await followSeededInvite(page);
  await signInWith(page, provider, { ...as, vouched: "no" }, from);
  await page.waitForURL(/\/sign-in\/connect/);
  await page.getByTestId("sign-in-connect-create").click();
  await expect(checkYourEmail(page)).toBeVisible();
  return newLinkTo(as.email);
}

/** Gives an account made with a provider the password a prepared account has, as a person who set both up holds. */
function givePassword(email: string): void {
  const given = sql(
    `UPDATE users SET password_hash = ${SEEDED_PASSWORD_HASH}
      WHERE email = :'email' AND email_verified_at IS NULL RETURNING 1;`,
    { email },
  );
  expect(given, "the unverified account was given a password").toBe("1");
}

// ── PI-1, PI-2: the link signs you in, and the password stays ─────────────

test("the emailed link opens set-up signed in, in a browser that has never been here, and the password chosen at sign-up still signs in to the same account", async ({ page, browser }) => {
  const email = signedUpAccount("fresh");
  const link = await openCheckYourEmail(page, email);
  const id = await accountId(page);
  const elsewhere = await anotherBrowser(browser);
  const later = await anotherBrowser(browser);

  await obligation("PI-1", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, email);
    await expect(elsewhere.locator('input[type="password"]'), "no password is asked for").toHaveCount(0);
  });
  await obligation("PI-2", async () => {
    await signInThroughForm(later, email, TEST_ACCOUNT_PASSWORD);
    await expect(setUp(later)).toBeVisible(SOON);
    expect(await accountId(later)).toBe(id);
  });
});

// ── PI-3: Google and Apple stay connected ─────────────────────────────────

test("an account created with Apple and verified by the link still signs in with Apple", async ({ page, browser }) => {
  const as = { email: address("apple"), subject: unique("apple-id") };
  const link = await signUpWith(page, "Apple", as);
  const id = await accountId(page);
  const elsewhere = await anotherBrowser(browser);
  const later = await anotherBrowser(browser);

  await obligation("PI-3", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, as.email);
    await signInWith(later, "Apple", { ...as, vouched: "no" });
    expect(await accountId(later)).toBe(id);
  });
});

test("a first Google sign-in to an unverified account leaves its password and its Apple sign-in working", async ({ page, browser }) => {
  const apple = { email: address("attach"), subject: unique("apple-id") };
  await signUpWith(page, "Apple", apple);
  givePassword(apple.email);
  const id = await accountId(page);
  const google = await anotherBrowser(browser);
  await signInWith(google, "Google", { email: apple.email, subject: unique("google-id"), vouched: "yes" });
  expect(await accountId(google), "Google opens the account that has its address").toBe(id);

  await obligation("PI-3", async () => {
    const withPassword = await anotherBrowser(browser);
    await submitLoginForm(withPassword, apple.email, TEST_ACCOUNT_PASSWORD);
    await expect(setUp(withPassword)).toBeVisible(SOON);
    expect(await accountId(withPassword)).toBe(id);
    const withApple = await anotherBrowser(browser);
    await signInWith(withApple, "Apple", { ...apple, vouched: "no" });
    expect(await accountId(withApple)).toBe(id);
  });
});

// ── PI-4, PI-5: the window left open ──────────────────────────────────────

test("Check your email says to click the link and that the window can be closed, with no button to press", async ({ page }) => {
  const email = signedUpAccount("waiting");
  await openCheckYourEmail(page, email);

  await obligation("PI-4", async () => {
    await expect(page.getByText(/sent a link/i).first()).toBeVisible(SOON);
    await expect(page.getByText(email).first()).toBeVisible();
    await expect(page.getByText(/click it/i).first()).toBeVisible(SOON);
    await expect(page.getByText(/can close this (window|tab|page)/i).first()).toBeVisible(SOON);
    await expect(page.getByRole("button", { name: /clicked the link/i })).toHaveCount(0);
  });
});

const continueHere = (page: Page) => page.getByRole("button", { name: /continue here/i }).or(page.getByRole("link", { name: /continue here/i }));

/** The window changes with nothing pressed in it, and is still there some seconds later. */
async function expectSaysVerifiedAndStays(waiting: Page): Promise<void> {
  await expect(waiting.getByText(/you(’|'| a)re verified/i).first()).toBeVisible(SOON);
  await expect(continueHere(waiting)).toBeVisible();
  await waiting.waitForTimeout(6_000); // long enough for another check of the server to move it, if one would
  await expect(waiting).toHaveURL(/\/check-email/);
  await expect(continueHere(waiting)).toBeVisible();
}

test("the window left open says verified by itself, stays there, and Continue here goes to set-up", async ({ page, browser }) => {
  const email = signedUpAccount("window");
  const link = await openCheckYourEmail(page, email);
  const elsewhere = await anotherBrowser(browser);

  await obligation("PI-5", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, email);
    await expectSaysVerifiedAndStays(page);
    await continueHere(page).click();
    await expect(setUp(page)).toBeVisible(SOON);
    expect((await currentUser(page))?.["email"]).toBe(email);
  });
});

test("once set-up is finished in another tab, Continue here goes to the page the person signed up from", async ({ page }) => {
  const email = signedUpAccount("finished", "/pricing");
  // The window as sign-up leaves it: its address carries the page signed up from.
  const link = await openCheckYourEmail(page, email);
  await page.goto("/check-email?returnTo=%2Fpricing");
  await expect(checkYourEmail(page)).toBeVisible();
  const tab = await page.context().newPage();
  await passingTurnstile(tab);

  await obligation("PI-5", async () => {
    await openLinkAndExpectSetUp(tab, link, email);
    await finishSetUp(tab);
    await expect(tab).toHaveURL(/\/pricing/, SOON);
    await expectSaysVerifiedAndStays(page);
    await continueHere(page).click();
    await expect(page).toHaveURL(/\/pricing/, SOON);
  });
});

// ── PI-6, PI-7: what a link can no longer do, and whose account it opens ──

test("once a link has verified the address, no sign-up link signs anybody in, and one carries on where they are signed in", async ({ page, browser }) => {
  await passingTurnstile(page);
  const email = signedUpAccount("spent");
  const first = await openCheckYourEmail(page, email);
  await page.getByRole("button", { name: "Send the link again" }).click();
  const second = await newLinkTo(email, [first]);

  await obligation("PI-6", async () => {
    await openLinkAndExpectSetUp(page, first, email);
    await expectAlreadyVerified(await anotherBrowser(browser), first);
    await expectAlreadyVerified(await anotherBrowser(browser), second);
    // Signed in to that account, and part-way through set-up, either carries on.
    await openLinkAndExpectSetUp(page, first, email);
    await openLinkAndExpectSetUp(page, second, email);
    // And once set-up is finished, it goes on to the product, still signed in.
    await finishSetUp(page);
    await page.waitForURL((url) => url.pathname !== "/onboard");
    await page.goto(first);
    await expect(page).not.toHaveURL(/\/(verify-email|onboard|login)/, SOON);
    expect((await currentUser(page))?.["email"]).toBe(email);
  });
});

test("once a Google sign-in has verified the address, the emailed link signs nobody in", async ({ page, browser }) => {
  const email = signedUpAccount("google-first");
  const link = await openCheckYourEmail(page, email);
  const google = await anotherBrowser(browser);
  await signInWith(google, "Google", { email, subject: unique("google-id"), vouched: "yes" });
  expect(await currentUser(google)).toMatchObject({ email, eligibility: "unonboarded" });

  await obligation("PI-6", async () => {
    await expectAlreadyVerified(await anotherBrowser(browser), link);
    await openLinkAndExpectSetUp(google, link, email);
  });
});

test("a link opened in a browser signed in to another account signs in to the link's account, and set-up shows its address", async ({ page, browser }) => {
  const email = signedUpAccount("mine");
  const link = await openCheckYourEmail(page, email);
  const other = signedUpAccount("other");
  const shared = await anotherBrowser(browser);
  await openCheckYourEmail(shared, other);
  expect((await currentUser(shared))?.["email"]).toBe(other);

  await obligation("PI-7", async () => {
    await openLinkAndExpectSetUp(shared, link, email);
    await expect(shared.getByText(email).first()).toBeVisible(SOON);
  });
});

// ── Must not change ───────────────────────────────────────────────────────

/** Opens a link that must do nothing, and expects nobody signed in once the server has answered. */
async function expectNobodySignedIn(page: Page, link: string): Promise<void> {
  const answered = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/verify-email");
  await page.goto(link);
  expect((await answered).ok(), "the link is refused").toBe(false);
  await expect(page).toHaveURL(/\/verify-email/);
  expect(await currentUser(page)).toBeNull();
}

const stillUnverified = (email: string): string =>
  sql(`SELECT email_verified_at IS NULL FROM users WHERE email = :'email';`, { email });

test("a made-up link, an expired one and a suspended account's verify nothing and sign nobody in", async ({ page, browser }) => {
  const email = signedUpAccount("expired");
  const expired = await openCheckYourEmail(page, email);
  const suspendedEmail = signedUpAccount("suspended");
  const suspended = await openCheckYourEmail(await anotherBrowser(browser), suspendedEmail);

  await obligation("MNC-1", async () => {
    const madeUp = new URL(expired);
    madeUp.searchParams.set("token", createHash("sha256").update(randomUUID()).digest("hex"));
    await expectNobodySignedIn(await anotherBrowser(browser), madeUp.href);

    const hash = createHash("sha256").update(new URL(expired).searchParams.get("token")!).digest("hex");
    expect(sql(`UPDATE email_verification_tokens SET expires_at = now() - interval '1 minute' WHERE token_hash = :'hash' RETURNING 1;`, { hash })).toBe("1");
    await expectNobodySignedIn(await anotherBrowser(browser), expired);
    expect(stillUnverified(email)).toBe("t");

    expect(sql(`UPDATE users SET suspended_at = now() WHERE email = :'email' RETURNING 1;`, { email: suspendedEmail })).toBe("1");
    await expectNobodySignedIn(await anotherBrowser(browser), suspended);
    expect(stillUnverified(suspendedEmail)).toBe("t");
  });
});

test("a password reset replaces the password, signs other browsers out, and ends an Apple sign-in connected before the address was verified", async ({ page, browser }) => {
  const apple = { email: address("reset"), subject: unique("apple-id") };
  await signUpWith(page, "Apple", apple);
  givePassword(apple.email);
  const id = await accountId(page);
  const newPassword = "acceptance-new-password-1";

  await obligation("MNC-3", async () => {
    const owner = await anotherBrowser(browser);
    const askedAt = new Date();
    await owner.goto("/forgot-password");
    await owner.getByPlaceholder("your@email.com").fill(apple.email);
    await owner.getByRole("button", { name: /send reset link/i }).click();
    await owner.goto(await waitForEmailLink({ to: apple.email, linkPath: "/reset-password", since: askedAt }));
    await owner.getByPlaceholder("Min 8 characters").fill(newPassword);
    await owner.getByPlaceholder("Repeat your new password").fill(newPassword);
    await owner.locator('button[type="submit"]').click();
    await owner.waitForURL(/\/login/);

    expect(await currentUser(page), "the browser signed in before the reset is signed out").toBeNull();
    await submitLoginForm(owner, apple.email, TEST_ACCOUNT_PASSWORD);
    await expect(owner.getByText(/invalid email or password/i)).toBeVisible();
    await signInThroughForm(owner, apple.email, newPassword);
    expect(await accountId(owner)).toBe(id);
    const withApple = await anotherBrowser(browser);
    await signInWith(withApple, "Apple", { ...apple, vouched: "no" });
    expect(await currentUser(withApple), "Apple no longer opens the account").toBeNull();
  });
});

test("an account whose address is not verified still cannot act", async ({ page }) => {
  const email = signedUpAccount("gate");
  await openCheckYourEmail(page, email);

  await obligation("MNC-4", async () => {
    const refused = await page.request.patch("/api/users/me", {
      headers: { "X-CSRF-Token": await csrfToken(page), Origin: new URL(page.url()).origin },
      data: { pronouns: "she/her" },
    });
    expect(refused.status()).toBe(403);
    expect(((await refused.json()) as { code?: string }).code).toBe("EMAIL_VERIFICATION_REQUIRED");
  });
});

test("set-up returns to the page an email sign-up came from, in another browser and after reopening the link", async ({ page, browser }) => {
  const email = signedUpAccount("return", "/pricing");
  const link = await openCheckYourEmail(page, email);
  const elsewhere = await anotherBrowser(browser);

  await obligation("MNC-5", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, email);
    await openLinkAndExpectSetUp(elsewhere, link, email);
    await finishSetUp(elsewhere);
    await expect(elsewhere).toHaveURL(/\/pricing/, SOON);
  });
});

test("an account created with Google and verified by the link still signs in with Google, and set-up returns to the page it signed up from, in another browser and after reopening the link", async ({ page, browser }) => {
  const as = { email: address("google"), subject: unique("google-id") };
  const link = await signUpWith(page, "Google", as, "/pricing");
  const id = await accountId(page);
  const elsewhere = await anotherBrowser(browser);
  const later = await anotherBrowser(browser);

  await obligation("PI-3", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, as.email);
    await signInWith(later, "Google", { ...as, vouched: "no" });
    expect(await accountId(later)).toBe(id);
  });
  await obligation("MNC-5", async () => {
    await openLinkAndExpectSetUp(elsewhere, link, as.email);
    await finishSetUp(elsewhere);
    await expect(elsewhere).toHaveURL(/\/pricing/, SOON);
  });
});

test("Send the link again sends another link, and Sign out signs out", async ({ page }) => {
  const email = signedUpAccount("again");
  const first = await openCheckYourEmail(page, email);

  await obligation("MNC-6", async () => {
    await page.getByRole("button", { name: "Send the link again" }).click();
    await expect(page.getByText(/sent\. check your inbox/i)).toBeVisible();
    const again = await newLinkTo(email, [first]);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect.poll(() => currentUser(page)).toBeNull();
    // The link sent again is a working one: it signs this signed-out browser back in.
    await openLinkAndExpectSetUp(page, again, email);
  });
});
