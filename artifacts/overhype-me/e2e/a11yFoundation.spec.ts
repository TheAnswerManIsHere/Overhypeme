/**
 * The keyboard foundation in a real browser (Issue #1596, plan
 * PLAN_ACCESSIBILITY.md, increment 1): what only a browser can tell. The skip
 * link is off the screen until the first Tab brings it, and it moves focus past
 * the header without touching the address; a link moves focus to the new
 * page's heading, and the next control shows a ring; a making page is a page,
 * so its heading takes focus and Tab leaves it; and the stylesheet's reduced
 * motion and dark scheme reach the elements they are for.
 *
 * Where focus goes after each kind of arrival is `src/lib/routeFocus.test.tsx`'s,
 * and what a window does with focus is `src/lib/focusFoundation.test.tsx`'s.
 * What each test was seen to notice: docs/tests/BROWSER_TEST_PROOF.md.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`, with the dev stack
 * up and the E2E accounts seeded.
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { boxOf } from "./helpers/box";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

test.use({ viewport: { width: 1280, height: 900 } });

const publicPages = async (page: Page) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: 701, text: "{NAME} out-stared the sun." })] });
};

test("the first Tab brings a skip link that moves focus to the content; a link moves focus to the new page's heading, and the next control shows a ring", async ({ page }) => {
  await publicPages(page);
  await page.goto("/goat");
  await expect(page.getByRole("heading", { level: 3, name: /out-stared the sun/i })).toBeVisible();
  const skip = page.getByTestId("skip-link");
  await expect(skip).not.toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  // On screen, and big enough to read: visually hidden, it is one pixel.
  expect((await boxOf(skip)).height).toBeGreaterThan(20);
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main-content")).toBeFocused();
  // The address is unchanged: no route reads a fragment.
  expect(new URL(page.url()).hash).toBe("");

  await page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => u.pathname === "/fresh");
  await expect(page.getByRole("heading", { level: 1, name: "Freshly Minted facts" })).toBeFocused();
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement as Element);
    return { outline: s.outlineStyle, shadow: s.boxShadow };
  });
  expect(ring.outline !== "none" || ring.shadow !== "none", `no visible indicator: ${JSON.stringify(ring)}`).toBe(true);
});

test("a making page is a page: its heading takes focus on arrival, and Tab goes on through it, held by nothing", async ({ page }) => {
  await publicPages(page);
  // A builder is for members: signed out, it opens Create account (Issue #1731, version 3).
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await page.goto("/facts/701");
  await page.getByTestId("fact-overhype-me").click();
  await page.getByTestId("ai-picture-not-ready-make-overhype").click();
  await expect(page.getByRole("heading", { level: 1, name: "Build your Overhype" })).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("making-help"), "on to the row's next control").toBeFocused();
  const skip = page.getByTestId("skip-link");
  for (let i = 0; i < 4 && !(await skip.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
  await expect(skip, "and back out of the page's own part").toBeFocused();
});

// Issue #1843: Safari's engine drew the support form's dropdown as a white box
// with light text on the dark page, because the site never told the browser it
// is dark. Embedded frames keep the normal scheme, or the browser paints a
// white backdrop behind the comment check and the payment form.
test("with reduced motion asked for, animations and transitions end at once; the browser is told the site is dark, and frames are left as they were", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await seedIdentity(page);
  await page.goto("/support");
  await expect(page.locator("#support-category")).toBeVisible();
  const found = await page.locator("#support-category").evaluate((select) => {
    const add = (tag: string, className: string, motion = "") => {
      const el = document.createElement(tag);
      el.className = className;
      el.style.cssText = motion;
      document.body.append(el);
      return el;
    };
    // An element of our own that moves: which screen has one is not the question.
    const moving = add("div", "", "animation: fadeIn 2s; transition: opacity 2s");
    const spinner = add("div", "animate-spin");
    const frame = add("iframe", "");
    const seconds = (v: string) => parseFloat(v) || 0;
    const result = {
      animation: seconds(getComputedStyle(moving).animationDuration) < 0.001,
      transition: seconds(getComputedStyle(moving).transitionDuration) < 0.001,
      spinnerTurns: seconds(getComputedStyle(spinner).animationDuration) >= 0.5,
      scroll: getComputedStyle(document.documentElement).scrollBehavior,
      page: getComputedStyle(document.documentElement).colorScheme,
      dropdown: getComputedStyle(select).colorScheme,
      frame: getComputedStyle(frame).colorScheme,
    };
    for (const el of [moving, spinner, frame]) el.remove();
    return result;
  });
  expect(found).toEqual({ animation: true, transition: true, spinnerTurns: true, scroll: "auto", page: "dark", dropdown: "dark", frame: "normal" });
});
