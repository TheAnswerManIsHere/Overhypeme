/**
 * Acceptance tests for increment 1 of "Two removals from David's walk"
 * (docs/plans/PLAN_WALK_REMOVALS.md, W32, Issue #1566): nobody who has finished
 * signing up meets a CAPTCHA. LOCKED once merged: each test maps to one plan
 * item in .agents/acceptance/walk-removals.json.
 *
 * They run against the production-mode stack (the `acceptance-auth` job),
 * because that server really asks for the CAPTCHA: a request without a token
 * is refused there, where the dev server lets it through. Each test has its own
 * accounts and fact, prepared in the stack's own database as set-up leaves them.
 * Contact support and legal reports each take five an hour from one address, so
 * this file sends three of each.
 */
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { seedIdentity } from "../helpers/identity";
import { csrfToken, currentUser, signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { passingTurnstile } from "../helpers/turnstile";
import { type Account, makeAccount, makeFact, type Standing, sqlOn } from "./walkRemovalsKit";

/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const expect = baseExpect.configure({ timeout: 10_000 });

// Independent accounts and facts, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });

const sql = sqlOn(() => {
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) throw new Error("E2E_DATABASE_URL is not set: it names the database of the stack under test (see the acceptance shard in build.yml).");
  return url;
});
const fact = (): string => makeFact(sql);

async function signedIn(page: Page, standing: Standing): Promise<Account> {
  const who = makeAccount(sql, standing);
  await signInThroughForm(page, who.email, TEST_ACCOUNT_PASSWORD);
  expect((await currentUser(page))?.["onboardingCompleted"] ?? false, "the server knows whether set-up is finished").toBe(standing !== "unfinished");
  return who;
}

/** Cloudflare's box, wherever a form shows it. */
const challenge = (at: Page | Locator): Locator => at.getByTestId("turnstile-widget");
/** Nothing on the page asks for a CAPTCHA or mentions one. */
async function expectNoCaptcha(page: Page): Promise<void> {
  await expect(challenge(page)).toHaveCount(0);
  await expect(page.getByRole("main").getByText(/captcha|complete the challenge/i)).toHaveCount(0);
}

/** A request from this browser, signed in or not, with the header a signed-in form sends. */
const post = async (page: Page, url: string, data: Record<string, unknown>) => {
  const signedIn = (await page.context().cookies()).some((c) => c.name === "csrf_token");
  return page.request.post(url, { data, headers: signedIn ? { "X-CSRF-Token": await csrfToken(page) } : {} });
};

// ── Comments ─────────────────────────────────────────────────────────

for (const standing of ["free", "legendary"] as const) {
  test(`a ${standing} member posts a comment with no CAPTCHA and no word about one`, async ({ page }) => {
    const factId = fact();
    await signedIn(page, standing);
    await page.goto(`/facts/${factId}`);
    const box = page.getByPlaceholder("Smack some knowledge on us...");
    await expect(box).toBeVisible();
    await box.fill("Can confirm. I was the moon.");
    await obligation("PI-1", async () => {
      await expectNoCaptcha(page);
      await page.getByRole("button", { name: /^post comment$/i }).click();
      await expect(page.getByText("Comment Received")).toBeVisible();
      await expectNoCaptcha(page);
    });
    expect(sql(`SELECT count(*) FROM comments WHERE fact_id = :'f'::int;`, { f: factId }), "the comment arrived").toBe("1");
  });
}

test("comments still need a finished account, stay within 5 in 10 minutes and 30 a day, and a new member's first ones are reviewed", async ({ browser }) => {
  const factId = fact();
  const comments = `/api/facts/${factId}/comments`;
  const say = async (page: Page) => post(page, comments, { text: "Can confirm. I was the moon.", captchaToken: "" });
  await obligation("MNC-3", async () => {
    const unfinished = await (await browser.newContext()).newPage();
    await signedIn(unfinished, "unfinished");
    expect((await say(unfinished)).status(), "an account that has not finished signing up").toBe(403);

    // Legendary, which is asked for no CAPTCHA before this change or after it.
    const member = await (await browser.newContext()).newPage();
    const { id } = await signedIn(member, "legendary");
    for (let n = 1; n <= 5; n++) {
      const said = await say(member);
      expect(said.status(), `comment ${n}`).toBe(201);
      if (n === 1) expect(await said.json(), "a new member's comment waits for review").toMatchObject({ status: "held", pending: true });
    }
    const visitor = await (await browser.newContext()).newPage();
    expect(((await (await visitor.request.get(comments)).json()) as { total: number }).total, "nobody else sees them yet").toBe(0);
    expect((await say(member)).status(), "the sixth in ten minutes").toBe(429);

    // Ten minutes later, on a day that already has thirty.
    sql(`UPDATE rate_limit_counters SET expires_at = now() - interval '1 second' WHERE key_raw LIKE 'rl|comments-10m|%' || :'id' || '%';
         UPDATE rate_limit_counters SET count = 29 WHERE key_raw LIKE 'rl|comments-24h|%' || :'id' || '%';`, { id });
    expect((await say(member)).status(), "the thirtieth in a day").toBe(201);
    expect((await say(member)).status(), "the thirty-first in a day").toBe(429);
  });
});

// ── Contact support and legal reports ────────────────────────────────

async function fillSupport(page: Page, email: string): Promise<void> {
  await page.goto("/support");
  await page.getByLabel("Your email").fill(email);
  await page.getByLabel("What's it about?").selectOption({ index: 1 });
  await page.getByLabel("Message").fill("The moon is parked across two spaces again, please advise.");
}

/** A legal report about a fact: the shortest of the three legal forms. */
async function fillLegalReport(page: Page, factId: string): Promise<void> {
  await page.goto("/report");
  await page.getByLabel("Link to what you're reporting").fill(`${new URL(page.url()).origin}/facts/${factId}`);
  await page.getByRole("radio", { name: "Involves a minor" }).check();
  await page.getByRole("checkbox", { name: /good faith/i }).check();
}

test("a member sends Contact support a message with no CAPTCHA", async ({ page }) => {
  const { email } = await signedIn(page, "free");
  await fillSupport(page, email);
  // The form refuses anything sent faster than a person types.
  await page.waitForTimeout(3_000);
  await obligation("PI-2", async () => {
    await expectNoCaptcha(page);
    await page.getByRole("button", { name: /send message/i }).click();
    await expect(page.getByText("We got your message.")).toBeVisible();
  });
});

test("a member files a legal report with no CAPTCHA", async ({ page }) => {
  const factId = fact();
  await signedIn(page, "free");
  await fillLegalReport(page, factId);
  await obligation("PI-2", async () => {
    await expectNoCaptcha(page);
    await page.getByTestId("report-submit").click();
    await expect(page.getByTestId("report-done")).toBeVisible();
  });
});

for (const who of ["a signed-out visitor", "an account that has not finished signing up"] as const) {
  test(`${who} still meets the CAPTCHA on Contact support and legal reports`, async ({ page }) => {
    const factId = fact();
    const email = who === "a signed-out visitor" ? `walk-visitor+${randomUUID()}@example.test` : (await signedIn(page, "unfinished")).email;
    if (who === "a signed-out visitor") await page.goto("/");
    // Asked of the server itself, so a form that only looks right cannot pass.
    await obligation("MNC-2", async () => {
      const support = await post(page, "/api/support/contact", { email, category: "account", message: "The moon is parked across two spaces again.", hpField: "" });
      expect(await support.json()).toMatchObject({ code: "CAPTCHA_FAILED" });
      const legal = await post(page, "/api/reports/legal", { kind: "fact", key: factId, category: "minor", goodFaith: true });
      expect(await legal.json()).toMatchObject({ code: "CAPTCHA_FAILED" });
      if (who === "a signed-out visitor") {
        await fillSupport(page, email);
        await expect(challenge(page)).toHaveCount(1);
        await fillLegalReport(page, factId);
        await expect(challenge(page)).toHaveCount(1);
      }
    });
  });
}

test("a signed-out visitor still meets the CAPTCHA when sending a share by email", async ({ page }) => {
  const factId = fact();
  await seedIdentity(page);
  await page.goto(`/facts/${factId}`);
  await page.getByRole("button", { name: /^share$/i }).first().click();
  await page.getByPlaceholder("e.g. David, Raena, Sam…").fill("Sam");
  await page.getByRole("button", { name: "she/her" }).click();
  await page.getByRole("button", { name: /^next/i }).click();
  const byEmail = page.getByTestId("share-modal-email");
  const to = `walk-friend+${randomUUID()}@example.test`;
  await byEmail.getByLabel("Their email address").fill(to);
  await obligation("MNC-2", async () => {
    await expect(challenge(byEmail)).toHaveCount(1);
    const sent = await post(page, "/api/share/invite", { recipientEmail: to, recipientName: "Sam", shareUrl: `${new URL(page.url()).origin}/facts/${factId}` });
    expect(await sent.json()).toMatchObject({ code: "CAPTCHA_FAILED" });
  });
});

// ── Sign-up and Pricing ──────────────────────────────────────────────

test("finishing sign-up still asks for the CAPTCHA, and the server refuses it without one", async ({ page }) => {
  await passingTurnstile(page);
  const { email } = await signedIn(page, "unfinished");
  await page.goto("/onboard");
  await obligation("MNC-1", async () => {
    await expect(challenge(page)).toHaveCount(1);
    // The member's own form, sent with its token taken out.
    await page.route("**/api/users/me/onboarding", async (route) => {
      const { captchaToken, ...body } = route.request().postDataJSON() as Record<string, unknown>;
      expect(captchaToken, "the form sends the CAPTCHA's answer").toBeTruthy();
      await route.continue({ postData: JSON.stringify(body) });
    }, { times: 1 });
    await page.getByRole("button", { name: "they/them" }).click();
    await page.getByLabel("Month", { exact: true }).fill("6");
    await page.getByLabel("Day", { exact: true }).fill("15");
    await page.getByLabel("Year", { exact: true }).fill("1990");
    await page.getByTestId("onboard-legal-agree").check();
    const refused = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/users/me/onboarding" && r.request().method() === "POST");
    await page.getByRole("button", { name: "Finish set-up" }).click();
    expect(await (await refused).json()).toMatchObject({ code: "CAPTCHA_FAILED" });
    expect(sql(`SELECT onboarding_completed_at IS NULL FROM users WHERE email = :'email';`, { email })).toBe("t");
  });
});

test("Pricing does not offer skipping a CAPTCHA as a perk", async ({ page }) => {
  await signedIn(page, "free");
  await page.goto("/pricing");
  const main = page.getByRole("main");
  await expect(main.getByText("No ads").first()).toBeVisible();
  await obligation("PI-3", async () => {
    await expect(main.getByText(/captcha/i)).toHaveCount(0);
  });
});
