/**
 * The list-email journey (launch Phase 12, plan *Definition of Done*: "the
 * scripted consent → send → unsubscribe run is in the browser suite";
 * Issue #1513). A new member ticks Fact of the Day at sign-up, the day's
 * send emails them, they follow the email's own unsubscribe link, and the
 * next day's send emails them nothing.
 *
 * Runs on the production-mode stack, like `authJourney.spec.ts`, and is named
 * after it so the `e2e:auth` (and `e2e:csp-auth`) filter runs it with no
 * change to the suite's configuration. Everything is the real server's: the
 * onboarding answer, the daily job, the queue, the delivery gate, the token in
 * the link, the unsubscribe page and endpoint. The one thing driven from
 * outside is the clock: the launcher's Fact of the Day control
 * (`artifacts/api-server/src/testing/factOfTheDayControl.ts`, 127.0.0.1 on
 * the API's port + 1000) runs the real daily send for the next New York day
 * each time it is called, since the send runs at most once a day and the
 * server spends the real day at boot. Without that, the second send would say
 * nothing whatever the unsubscribe did, and this run could never fail.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

import { mailSinkDir, waitForEmailLink } from "./helpers/mailSink";
import { followSeededInvite } from "./helpers/seedInvite";
import { clickFinishSetUp } from "./helpers/finishSetUp";

/** The launcher's control: the API's port (8081 in CI and the TESTING.md recipe) + 1000. */
const CONTROL = process.env["E2E_FACT_OF_THE_DAY_CONTROL"] ?? "http://127.0.0.1:9081";

type DayRun = { outcome: string; sent?: number; skipped?: number; sendDay: string };

async function nextDaysSend(request: APIRequestContext): Promise<DayRun> {
  const res = await request.post(`${CONTROL}/fact-of-the-day/next-day`, { timeout: 90_000 });
  expect(res.status(), `the Fact of the Day control answered ${res.status()}: ${await res.text()}`).toBe(200);
  return (await res.json()) as DayRun;
}

/** Every captured email to `to` carrying a Fact of the Day unsubscribe link, oldest first, as that link. */
function factOfTheDayLinksTo(to: string): string[] {
  const dir = mailSinkDir();
  const pattern = /https?:\/\/[^\s"'<>)]+\/unsubscribe[^\s"'<>)#]*#t=[^\s"'<>)&]+&topic=fact_of_the_day/;
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as { to: string; text: string })
    .filter((m) => m.to.toLowerCase() === to.toLowerCase())
    .map((m) => m.text.match(pattern)?.[0])
    .filter((link): link is string => !!link);
}

async function emailChoices(page: Page): Promise<Record<string, boolean>> {
  const res = await page.request.get("/api/users/me/email-choices");
  expect(res.status()).toBe(200);
  return ((await res.json()) as { choices: Record<string, boolean> }).choices;
}

test("a member who ticks Fact of the Day at sign-up gets it, unsubscribes through its link, and gets none the next day", async ({ page, browser }) => {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  const email = `fotd-journey+${Date.now()}@example.test`;

  // Sign up through the real form, holding a seeded invite, and confirm the address.
  await followSeededInvite(page);
  const registeredAt = new Date();
  await page.goto("/login");
  await page.getByRole("tab", { name: "Create account" }).click();
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder(/How facts will address you/).fill("List Tester");
  await page.getByPlaceholder("First").fill("List");
  await page.getByPlaceholder("Last").fill("Tester");
  await page.getByPlaceholder("Min 8 characters").fill("list-journey-password-1");
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByRole("heading", { name: "CHECK YOUR EMAIL" })).toBeVisible();
  await page.goto(await waitForEmailLink({ to: email, linkPath: "/verify-email", since: registeredAt }));

  // Onboarding: tick the Fact of the Day box. Outside the United States (no
  // Cloudflare country header here) it starts unticked, so the tick is theirs.
  await expect(page.getByRole("heading", { name: /one quick set-up/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("6");
  await page.getByLabel("Day", { exact: true }).fill("15");
  await page.getByLabel("Year", { exact: true }).fill("1990");
  const box = page.getByRole("checkbox", { name: /Fact of the Day/ });
  await expect(box, "the box starts unticked outside the United States").not.toBeChecked();
  await box.check();
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByText(/verified successfully/i)).toBeVisible();
  expect((await emailChoices(page))["fact_of_the_day"], "the tick was saved as the member's choice").toBe(true);

  // The day's send emails them, with an unsubscribe link of their own.
  expect(factOfTheDayLinksTo(email), "nothing before the first send").toEqual([]);
  const firstDay = await nextDaysSend(page.request);
  expect(firstDay.outcome).toBe("sent");
  const links = factOfTheDayLinksTo(email);
  expect(links, "one Fact of the Day email to the new member").toHaveLength(1);

  // Follow the link as a mail client would: a fresh browser with no session.
  const inbox = await browser.newContext();
  const unsubscribe = await inbox.newPage();
  await unsubscribe.goto(links[0]!);
  await expect(unsubscribe.locator("#done-title")).toHaveText("Unsubscribe from Fact of the Day?");
  await unsubscribe.locator("#confirm").click();
  await expect(unsubscribe.locator("#done-title")).toHaveText("You're unsubscribed from Fact of the Day");
  await expect(unsubscribe.locator("#for")).toHaveText(`Email preferences for ${email}`);
  await inbox.close();
  expect((await emailChoices(page))["fact_of_the_day"], "the account shows the choice off").toBe(false);

  // The next day's send runs, and nothing more reaches them.
  const secondDay = await nextDaysSend(page.request);
  expect(secondDay.outcome).toBe("sent");
  expect(secondDay.sendDay > firstDay.sendDay, "a later day's send").toBe(true);
  expect(factOfTheDayLinksTo(email), "no Fact of the Day after unsubscribing").toHaveLength(1);
});
