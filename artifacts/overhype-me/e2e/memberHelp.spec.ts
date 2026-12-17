/**
 * Member help (launch Phase 13, increment 5; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, Testing Plan *Help*), in the real
 * application shell:
 *
 *   - every non-admin route's own help control opens that page's generated
 *     help (the route list and the expected page come from the app's map, which
 *     memberHelpMap.test.ts holds to the router), recovery and eligibility
 *     screens included;
 *   - a "?" tip opens on tap and on keyboard, and loads its tip text but not
 *     the full help bundle; the panel loads the bundle;
 *   - `/help` pages work for a fresh signed-out browser (no name sheet), a
 *     suspended account (no redirect), and during read-only mode;
 *   - "Still stuck?" chooses the contact category on a fresh arrival and when
 *     the contact page is already open, keeping a typed draft.
 *
 * Runs in the `surfaces` shard against the dev servers, like its neighbours.
 */
import { expect, test, type Page, type Request } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { dismissedNoticesState } from "./helpers/dismissedNotices";
import { seedIdentity } from "./helpers/identity";

/**
 * One path per member surface, with the help page its control must open. The
 * fact routes use an id that need not exist: the help control is in the shell,
 * not the page, so a not-found fact still carries the right help. The meme and
 * Overhype makers are SIGNED_IN_SURFACES: a signed-out visitor asking for one
 * is sent to Create account as soon as the sign-in check answers
 * (FactDetail.tsx, Issue #1731), so a visitor's help there would depend on
 * whether the click beat that answer (CI Phase 2a, Issue #1971).
 */
const SURFACES: { path: string; page: string }[] = [
  { path: "/", page: "home" },
  { path: "/search", page: "finding-facts" },
  { path: "/goat", page: "home" },
  { path: "/discover", page: "home" },
  { path: "/library", page: "finding-facts" },
  { path: "/activity", page: "finding-facts" },
  { path: "/facts/1", page: "facts" },
  { path: "/submit", page: "submitting-facts" },
  { path: "/pricing", page: "hypium-and-membership" },
  { path: "/login", page: "signing-in" },
  { path: "/signup", page: "signing-in" },
  { path: "/forgot-password", page: "signing-in" },
  { path: "/reset-password", page: "signing-in" },
  { path: "/verify-email", page: "signing-in" },
  { path: "/invite", page: "invites" },
  { path: "/account/suspended", page: "account-status" },
  { path: "/account/adults-only", page: "account-status" },
  { path: "/account/deletion", page: "account-status" },
  { path: "/support", page: "contacting-us" },
  { path: "/report", page: "reporting" },
  { path: "/privacy", page: "privacy-and-terms" },
  { path: "/terms", page: "privacy-and-terms" },
  { path: "/@nobody_here", page: "your-profile" },
  { path: "/no-such-page", page: "home" },
];

/** The member surfaces only a signed-in member stays on. */
const SIGNED_IN_SURFACES: { path: string; page: string }[] = [
  { path: "/facts/1/meme", page: "making-memes" },
  { path: "/facts/1/overhype", page: "overhypes" },
];

async function openHelpFrom(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const control = page.getByTestId("member-help-control");
  await expect(control, `${path} shows the help control`).toBeVisible();
  await control.click();
  await expect(page.getByTestId("member-help-panel")).toBeVisible();
}

test.describe("member help", () => {
  test("every member page's help control opens that page's help", async ({ page }) => {
    test.setTimeout(180_000);
    await seedIdentity(page);
    for (const { path, page: slug } of SURFACES) {
      await openHelpFrom(page, path);
      const body = page.getByTestId("member-help-body");
      await expect(body, `${path} opens the ${slug} help`).toHaveAttribute("data-help-page", slug);
      await expect(body.locator("h1"), `${path}'s help loaded`).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("member-help-panel")).toBeHidden();
    }
  });

  test("a signed-in member's own pages carry help too", async ({ page }) => {
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await openHelpFrom(page, "/profile");
    await expect(page.getByTestId("member-help-body")).toHaveAttribute("data-help-page", "your-profile");
    for (const { path, page: slug } of SIGNED_IN_SURFACES) {
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("member-help-panel")).toBeHidden();
      await openHelpFrom(page, path);
      await expect(page, `${path} keeps a signed-in member on it`).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByTestId("member-help-body"), `${path} opens the ${slug} help`).toHaveAttribute("data-help-page", slug);
    }
  });

  test("a tip opens on tap and on keyboard, loading its words and not the help bundle", async ({ page }) => {
    await seedIdentity(page);
    const requested: string[] = [];
    page.on("request", (r: Request) => requested.push(new URL(r.url()).pathname));
    await page.goto("/pricing");
    const tip = page.getByTestId("help-tip").first();
    await expect(tip).toBeVisible();
    // A page with closed tips has loaded no help text.
    expect(requested.filter((p) => /generated\/memberHelp\/(tips|content|searchIndex|manifest)/.test(p))).toEqual([]);

    await tip.click();
    const content = page.getByTestId("help-tip-content");
    await expect(content).toBeVisible();
    await expect(content.getByTestId("help-tip-read-more")).toBeVisible();
    expect(requested.some((p) => /generated\/memberHelp\/tips/.test(p))).toBe(true);
    expect(requested.filter((p) => /generated\/memberHelp\/(content|searchIndex)/.test(p))).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(content).toBeHidden();

    await tip.focus();
    await page.keyboard.press("Enter");
    await expect(content).toBeVisible();

    // Read more opens the section in the panel, which loads the help bundle.
    await content.getByTestId("help-tip-read-more").click();
    await expect(page.getByTestId("member-help-panel")).toBeVisible();
    await expect(page.getByTestId("member-help-body").locator("h1")).toBeVisible();
    expect(requested.some((p) => /generated\/memberHelp\/content/.test(p))).toBe(true);
  });

  test("a help page has its own address, readable by a fresh signed-out browser with no name asked", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, storageState: dismissedNoticesState(baseURL ?? "") });
    const page = await context.newPage();
    await page.goto("/help/signing-in");
    await expect(page.getByTestId("member-help-page")).toBeVisible();
    await expect(page.getByTestId("member-help-body").locator("h1")).toBeVisible();
    await expect(page.getByTestId("identity-name-input")).toHaveCount(0);
    await expect(page.getByTestId("member-help-control")).toHaveCount(0);

    await page.goto("/help");
    await expect(page.getByRole("navigation", { name: "Help topics" })).toBeVisible();
    await page.goto("/help/no-such-help-page");
    await expect(page.getByTestId("member-help-page")).toHaveCount(0);
    await context.close();
  });

  test("a suspended account can read help, and is not sent away from it", async ({ page }) => {
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.route("**/api/auth/user", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      if (body.user) body.user.eligibility = "suspended";
      await route.fulfill({ response: res, json: body });
    });
    await page.goto("/");
    await expect(page).toHaveURL(/\/account\/suspended/);
    await page.goto("/help/account-status");
    await expect(page.getByTestId("member-help-body").locator("h1")).toBeVisible();
    await expect(page).toHaveURL(/\/help\/account-status/);
  });

  test("help reads during read-only mode", async ({ page }) => {
    await page.route("**/api/config", async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, readOnlyMode: true } });
    });
    await page.goto("/help/contacting-us");
    await expect(page.getByTestId("member-help-body").locator("h1")).toBeVisible();
  });

  test("Still stuck chooses the contact category, fresh and from the contact page's own help", async ({ page }) => {
    await seedIdentity(page);
    await page.goto("/help/hypium-and-membership");
    await page.getByTestId("member-help-contact").click();
    await expect(page).toHaveURL(/\/support\?category=billing/);
    await expect(page.getByLabel(/What's it about/i)).toHaveValue("billing");

    // Already on the contact page: a draft is typed, then help is followed.
    await page.getByLabel(/Message/i).fill("Half-written question");
    await page.getByTestId("member-help-control").click();
    await page.getByTestId("member-help-search").fill("sign");
    await page.getByTestId("member-help-results").getByRole("button").first().click();
    await expect(page.getByTestId("member-help-body")).not.toHaveAttribute("data-help-page", "contacting-us");
    const target = await page.getByTestId("member-help-body").getAttribute("data-help-page");
    await page.getByTestId("member-help-contact").click();
    await expect(page.getByTestId("member-help-panel")).toBeHidden();
    await expect(page).toHaveURL(/\/support\?category=/);
    const expected = new URL(page.url()).searchParams.get("category");
    expect(expected, `the ${target} page names a category`).toBeTruthy();
    await expect(page.getByLabel(/What's it about/i)).toHaveValue(expected!);
    await expect(page.getByLabel(/Message/i)).toHaveValue("Half-written question");
  });

  // Review round 1 (Codex 4805508708): a failed help download is help's own
  // error — the page is not reloaded and a typed draft survives.
  test("a failed help download leaves the page and its draft alone, and offers Try again and help in a new tab", async ({ page }) => {
    await seedIdentity(page);
    await page.goto("/support");
    await page.getByLabel(/Message/i).fill("Half-written question");
    let navigations = 0;
    page.on("framenavigated", (f) => { if (f === page.mainFrame()) navigations += 1; });
    const block = (route: import("@playwright/test").Route) => route.abort();
    await page.route("**/components/help/MemberHelpView.tsx*", block);
    await page.getByTestId("member-help-control").click();
    await expect(page.getByTestId("member-help-panel-error")).toBeVisible();
    expect(navigations, "the page was not reloaded").toBe(0);
    // The way out that always works: help in a new tab, this page left alone.
    const newTab = page.getByTestId("member-help-new-tab");
    await expect(newTab).toHaveAttribute("target", "_blank");
    await expect(newTab).toHaveAttribute("href", /\/help\/contacting-us$/);
    await page.unroute("**/components/help/MemberHelpView.tsx*", block);
    // Try again imports afresh. Whether the browser will fetch a module it once
    // failed to download differs between browsers, so either outcome is allowed;
    // what may never happen is a reload or a lost draft.
    await page.getByTestId("member-help-panel-error").getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId("member-help-body").locator("h1").or(page.getByTestId("member-help-panel-error"))).toBeVisible();
    expect(navigations, "Try again did not reload the page").toBe(0);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel(/Message/i)).toHaveValue("Half-written question");
  });

  // Review round 1 (Codex 4805508725): beside the page, help never blocks it.
  test("on a wide screen the page stays usable while help is open; on a phone help fills the screen", async ({ page }) => {
    await seedIdentity(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/support");
    await page.getByTestId("member-help-control").click();
    const panel = page.getByTestId("member-help-panel");
    await expect(panel).toHaveAttribute("data-modal", "false");
    await expect(page.getByTestId("member-help-body").locator("h1")).toBeVisible();
    await page.getByLabel(/Message/i).click();
    await page.keyboard.type("Typed while reading help");
    await expect(page.getByLabel(/Message/i)).toHaveValue("Typed while reading help");
    await expect(panel, "working on the page does not close help").toBeVisible();
    await panel.getByTestId("member-help-search").click();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    await page.setViewportSize({ width: 393, height: 852 });
    await page.getByTestId("member-help-control").click();
    await expect(page.getByTestId("member-help-panel")).toHaveAttribute("data-modal", "true");
  });

  // Review round 1 (Codex 4805508717): sections of a /help page are history entries.
  test("Back moves between the sections chosen on a help page, then leaves it", async ({ page }) => {
    await page.goto("/help");
    await page.goto("/help/hypium-and-membership");
    const body = page.getByTestId("member-help-body");
    await expect(body.locator("h1")).toBeVisible();
    const sections = await body.locator("h2").evaluateAll((hs) => hs.map((h) => h.id));
    expect(sections.length).toBeGreaterThan(2);
    for (const id of [sections[0], sections[1]]) {
      const title = (await body.locator(`h2[id="${id}"]`).textContent()) ?? "";
      await page.getByTestId("member-help-search").fill(title.slice(0, 20));
      await page.getByTestId("member-help-results").getByRole("button").filter({ hasText: title }).first().click();
      await expect(page).toHaveURL(new RegExp(`#${id}$`));
    }
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/help/hypium-and-membership#${sections[0]}$`));
    await expect(body.locator(`h2[id="${sections[0]}"]`)).toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL(/\/help\/hypium-and-membership$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/help$/);
  });

  // Phase 17 plan 2, increment 1 (A2): the page and its passages were renamed with the currency;
  // a link in an old email or support reply still opens its answer, and Back does not bounce through it.
  test("the old credits page and passage addresses open their Hypium answers", async ({ page }) => {
    await page.goto("/help");
    await page.goto("/help/credits-and-membership#what-are-credits");
    await expect(page).toHaveURL(/\/help\/hypium-and-membership#what-is-hypium$/);
    const body = page.getByTestId("member-help-body");
    await expect(body.locator('h2[id="what-is-hypium"]')).toBeInViewport();
    await page.goto("/help/credits-and-membership");
    await expect(page).toHaveURL(/\/help\/hypium-and-membership$/);
    await page.goto("/help/overhypes#do-i-get-my-credit-back-if-my-overhype-is-removed");
    await expect(page).toHaveURL(/\/help\/overhypes#do-i-get-my-hypium-back-if-my-overhype-is-removed$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/help\/hypium-and-membership$/);
  });
});
