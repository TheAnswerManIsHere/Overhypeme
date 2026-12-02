/**
 * The standalone unsubscribe page (launch Phase 12, increment 1; plan
 * *Unsubscribing without signing in* and *Testing Plan*).
 *
 * Every request outside the paths the Cloudflare rule excepts
 * (`/unsubscribe`, `/api/email/unsubscribe`) is aborted, which is what the
 * rule does to a visitor in a blocked place, so the page must complete an
 * unsubscribe with nothing else. The token endpoint is answered here by a
 * small stand-in that keeps the choices: what the real endpoint does with a
 * token (and that it ignores sessions, CSRF and the read-only switch) is
 * asserted in the API suite, `phase12.emailChoices.test.ts`.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (same prerequisites as the other suites; see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";

const TOKEN = "T".repeat(32);
const EXCEPTED = ["/unsubscribe", "/api/email/unsubscribe"];

type Choices = { fact_of_the_day: boolean; product_news: boolean };

/** Block everything the country rule would, and answer the token endpoint. */
async function asBlockedVisitor(page: Page, opts: { token?: string; failFirst?: boolean } = {}) {
  const choices: Choices = { fact_of_the_day: true, product_news: true };
  const requests: { path: string; body: unknown; cookie: string | null }[] = [];
  const blocked: string[] = [];
  let failures = opts.failFirst ? 1 : 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!EXCEPTED.some((p) => url.pathname.startsWith(p))) {
      blocked.push(url.href);
      return route.abort("blockedbyclient");
    }
    if (url.pathname !== "/api/email/unsubscribe") return route.continue();
    const body = route.request().postDataJSON() as { token?: string; topic?: keyof Choices; subscribed?: boolean };
    requests.push({ path: url.pathname, body, cookie: (await route.request().allHeaders())["cookie"] ?? null });
    if (failures > 0) { failures -= 1; return route.fulfill({ status: 500, json: { error: "try_again" } }); }
    if (body.token !== (opts.token ?? TOKEN)) return route.fulfill({ status: 404, json: { error: "invalid_link" } });
    if (body.topic && typeof body.subscribed === "boolean") choices[body.topic] = body.subscribed;
    return route.fulfill({ status: 200, json: { choices } });
  });
  return { choices, requests, blocked };
}

test.describe("the unsubscribe page, from a place the site is closed to", () => {
  test("unsubscribes from the email's own topic on open, offers Undo and the other topic, and loads nothing else", async ({ page, context }) => {
    // A member's session cookie in this browser: the page must not send it.
    await context.addCookies([{ name: "sid", value: "a-session", url: test.info().project.use.baseURL! }]);
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);

    await expect(page.getByRole("heading", { name: "You're unsubscribed" })).toBeVisible();
    await expect(page.getByText("You won't get Fact of the Day emails any more.")).toBeVisible();
    await expect(page.getByLabel(/Fact of the Day/)).not.toBeChecked();
    await expect(page.getByLabel(/Product news/)).toBeChecked();
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: true });
    expect(seen.requests[0]!.body).toEqual({ token: TOKEN, topic: "fact_of_the_day", subscribed: false });
    expect(seen.requests.every((r) => r.cookie === null), "the page never sends a session cookie").toBe(true);

    // The other topic's switch.
    await page.getByLabel(/Product news/).uncheck();
    await expect(page.getByRole("status")).toHaveText("Saved.");
    expect(seen.choices.product_news).toBe(false);

    // Undo.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("heading", { name: "You're subscribed again" })).toBeVisible();
    await expect(page.getByLabel(/Fact of the Day/)).toBeChecked();
    expect(seen.choices.fact_of_the_day).toBe(true);

    expect(seen.blocked, "the page needs nothing outside the excepted paths").toEqual([]);
  });

  test("the fetch of the page alone changes nothing: with no script run, no request is made", async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await expect(page.getByRole("heading", { name: "One moment…" })).toBeVisible();
    expect(seen.requests).toEqual([]);
    expect(seen.choices.fact_of_the_day).toBe(true);
    await context.close();
  });

  test("a link that speaks for no one says so, with no sign-in prompt", async ({ page }) => {
    await asBlockedVisitor(page, { token: "someone-else" });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await expect(page.getByRole("heading", { name: "This link is not valid" })).toBeVisible();
    await expect(page.getByRole("link", { name: /sign in/i })).toHaveCount(0);
  });

  test("a failure offers a retry that completes the unsubscribe", async ({ page }) => {
    const seen = await asBlockedVisitor(page, { failFirst: true });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=product_news`);
    await expect(page.getByRole("heading", { name: "That didn't work" })).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "You're unsubscribed" })).toBeVisible();
    expect(seen.choices).toEqual({ fact_of_the_day: true, product_news: false });
  });
});
