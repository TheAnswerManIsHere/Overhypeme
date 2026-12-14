/**
 * The standalone unsubscribe page (launch Phase 12, increment 1, plan
 * *Unsubscribing without signing in*; redesigned for #1471, plan
 * docs/plans/PLAN_1471_UNSUBSCRIBE_PAGE.md, *Testing Plan*).
 *
 * Every request outside the paths the Cloudflare rule excepts
 * (`/unsubscribe`, `/api/email/unsubscribe`) is aborted, which is what the
 * rule does to a visitor in a blocked place, so the page must complete an
 * unsubscribe with nothing else. The token endpoint is answered here by a
 * small stand-in that keeps the choices and speaks the endpoint's three
 * shapes: what the real endpoint does with a token (its transaction, its
 * locks, and that it ignores sessions, CSRF and the read-only switch) is
 * asserted in the API suite, `phase12.emailChoices.test.ts`.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (same prerequisites as the other suites; see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";

const TOKEN = "T".repeat(32);
const ADDRESS = "member.example@example.test";
const EXCEPTED = ["/unsubscribe", "/api/email/unsubscribe"];

type Choices = { fact_of_the_day: boolean; product_news: boolean };
type Body = { token?: string; topic?: keyof Choices; subscribed?: boolean; choices?: Partial<Choices> };

/**
 * Block everything the country rule would, and answer the token endpoint.
 * `failNext`: answer the next change with a 500 before applying it.
 * `loseNext`: apply the next change, then drop its answer.
 */
async function asBlockedVisitor(page: Page, opts: { token?: string; failFirst?: boolean } = {}) {
  const seen = {
    choices: { fact_of_the_day: true, product_news: true } as Choices,
    requests: [] as { body: Body; cookie: string | null }[],
    blocked: [] as string[],
    failNext: opts.failFirst ? 1 : 0,
    loseNext: 0,
  };
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!EXCEPTED.some((p) => url.pathname.startsWith(p))) {
      seen.blocked.push(url.href);
      return route.abort("blockedbyclient");
    }
    if (url.pathname !== "/api/email/unsubscribe") return route.continue();
    const body = route.request().postDataJSON() as Body;
    seen.requests.push({ body, cookie: (await route.request().allHeaders())["cookie"] ?? null });
    if (seen.failNext > 0) { seen.failNext -= 1; return route.fulfill({ status: 500, json: { error: "try_again" } }); }
    if (body.token !== (opts.token ?? TOKEN)) return route.fulfill({ status: 404, json: { error: "invalid_link" } });
    const previous = { ...seen.choices };
    if (body.topic && typeof body.subscribed === "boolean") seen.choices[body.topic] = body.subscribed;
    if (body.choices) Object.assign(seen.choices, body.choices);
    if (seen.loseNext > 0) { seen.loseNext -= 1; return route.abort("connectionreset"); }
    const json = body.choices
      ? { choices: { ...seen.choices }, address: ADDRESS, previous }
      : { choices: { ...seen.choices }, address: ADDRESS };
    return route.fulfill({ status: 200, json });
  });
  return seen;
}

/** A list's row: its pill and its one button. */
function row(page: Page, name: string) {
  const r = page.locator(".list").filter({ hasText: name });
  return { pill: r.locator(".pill"), button: r.getByRole("button") };
}

const heading = (page: Page) => page.locator("#done-title");

/** The email's own list, offered first on arrival; a tap on it is what unsubscribes. */
const confirm = (page: Page) => page.locator("#confirm");

test.describe("the unsubscribe page, from a place the site is closed to", () => {
  test("arrival only reads and offers the email's own list; a tap unsubscribes from it, shows the address, pills and opposite buttons, and Oops turns it back on", async ({ page, context }) => {
    // A member's session cookie in this browser: the page must not send it.
    await context.addCookies([{ name: "sid", value: "a-session", url: test.info().project.use.baseURL! }]);
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);

    // Arriving writes nothing: a mail scanner that runs the page unsubscribes no one.
    await expect(heading(page)).toHaveText("Unsubscribe from Fact of the Day?");
    await expect(confirm(page)).toHaveText("Unsubscribe from Fact of the Day");
    expect(seen.requests.map((r) => r.body)).toEqual([{ token: TOKEN }]);
    expect(seen.choices).toEqual({ fact_of_the_day: true, product_news: true });

    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");
    await expect(heading(page)).toBeFocused(); // the offer's button has gone, so focus moved to the heading
    await expect(confirm(page)).toBeHidden();
    await expect(page.locator("#done-text")).toHaveText(`We won't send any more Fact of the Day emails to ${ADDRESS}. That's done — there's nothing else you need to do.`);
    await expect(page.locator("#for")).toHaveText(`Email preferences for ${ADDRESS}`);
    await expect(page.getByText("Below are all the different email lists you can subscribe to.")).toBeVisible();
    await expect(row(page, "Fact of the Day").pill).toHaveText("Unsubscribed");
    await expect(row(page, "Fact of the Day").button).toHaveAccessibleName("Subscribe to Fact of the Day");
    await expect(row(page, "Product news").pill).toHaveText("Subscribed");
    await expect(row(page, "Product news").button).toHaveAccessibleName("Unsubscribe from Product news");
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: true });
    expect(seen.requests[1]!.body).toEqual({ token: TOKEN, topic: "fact_of_the_day", subscribed: false });

    await page.getByRole("button", { name: "Oops, don't unsubscribe" }).click();
    await expect(heading(page)).toHaveText("You're still subscribed to Fact of the Day");
    await expect(heading(page)).toBeFocused(); // Oops has gone, so focus moved to the heading
    await expect(page.getByRole("button", { name: "Oops, don't unsubscribe" })).toBeHidden();
    await expect(row(page, "Fact of the Day").pill).toHaveText("Subscribed");
    expect(seen.choices.fact_of_the_day).toBe(true);

    expect(seen.requests.every((r) => r.cookie === null), "the page never sends a session cookie").toBe(true);
    expect(seen.blocked, "the page needs nothing outside the excepted paths").toEqual([]);
  });

  test("Unsubscribe from all is one click and one request, every pill reads Unsubscribed, and its Oops restores exactly what the server had", async ({ page }) => {
    const seen = await asBlockedVisitor(page);
    let dialogs = 0;
    page.on("dialog", () => { dialogs += 1; });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");

    const before = seen.requests.length;
    await page.getByRole("button", { name: "Unsubscribe from all" }).click();
    await expect(heading(page)).toHaveText("You have been unsubscribed from all mailing lists");
    await expect(page.locator("#done-text")).toHaveText(`We won't send any more list emails to ${ADDRESS}. That's done — there's nothing else you need to do.`);
    await expect(heading(page)).toBeFocused();
    await expect(row(page, "Fact of the Day").pill).toHaveText("Unsubscribed");
    await expect(row(page, "Product news").pill).toHaveText("Unsubscribed");
    await expect(page.getByRole("button", { name: "Unsubscribe from all" })).toBeHidden();
    expect(seen.requests.slice(before).map((r) => r.body)).toEqual([{ token: TOKEN, choices: { fact_of_the_day: false, product_news: false } }]);
    expect(dialogs, "no confirmation").toBe(0);

    // Arrival had already turned Fact of the Day off: only Product news comes back.
    await page.getByRole("button", { name: "Oops, don't unsubscribe" }).click();
    await expect(heading(page)).toHaveText("Your email lists are back as they were");
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: true });
    await expect(row(page, "Product news").pill).toHaveText("Subscribed");
    await expect(row(page, "Fact of the Day").pill).toHaveText("Unsubscribed");
  });

  test("Oops after Unsubscribe from all restores the server's state before the click, not this page's older view", async ({ page }) => {
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}`);
    await expect(heading(page)).toHaveText("Your email lists");
    await expect(row(page, "Product news").pill).toHaveText("Subscribed");
    // Another tab turns Product news off behind this page.
    seen.choices.product_news = false;
    await page.getByRole("button", { name: "Unsubscribe from all" }).click();
    await expect(heading(page)).toHaveText("You have been unsubscribed from all mailing lists");
    await page.getByRole("button", { name: "Oops, don't unsubscribe" }).click();
    await expect(heading(page)).toHaveText("Your email lists are back as they were");
    expect(seen.choices, "the other tab's change is kept").toEqual({ fact_of_the_day: true, product_news: false });
  });

  test("the page always agrees with the last answer: a row's action after arrival rewrites the heading", async ({ page }) => {
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");

    const factButton = row(page, "Fact of the Day").button;
    await factButton.click();
    await expect(heading(page)).toHaveText("You're subscribed to Fact of the Day");
    await expect(factButton).toBeFocused(); // the row's button keeps focus; its label changed
    await expect(row(page, "Fact of the Day").pill).toHaveText("Subscribed");
    await expect(page.getByRole("button", { name: "Oops, don't unsubscribe" })).toBeHidden();

    await row(page, "Product news").button.click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Product news");
    await expect(page.locator("#done-text")).toHaveText(`We won't send any more Product news emails to ${ADDRESS}.`);
    expect(seen.choices).toEqual({ fact_of_the_day: true, product_news: false });
  });

  test("a lost answer is never shown as success; Try again sends the identical body; Oops then restores the snapshot from before the first attempt", async ({ page }) => {
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");

    seen.loseNext = 1; // the server applies the change, and its answer is lost
    await page.getByRole("button", { name: "Unsubscribe from all" }).click();
    await expect(page.locator("#note")).toContainText("We couldn't confirm that change. Try again.");
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");
    await expect(row(page, "Product news").pill).toHaveText("Subscribed"); // last confirmed, not guessed
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: false });

    const sent = seen.requests.at(-1)!.body;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(heading(page)).toHaveText("You have been unsubscribed from all mailing lists");
    expect(seen.requests.at(-1)!.body).toEqual(sent);
    await expect(row(page, "Product news").pill).toHaveText("Unsubscribed");

    await page.getByRole("button", { name: "Oops, don't unsubscribe" }).click();
    await expect(heading(page)).toHaveText("Your email lists are back as they were");
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: true });
  });

  test("a failed request (nothing applied) shows no success, and Try again repeats it", async ({ page }) => {
    const seen = await asBlockedVisitor(page);
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Fact of the Day");
    seen.failNext = 1;
    await page.getByRole("button", { name: "Unsubscribe from all" }).click();
    await expect(page.locator("#note")).toContainText("We couldn't confirm that change. Try again.");
    await expect(row(page, "Product news").pill).toHaveText("Subscribed");
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: true });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(heading(page)).toHaveText("You have been unsubscribed from all mailing lists");
    expect(seen.choices).toEqual({ fact_of_the_day: false, product_news: false });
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

  test("a link that speaks for no one says so, with no address and no sign-in prompt", async ({ page }) => {
    await asBlockedVisitor(page, { token: "someone-else" });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await expect(page.getByRole("heading", { name: "This link is not valid" })).toBeVisible();
    await expect(page.locator("#for")).toBeHidden();
    await expect(page.getByText(ADDRESS)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /sign in/i })).toHaveCount(0);
  });

  test("a failure on arrival offers a retry, which reads again, and the tap then unsubscribes", async ({ page }) => {
    const seen = await asBlockedVisitor(page, { failFirst: true });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=product_news`);
    await expect(page.getByRole("heading", { name: "That didn't work" })).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(heading(page)).toHaveText("Unsubscribe from Product news?");
    expect(seen.choices).toEqual({ fact_of_the_day: true, product_news: true });
    await confirm(page).click();
    await expect(heading(page)).toHaveText("You're unsubscribed from Product news");
    expect(seen.choices).toEqual({ fact_of_the_day: true, product_news: false });
  });
});
