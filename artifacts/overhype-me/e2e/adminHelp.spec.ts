/**
 * Admin Help — the parts a unit test cannot reach: that the Manual is laid out
 * as a document, and that a link into it puts the reader at its section. The
 * chapter list, the links' addresses, search and an unknown chapter are
 * `src/pages/admin/help.test.tsx`; the generated Manual is
 * `helpContent.test.ts`; the console around it is `AdminLayout.shell.test.tsx`
 * (docs/tests/BROWSER_TEST_PROOF.md, Issue #1971).
 *
 * Needs only the app and a database.
 */

import { expect, test, type Locator, type Page } from "@playwright/test";
import { HELP_CHAPTERS } from "../src/generated/help/manifest";
import { boxOf } from "./helpers/box";

const CHAPTER = "11-admin-console";
const FRAGMENT = "managing-people";

/**
 * Where an element sits in the admin shell's scrolling pane. The console
 * scrolls an inner pane, not the window, so "parked on a heading" is the
 * pane's scrollTop and the heading's distance below the pane's top edge.
 */
async function paneScroll(target: Locator): Promise<{ scrollTop: number; offset: number }> {
  return target.evaluate((el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (/(auto|scroll)/.test(style.overflowY) && n.scrollHeight > n.clientHeight + 4) {
        return { scrollTop: n.scrollTop, offset: el.getBoundingClientRect().top - n.getBoundingClientRect().top };
      }
    }
    return { scrollTop: window.scrollY, offset: el.getBoundingClientRect().top };
  });
}

/** Parked = the pane has scrolled, and the heading sits at its top edge (allowing the heading's scroll margin). */
async function expectParkedOn(heading: Locator, step: string): Promise<void> {
  await expect(heading, `${step}: the target heading should be rendered`).toBeVisible();
  await expect
    .poll(async () => {
      const { scrollTop, offset } = await paneScroll(heading);
      return scrollTop > 0 && offset > -2 && offset < 64 ? "parked" : `scrollTop ${scrollTop}, offset ${offset}`;
    }, { message: `${step}: the heading should be parked at the top of the pane` })
    .toBe("parked");
}

const article = (page: Page) => page.locator("main article");
const section = (page: Page, id: string) => article(page).locator(`[id="${id}"]`);

test.describe("Admin · Help", () => {
  test.beforeEach(async ({ page }) => {
    const login = await page.context().request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  });

  // PR472 steps 1 and 2.
  test("the Manual reads as a document, beside its chapter list: bordered tables, bullets, bold", async ({ page }) => {
    await page.goto("/admin/help");
    const cell = article(page).locator("table td").first();
    await expect(cell).toBeVisible();
    const navBox = await boxOf(page.getByRole("navigation", { name: /Manual chapters/i }), "the chapter list");
    expect(navBox.x + navBox.width, "the chapter list sits left of the content").toBeLessThanOrEqual((await boxOf(article(page), "the content")).x);
    await expect(cell).toHaveCSS("border-top-style", "solid");
    expect(await cell.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)), "the tables' cells are bordered").toBeGreaterThan(0);

    await page.getByRole("navigation", { name: /Manual chapters/i }).locator('a[href$="/admin/help/3-moderation"]').click();
    const list = article(page).locator("ul").first();
    await expect(list).toBeVisible();
    await expect(list).toHaveCSS("list-style-type", "disc");
    expect(await article(page).locator("strong").first().evaluate((el) => Number(getComputedStyle(el).fontWeight)), "bold text is bold").toBeGreaterThanOrEqual(600);
  });

  // PR472 steps 3, 4 and 6: three ways to arrive at a section.
  test("a bookmark, a link in another chapter and a search result each land on their section", async ({ page }) => {
    await page.goto(`/admin/help/${CHAPTER}#${FRAGMENT}`);
    await expectParkedOn(section(page, FRAGMENT), "a bookmark");

    await page.getByRole("navigation", { name: /Manual chapters/i }).locator('a[href$="/admin/help/5-visual-pipeline"]').click();
    // Chosen from the chapter, not hard-coded, so a reworded link does not turn this red.
    const crossLink = article(page).locator('a[data-help-internal*="#"]:not([data-help-internal^="/admin/help/5-visual-pipeline"])').first();
    const linked = (await crossLink.getAttribute("data-help-internal"))!.split("#")[1]!;
    await crossLink.click();
    await expectParkedOn(section(page, linked), "a link in a chapter");

    // The weakest match that is not a chapter's closing section, which has
    // nothing below it to scroll into and so cannot reach the pane's top.
    await page.getByTestId("help-search-input").fill("visual concept");
    const results = page.getByTestId("help-search-results").locator("a");
    await expect(results.first()).toBeVisible();
    const closing = new Set(HELP_CHAPTERS.map((c) => `${c.slug}#${c.sections[c.sections.length - 1]?.id ?? ""}`));
    const targets = await results.evaluateAll((rows) => rows.map((a) => a.getAttribute("href")!.split("/").pop()!));
    const chosen = targets.findLastIndex((key) => !closing.has(key));
    expect(chosen, "some result should be a section that is not a chapter's last").toBeGreaterThan(-1);
    await results.nth(chosen).click();
    await expectParkedOn(section(page, targets[chosen]!.split("#")[1]!), "a search result");
  });
});
