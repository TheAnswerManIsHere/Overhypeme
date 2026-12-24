/**
 * Member help (launch Phase 13, increment 5; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, Testing Plan *Help*), in the real
 * application shell:
 *
 *   - a "?" tip opens on tap and on keyboard, and loads its tip text but not
 *     the full help bundle; the panel loads the bundle;
 *   - `/help` pages have addresses: read by a fresh signed-out browser with no
 *     name sheet, an unknown one not found, an old one opening its new answer;
 *   - a help download that fails leaves the page and its draft alone;
 *   - beside the page help never blocks it; on a phone nothing behind it can be
 *     reached;
 *   - in the panel, the close button, the topic and search stay in view while
 *     only the help text scrolls, on a phone upright and sideways; a new
 *     search starts at its first result; and a section picked again from
 *     search comes back into view, in the panel and on /help (Issue #1623);
 *   - on /help, search and "All help topics" stay pinned under the site's
 *     navigation, and every answer lands clear of both (UAT of PR #2020, R1).
 *
 * Which help each page opens, and that every page has a help control, is
 * `memberHelpMap.test.ts`'s; that help reads from every account state is
 * `setup-redirect.test.ts`'s. What each test was seen to catch is in
 * docs/tests/BROWSER_TEST_PROOF.md.
 *
 * Runs in the `surfaces` shard against the dev servers, like its neighbours.
 */
import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { dismissedNoticesState } from "./helpers/dismissedNotices";
import { seedIdentity } from "./helpers/identity";
import { expectInViewUncovered } from "./helpers/viewport";
import { expectHelpHeaderPinned } from "./helpers/memberHelp";
import { wheelDownTo } from "./helpers/wheel";

/**
 * The help article's own text is on screen. In the panel its title is pinned
 * from the generated manifest and shows before the article arrives, so the
 * article's first paragraph is the evidence it loaded (Issue #1623).
 */
function panelArticle(page: Page) {
  return page.getByTestId("member-help-body").locator("p").first();
}

/** Picks the search result naming a section, by typing that section's title. */
async function pickFromSearch(page: Page, scope: Locator, title: string): Promise<void> {
  await scope.getByTestId("member-help-search").fill(title.slice(0, 24));
  await scope.getByTestId("member-help-results").getByRole("button").filter({ hasText: title }).first().click();
}

async function openHelpFrom(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const control = page.getByTestId("member-help-control");
  await expect(control, `${path} shows the help control`).toBeVisible();
  await control.click();
  await expect(page.getByTestId("member-help-panel")).toBeVisible();
}

test.describe("member help", () => {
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
    await expect(panelArticle(page)).toBeVisible();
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

    await page.goto("/help/no-such-help-page");
    await expect(page.getByTestId("not-found")).toBeVisible();
    await context.close();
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
    await expect(panelArticle(page).or(page.getByTestId("member-help-panel-error"))).toBeVisible();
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
    await expect(panelArticle(page)).toBeVisible();
    await page.getByLabel(/Message/i).click();
    await page.keyboard.type("Typed while reading help");
    await expect(page.getByLabel(/Message/i)).toHaveValue("Typed while reading help");
    await expect(panel, "working on the page does not close help").toBeVisible();
    await panel.getByTestId("member-help-search").click();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();

    // On a phone nothing behind it can be reached, by a screen reader either.
    const message = page.getByRole("textbox", { name: /Message/i });
    await expect(message).toHaveCount(1);
    await page.setViewportSize({ width: 393, height: 852 });
    await page.getByTestId("member-help-control").click();
    await expect(panel).toBeVisible();
    await expect(message).toHaveCount(0);
  });

  // Phase 17 plan 2, increment 1 (A2): the page and its passages were renamed with the currency;
  // a link in an old email or support reply still opens its answer, and Back does not bounce through it.
  test("an old credits address opens its Hypium answer", async ({ page }) => {
    await page.goto("/help");
    await page.goto("/help/credits-and-membership#what-are-credits");
    await expect(page).toHaveURL(/\/help\/hypium-and-membership#what-is-hypium$/);
    const body = page.getByTestId("member-help-body");
    await expect(body.locator('h2[id="what-is-hypium"]')).toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL(/\/help$/);
  });

  // Issue #1623: the panel's frame stays still and only the help text scrolls,
  // so closing and searching never need a scroll back to the top. A phone, and
  // one held sideways, which pins its topic and search in one row (Issue #2033);
  // a wider screen lays the panel out as the upright phone does.
  for (const size of [{ name: "phone", width: 393, height: 852 }, { name: "sideways phone", width: 852, height: 393 }]) {
    test(`on a ${size.name}, the panel's close, topic and search stay in view while only its help scrolls`, async ({ page }) => {
      await seedIdentity(page);
      await page.setViewportSize({ width: size.width, height: size.height });
      await openHelpFrom(page, "/pricing");
      const panel = page.getByTestId("member-help-panel");
      const scroller = panel.getByTestId("member-help-scroll");
      await expect(panelArticle(page)).toBeVisible();
      // The topic's title shows once: pinned, and not again in the text.
      await expect(panel.getByTestId("member-help-title")).toHaveText(/Hypium and membership/i);
      await expect(panel.getByTestId("member-help-body").locator("h1")).toBeHidden();

      // Issue #2033: on a sideways phone the pinned part takes no more than about a
      // quarter of the height (it took 175px of 393 before), so the text keeps the rest.
      if (size.height <= 500) {
        const top = (await scroller.boundingBox())?.y ?? Infinity;
        expect(top, "the help text starts within the top 30% of a sideways phone").toBeLessThanOrEqual(size.height * 0.3);
      }

      // A wheel turn over it, as a hand would: scrolling from code also moves a panel that a hand cannot.
      await page.mouse.move(size.width / 2, size.height * 0.7);
      await wheelDownTo(page, panel.getByTestId("member-help-still-stuck"), 0.01);
      await expectHelpHeaderPinned(page, panel);

      // A new search from the bottom shows its best match first.
      await panel.getByTestId("member-help-search").fill("how");
      const first = panel.getByTestId("member-help-results").getByRole("button").first();
      await expectInViewUncovered(page, first, "the first search result");
      await panel.getByTestId("member-help-search").fill("");

      // A section well down the text, picked from search, then picked again after scrolling away.
      const sections = await panel.getByTestId("member-help-body").locator("h2").evaluateAll((hs) => hs.map((h) => ({ id: h.id, title: h.textContent ?? "" })));
      const last = sections[sections.length - 1];
      for (const round of ["picked", "picked again"]) {
        await scroller.evaluate((el) => { el.scrollTop = 0; });
        await pickFromSearch(page, panel, last.title);
        await expectInViewUncovered(page, panel.locator(`h2[id="${last.id}"]`), `the section ${round}`);
      }

      // Another topic starts at its top.
      await panel.getByTestId("member-help-all-topics").click();
      await panel.getByRole("navigation", { name: "Help topics" }).getByRole("button", { name: /Signing in/i }).click();
      await expect(panel.getByTestId("member-help-title")).toHaveText(/Signing in/i);
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);

      await panel.getByRole("button", { name: "Close" }).click();
      await expect(panel).toBeHidden();
    });
  }

  // Issue #1507's gap, on the public page: the answer already open, picked again
  // from search, comes back into view clear of the site's sticky navigation (a
  // topic's title included), and adds no history entry.
  for (const size of [{ name: "phone", width: 393, height: 852 }, { name: "desktop", width: 1280, height: 800 }]) {
    test(`on a ${size.name}, a /help answer picked again from search comes back into view`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("/help");
      await page.goto("/help/hypium-and-membership");
      const view = page.getByTestId("member-help-page");
      const body = view.getByTestId("member-help-body");
      await expect(body.locator("h1")).toBeVisible();
      const sections = await body.locator("h2").evaluateAll((hs) => hs.map((h) => ({ id: h.id, title: h.textContent ?? "" })));
      const last = sections[sections.length - 1];
      await pickFromSearch(page, view, last.title);
      await expect(page).toHaveURL(new RegExp(`#${last.id}$`));
      await expectInViewUncovered(page, body.locator(`h2[id="${last.id}"]`), "the answer picked");
      // Search and "All help topics" stay pinned under the site's navigation (David, UAT of PR #2020, R1).
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
      await expectInViewUncovered(page, view.getByTestId("member-help-search"), "the search box, scrolled to the end");
      await expectInViewUncovered(page, view.getByTestId("member-help-all-topics"), "All help topics, scrolled to the end");
      await page.evaluate(() => window.scrollTo({ top: 0 }));
      await pickFromSearch(page, view, last.title);
      await expectInViewUncovered(page, body.locator(`h2[id="${last.id}"]`), "the answer picked again");
      await expect(page).toHaveURL(new RegExp(`#${last.id}$`));

      // A topic's own title, picked again, lands clear of the navigation too.
      const title = (await body.locator("h1").textContent()) ?? "";
      const titleId = await body.locator("h1").getAttribute("id");
      await pickFromSearch(page, view, title);
      await expect(page).toHaveURL(new RegExp(`#${titleId}$`));
      await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
      await pickFromSearch(page, view, title);
      await expectInViewUncovered(page, body.locator("h1"), "the topic's title picked again");

      // The repeats added no history: Back returns to the previous distinct answer, then the page, then the index.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/help/hypium-and-membership#${last.id}$`));
      await page.goBack();
      await expect(page).toHaveURL(/\/help\/hypium-and-membership$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/help$/);
    });
  }
});
