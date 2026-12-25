/**
 * Acceptance tests for cancelling a pending email change
 * (docs/plans/PLAN_CANCEL_EMAIL_CHANGE.md, Issue #2083). LOCKED once merged:
 * each test maps to one plan item in .agents/acceptance/cancel-email-change.json.
 *
 * They run against the production-mode stack (the `acceptance-auth` job),
 * because its captured mail holds the real links. Each test has its own member,
 * so none shares an address, a pending change or a request allowance. One test
 * is about signing up, and does it through the real form; the others' members
 * are prepared in the stack's own database, as set-up leaves them, and sign in
 * through the real form.
 */
import { execFileSync } from "node:child_process";
import { type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { clickFinishSetUp } from "../helpers/finishSetUp";
import { capturedEmails, mailSinkDir, waitForEmailLink } from "../helpers/mailSink";
import { followSeededInvite } from "../helpers/seedInvite";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { passingTurnstile } from "../helpers/turnstile";
import { makeAccount, sqlOn } from "./walkRemovalsKit";

/** Above the mail worker's poll interval, so a queued message has time to be captured. */
const MAIL_WAIT = { timeout: 45_000, intervals: [1_000] };
/** Shorter than the test's own limit, so an unbuilt control fails inside its obligation step. */
const SOON = { timeout: 10_000 };

const HOUR = 60 * 60 * 1_000;

// Independent members, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });

let sequence = 0;
function address(label: string): string {
  sequence += 1;
  return `cancel-${label}+${Date.now()}-${process.pid}-${sequence}@example.test`;
}

function databaseUrl(): string {
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) throw new Error("E2E_DATABASE_URL is not set: it names the database of the stack under test (see the acceptance shard in build.yml).");
  return url;
}
const sql = sqlOn(databaseUrl);

/** A member who has finished signing up, just signed in through the real form, on Profile. */
async function newMember(page: Page): Promise<string> {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  const { email } = makeAccount(sql, "free");
  await signInThroughForm(page, email, TEST_ACCOUNT_PASSWORD);
  await openProfile(page);
  await expect(currentAddress(page)).toHaveText(email);
  return email;
}

/** Signs up a member through the real form and the emailed link, finishes set-up, and opens Profile. */
async function signUpMember(page: Page): Promise<string> {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  const email = address("member");
  // Set-up's human check answers by itself, so this never waits on Cloudflare's frame (Issue #2238).
  await passingTurnstile(page);
  await followSeededInvite(page);
  const registeredAt = new Date();
  await page.goto("/login");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder(/How facts will address you/).fill("Casey Tester");
  await page.getByPlaceholder("First").fill("Casey");
  await page.getByPlaceholder("Last").fill("Tester");
  await page.getByPlaceholder("Min 8 characters").fill(TEST_ACCOUNT_PASSWORD);
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByRole("heading", { name: "CHECK YOUR EMAIL" })).toBeVisible();

  await page.goto(await waitForEmailLink({ to: email, linkPath: "/verify-email", since: registeredAt }));
  await expect(page.getByRole("heading", { name: /one quick set-up/i })).toBeVisible();
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("6");
  await page.getByLabel("Day", { exact: true }).fill("15");
  await page.getByLabel("Year", { exact: true }).fill("1990");
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await openProfile(page);
  await expect(currentAddress(page)).toHaveText(email);
  return email;
}

async function openProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await expect(currentAddress(page)).toBeVisible();
}

const card = (page: Page) => page.getByTestId("profile-email-address");
const currentAddress = (page: Page) => page.getByTestId("profile-email-current");
const notice = (page: Page) => page.getByTestId("profile-email-pending");
const cancelChange = (page: Page) => notice(page).getByRole("button", { name: "Cancel change" });

/**
 * Moves this browser's own sign-in back an hour in the stack's database, so the
 * server itself no longer takes it as proof of who is asking. They stay signed in.
 */
async function makeSignInOld(page: Page): Promise<void> {
  const url = databaseUrl();
  const sid = (await page.context().cookies()).find((c) => c.name === "sid")?.value;
  if (!sid) throw new Error("this browser holds no session to age");
  const aged = execFileSync("psql", [url, "-qAt", "-v", "ON_ERROR_STOP=1", "-v", `sid=${sid}`], {
    encoding: "utf8",
    input: `UPDATE sessions
               SET sess = jsonb_set(sess, '{signedInAt}', to_jsonb((sess ->> 'signedInAt')::bigint - 3600000)) - 'passwordConfirmedAt'
             WHERE sid = :'sid' AND current_setting('overhype.test_database', true) = 'yes'
            RETURNING 1;`,
  });
  expect(aged.trim(), "this browser's session was aged, on a database marked as a test one").toBe("1");
}

/** Types the address and presses Send link; the caller says what should follow. */
async function submitChange(page: Page, to: string): Promise<void> {
  await page.getByLabel("Change your email").fill(to);
  await page.getByTestId("profile-email-save").click();
}

/** Asks for a change on this just-signed-in session and waits for the notice to name the address. */
async function requestChange(page: Page, to: string): Promise<void> {
  await submitChange(page, to);
  await expect(notice(page)).toContainText(to);
}

/** Every distinct email-change link captured for `to`, once at least `count` are there. */
async function linksTo(to: string, count: number): Promise<string[]> {
  const read = () => [...new Set(capturedEmails(to).flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\?token=[0-9a-f]+/g) ?? []))];
  await expect.poll(() => read().length, { message: `${count} link(s) emailed to ${to}`, ...MAIL_WAIT }).toBeGreaterThanOrEqual(count);
  return read();
}

/** One press, and the agreed answer: the notice gone, the address kept, the exact words. */
async function cancelAndConfirm(page: Page, email: string): Promise<void> {
  await expect(cancelChange(page)).toBeVisible(SOON);
  await cancelChange(page).click();
  await expect(card(page).getByText(`Email change cancelled. Your email is still ${email}.`, { exact: true })).toBeVisible(SOON);
  await expect(notice(page)).toHaveCount(0);
  await expect(currentAddress(page)).toHaveText(email);
}

/** Opens a link and waits until the change it carries is the account's address. */
async function openLinkAndExpectChange(page: Page, link: string, to: string): Promise<void> {
  const verified = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/verify-email");
  await page.goto(link);
  expect((await verified).status(), "the link is accepted").toBe(200);
  // The app goes on to Profile by itself; navigating there too would race it.
  await page.waitForURL((url) => url.pathname === "/profile");
  await expect(currentAddress(page)).toHaveText(to);
  await expect(notice(page)).toHaveCount(0);
}

test("one press of Cancel change removes the notice, keeps the address and says so", async ({ page }) => {
  const email = await newMember(page);
  await requestChange(page, address("new"));
  await expect(notice(page).getByRole("button", { name: "Resend" })).toBeVisible();
  // Too old to ask for a change, and still enough to cancel one.
  await makeSignInOld(page);

  await obligation("PI-1", async () => {
    await cancelAndConfirm(page, email);
    // Nothing else was asked for: no password, sign-in or "are you sure?".
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.reload();
    await expect(currentAddress(page)).toHaveText(email);
    await expect(notice(page)).toHaveCount(0);
  });
});

test("after a cancellation every email-change link already sent is refused, to any address and resent ones included", async ({ page }) => {
  const email = await newMember(page);
  const first = address("first");
  const second = address("second");
  await requestChange(page, first);
  await linksTo(first, 1);
  await requestChange(page, second);
  await linksTo(second, 1);
  await notice(page).getByRole("button", { name: "Resend" }).click();
  const links = [...(await linksTo(first, 1)), ...(await linksTo(second, 2))];
  expect(links, "one link to the first address, two to the second").toHaveLength(3);

  await obligation("PI-2", async () => {
    await cancelAndConfirm(page, email);
    for (const link of links) {
      await page.goto(link);
      await expect(page.getByText(/invalid or has expired/i)).toBeVisible(SOON);
    }
    await openProfile(page);
    await expect(currentAddress(page)).toHaveText(email);
    await expect(notice(page)).toHaveCount(0);
  });
});

test("cancelling after the link was opened shows the new address and never claims a cancellation", async ({ page, context }) => {
  await newMember(page);
  const to = address("new");
  await requestChange(page, to);
  const [link] = await linksTo(to, 1);

  const other = await context.newPage();
  await openLinkAndExpectChange(other, link!, to);
  await expect(notice(page), "the first tab still shows the notice").toBeVisible();

  await obligation("PI-3", async () => {
    await expect(cancelChange(page)).toBeVisible(SOON);
    const claimed = page.getByText(/email change cancelled/i);
    await cancelChange(page).click();
    await expect(currentAddress(page)).toHaveText(to, SOON);
    await expect(notice(page)).toHaveCount(0);
    await expect(claimed).toHaveCount(0);
  });
});

test("asking for a change needs proof, emails both addresses, and the link changes the address", async ({ page }) => {
  const email = await newMember(page);
  const to = address("new");
  await makeSignInOld(page);
  // The card is told the sign-in still counts, so it sends the change with no
  // proof and only the server's own refusal can make it ask.
  await page.route(/\/api\/users\/me\/email-change$/, (r) =>
    r.fulfill({ json: { confirmedUntil: new Date(Date.now() + 8 * 60_000).toISOString(), hasPassword: true, providers: [] } }));

  await obligation("MNC-1", async () => {
    const unproven = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === "/api/users/me");
    await submitChange(page, to);
    const refusal = await unproven;
    expect(refusal.request().postDataJSON(), "sent with no proof").toEqual({ email: to });
    expect(refusal.status(), "refused by the server").toBe(401);
    expect((await refusal.json()).code).toBe("REAUTH_REQUIRED");
    await expect(page.getByTestId("profile-email-confirm")).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await page.getByTestId("profile-email-password").fill("not-the-password");
    await page.getByTestId("profile-email-confirm-password").click();
    await expect(page.getByText("That password is not right.")).toBeVisible();
    await page.getByTestId("profile-email-password").fill(TEST_ACCOUNT_PASSWORD);
    await page.getByTestId("profile-email-confirm-password").click();
    await expect(notice(page)).toContainText(to);

    const [link] = await linksTo(to, 1);
    await expect
      .poll(() => capturedEmails(email).filter((m) => m.text.includes(to)).length, { message: "the current address is told", ...MAIL_WAIT })
      .toBe(1);
    await openLinkAndExpectChange(page, link!, to);
  });
});

test("Resend sends another link that works", async ({ page }) => {
  await newMember(page);
  const to = address("new");
  await requestChange(page, to);
  const [original] = await linksTo(to, 1);

  await obligation("MNC-2", async () => {
    await notice(page).getByRole("button", { name: "Resend" }).click();
    const resent = (await linksTo(to, 2)).filter((l) => l !== original);
    expect(resent, "a new link, not the first one again").toHaveLength(1);
    await openLinkAndExpectChange(page, resent[0]!, to);
  });
});

test("a sixth change request within the hour is refused", async ({ page }) => {
  const email = await newMember(page);
  /** Moves this member's own count of requests back, in the stack's marked test database. */
  const minutesPass = (minutes: number): void => {
    const moved = sql(
      `UPDATE rate_limit_counters SET expires_at = expires_at - make_interval(mins => :'minutes'::int)
        WHERE key_raw LIKE 'rl|users.email-change|%' || (SELECT id FROM users WHERE email = :'email') || '%' RETURNING 1;`,
      { minutes: String(minutes), email },
    );
    expect(moved, "this member's one count was moved").toBe("1");
  };

  await obligation("MNC-3", async () => {
    const answer = () => page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === "/api/users/me");
    const asked = Date.now();
    await requestChange(page, address("request1"));
    const taken = Date.now();
    for (let i = 2; i <= 5; i++) await requestChange(page, address(`request${i}`));
    const sixth = answer();
    const pressed = Date.now();
    await submitChange(page, address("sixth"));
    const refusal = await sixth;
    await expect(page.getByText(/too many email change requests/i)).toBeVisible();
    // An hour from the first of them, by the server's own word: it says how many seconds are left, rounded up.
    const left = Number((await refusal.allHeaders())["retry-after"]) * 1_000;
    expect(Date.now() + left, "the hour is not shorter").toBeGreaterThanOrEqual(asked + HOUR);
    expect(pressed + left, "nor longer").toBeLessThanOrEqual(taken + HOUR + 1_000);
    // And it does as it says: still refused close to the end, and allowed once it is over.
    minutesPass(55);
    const early = answer();
    await submitChange(page, address("early"));
    expect((await early).status(), "55 minutes on").toBe(429);
    minutesPass(5);
    await requestChange(page, address("later"));
  });
});

test("a sign-up verification link still verifies the new account", async ({ page }) => {
  await obligation("MNC-4", async () => {
    const email = await signUpMember(page);
    await expect(currentAddress(page)).toHaveText(email);
    await expect(card(page).getByText("Verified", { exact: true })).toBeVisible();
  });
});

test("cancelling sends no email to either address", async ({ page }) => {
  const email = await newMember(page);
  const to = address("new");
  await requestChange(page, to);
  await linksTo(to, 1);
  const about = (needle: string) => capturedEmails(email).filter((m) => m.text.includes(needle)).length;
  await expect.poll(() => about(to), { message: "the current address is told of the request", ...MAIL_WAIT }).toBe(1);
  const before = { current: capturedEmails(email).length, proposed: capturedEmails(to).length };

  await obligation("MNC-5", async () => {
    await cancelAndConfirm(page, email);
    // A later request marks time: once its mail to the current address is
    // captured, anything the cancellation queued before it has had its turn.
    const later = address("later");
    await requestChange(page, later);
    await linksTo(later, 1);
    await expect.poll(() => about(later), MAIL_WAIT).toBe(1);
    expect(capturedEmails(email).length, "only the later request's notice was added").toBe(before.current + 1);
    expect(capturedEmails(to).length, "nothing more to the cancelled address").toBe(before.proposed);
  });
});

test("cancelling neither uses nor restores a change request", async ({ page }) => {
  const email = await newMember(page);
  await requestChange(page, address("request1"));
  await requestChange(page, address("request2"));

  await obligation("MNC-6", async () => {
    await cancelAndConfirm(page, email);
    for (let i = 3; i <= 5; i++) await requestChange(page, address(`request${i}`));
    await submitChange(page, address("sixth"));
    await expect(page.getByText(/too many email change requests/i)).toBeVisible();
  });
});
