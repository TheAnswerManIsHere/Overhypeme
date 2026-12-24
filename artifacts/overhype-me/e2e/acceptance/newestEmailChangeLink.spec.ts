/**
 * Acceptance tests for a new email-change request ending the earlier links
 * (docs/plans/PLAN_NEWEST_EMAIL_CHANGE_LINK.md, Issue #2089). LOCKED once
 * merged: each test maps to one plan item in
 * .agents/acceptance/newest-email-change-link.json, which also maps the items
 * the cancel feature's locked tests already prove.
 *
 * They run against the production-mode stack (the `acceptance-auth` job),
 * because its captured mail holds the real links. That stack allows ten
 * sign-ups an hour, so each test signs in as its own seeded account instead. A
 * test that opens a working link changes that account's address for good, so no
 * two tests share one and a second run needs a freshly seeded database.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { type Page } from "@playwright/test";
import { accountCopy } from "../../../api-server/scripts/e2e-test-accounts.mjs";
import definitions from "../../../api-server/scripts/e2e-test-accounts.json" with { type: "json" };
import { expect, obligation, test } from "./fixture";
import { capturedEmails, mailSinkDir } from "../helpers/mailSink";
import { signInThroughForm } from "../helpers/testAccounts";

/** Above the mail worker's poll interval, so a queued message has time to be captured. */
const MAIL_WAIT = { timeout: 45_000, intervals: [1_000] };
/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const SOON = { timeout: 10_000 };

// One account per test, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });

const free = (copy: number): string => accountCopy(definitions.free, copy).email;
const paid = (copy: number): string => accountCopy(definitions.paid, copy).email;

let sequence = 0;
function address(label: string): string {
  sequence += 1;
  return `newest-${label}+${Date.now()}-${process.pid}-${sequence}@example.test`;
}

const currentAddress = (page: Page) => page.getByTestId("profile-email-current");
const notice = (page: Page) => page.getByTestId("profile-email-pending");

/** Signs in through the real form, which is fresh proof of who is asking, and opens Profile. */
async function signInAs(page: Page, email: string): Promise<void> {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  await signInThroughForm(page, email, definitions.password);
  await openProfile(page);
  await expect(currentAddress(page)).toHaveText(email);
}

async function openProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await expect(currentAddress(page)).toBeVisible();
}

/** Asks for a change and waits for the server to accept it: for a repeated address the notice alone proves nothing. */
async function requestChange(page: Page, to: string): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === "/api/users/me");
  await page.getByLabel("Change your email").fill(to);
  await page.getByTestId("profile-email-save").click();
  expect((await saved).status(), "the request is accepted").toBe(200);
  await expect(notice(page)).toContainText(to);
}

/** Waits for the one link emailed to `to` that is not in `known`. */
async function newLinkTo(to: string, known: string[] = []): Promise<string> {
  const fresh = () =>
    [...new Set(capturedEmails(to).flatMap((m) => m.text.match(/https?:\/\/\S+\/verify-email\?token=[0-9a-f]+/g) ?? []))].filter((l) => !known.includes(l));
  await expect.poll(() => fresh().length, { message: `a new link emailed to ${to}`, ...MAIL_WAIT }).toBe(1);
  return fresh()[0]!;
}

async function resend(page: Page): Promise<void> {
  await notice(page).getByRole("button", { name: "Resend" }).click();
}

/** The link is refused, the address is as it was, and the change to `waiting` is still waiting. */
async function expectRefused(page: Page, link: string, still: { address: string; waiting: string }): Promise<void> {
  await page.goto(link);
  await expect(page.getByText(/invalid or has expired/i)).toBeVisible(SOON);
  await openProfile(page);
  await expect(currentAddress(page)).toHaveText(still.address);
  await expect(notice(page)).toContainText(still.waiting);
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

/** Makes a link as old as if it had been sent `minutes` earlier, in the stack's marked test database. */
function age(link: string, minutes: number): void {
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) throw new Error("E2E_DATABASE_URL is not set: it names the database of the stack under test (see the acceptance shard in build.yml).");
  const hash = createHash("sha256").update(new URL(link).searchParams.get("token")!).digest("hex");
  const aged = execFileSync("psql", [url, "-qAt", "-v", "ON_ERROR_STOP=1", "-v", `hash=${hash}`, "-v", `minutes=${minutes}`], {
    encoding: "utf8",
    input: `UPDATE email_verification_tokens
               SET expires_at = expires_at - make_interval(mins => :minutes)
             WHERE token_hash = :'hash' AND current_setting('overhype.test_database', true) = 'yes'
            RETURNING 1;`,
  });
  expect(aged.trim(), "the link was aged, on a database marked as a test one").toBe("1");
}

test("asking for a second address ends every link from the first request, and the second request's link works", async ({ page }) => {
  const email = free(0);
  await signInAs(page, email);
  const first = address("first");
  const second = address("second");
  await requestChange(page, first);
  const original = await newLinkTo(first);
  await resend(page);
  const resent = await newLinkTo(first, [original]);
  await requestChange(page, second);
  const newest = await newLinkTo(second);

  await obligation("PI-1", async () => {
    await expectRefused(page, original, { address: email, waiting: second });
    await expectRefused(page, resent, { address: email, waiting: second });
    await openLinkAndExpectChange(page, newest, second);
  });
});

test("asking again for the same address ends the earlier link, and the newest one works", async ({ page }) => {
  const email = free(1);
  await signInAs(page, email);
  const to = address("same");
  await requestChange(page, to);
  const earlier = await newLinkTo(to);
  await requestChange(page, to);
  const newest = await newLinkTo(to, [earlier]);

  await obligation("PI-2", async () => {
    await expectRefused(page, earlier, { address: email, waiting: to });
    await openLinkAndExpectChange(page, newest, to);
  });
});

test("Resend sends another link and the one before it still works", async ({ page }) => {
  await signInAs(page, free(2));
  const to = address("resend");
  await requestChange(page, to);
  const original = await newLinkTo(to);

  await obligation("MNC-1", async () => {
    await resend(page);
    await newLinkTo(to, [original]);
    await openLinkAndExpectChange(page, original, to);
  });
});

test("a change link works for 24 hours and not after", async ({ page }) => {
  await signInAs(page, free(3));
  const to = address("day");
  await requestChange(page, to);
  const tooOld = await newLinkTo(to);
  await resend(page);
  const inTime = await newLinkTo(to, [tooOld]);

  await obligation("MNC-2", async () => {
    // Both were issued by the product moments ago; only their age is moved.
    age(tooOld, 24 * 60);
    age(inTime, 24 * 60 - 5);
    await page.goto(tooOld);
    await expect(page.getByText(/link has expired/i)).toBeVisible(SOON);
    await openLinkAndExpectChange(page, inTime, to);
  });
});

test("signing in with an email and password opens that account", async ({ page }) => {
  await obligation("MNC-5", async () => {
    const email = paid(0);
    await page.goto("/profile");
    // The signed-out page is up before it is said to show no address.
    await expect(page.getByText("Sign up or sign in").filter({ visible: true }).first()).toBeVisible();
    await expect(currentAddress(page)).toHaveCount(0);
    await signInAs(page, email);
  });
});
