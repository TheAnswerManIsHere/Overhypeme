/**
 * The list-email journey (launch Phase 12, plan *Definition of Done*: "the
 * scripted consent → send → unsubscribe run is in the browser suite";
 * Issue #1513). A member turns Fact of the Day on, the day's send emails them,
 * they follow the email's own unsubscribe link, and the next day's send emails
 * them nothing. The box at sign-up is `Onboard.test.tsx`'s and the server's
 * onboarding tests' (Issue #1971).
 *
 * Runs on the production-mode stack, like `authJourney.spec.ts`, and is named
 * after it so the `e2e:auth` (and `e2e:csp-auth`) filter runs it with no
 * change to the suite's configuration. Everything is the real server's: the
 * member's choice, the daily job, the queue, the delivery gate, the token in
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

import { mailSinkDir } from "./helpers/mailSink";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, csrfToken, signInThroughForm } from "./helpers/testAccounts";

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

/** Turns the list on as Profile does. */
async function subscribe(page: Page): Promise<void> {
  const res = await page.request.put("/api/users/me/email-choices", {
    headers: { "X-CSRF-Token": await csrfToken(page) },
    data: { topic: "fact_of_the_day", subscribed: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function emailChoices(page: Page): Promise<Record<string, boolean>> {
  const res = await page.request.get("/api/users/me/email-choices");
  expect(res.status()).toBe(200);
  return ((await res.json()) as { choices: Record<string, boolean> }).choices;
}

test("a member on Fact of the Day gets it, unsubscribes through its link, and gets none the next day", async ({ page, browser }) => {
  mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
  const email = FREE_ACCOUNT.email;
  await signInThroughForm(page, email, TEST_ACCOUNT_PASSWORD);
  await subscribe(page);
  const before = factOfTheDayLinksTo(email).length;

  // The day's send emails them, with an unsubscribe link of their own.
  const firstDay = await nextDaysSend(page.request);
  expect(firstDay.outcome).toBe("sent");
  const links = factOfTheDayLinksTo(email).slice(before);
  expect(links, "one Fact of the Day email to the member").toHaveLength(1);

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
  expect(factOfTheDayLinksTo(email), "no Fact of the Day after unsubscribing").toHaveLength(before + 1);
});
