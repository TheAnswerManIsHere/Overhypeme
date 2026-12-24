/**
 * The keyboard foundation in a real browser (Issue #1596, plan
 * PLAN_ACCESSIBILITY.md, increment 1): the skip link, focus moving to the new
 * page's heading on navigation and staying in an arrived-at section, a visible
 * focus indicator, a hand-built window holding and returning focus and closing
 * on Escape, and reduced motion. The helpers' edge cases are
 * src/lib/focusFoundation.test.tsx.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`, with the dev stack
 * up and the E2E accounts seeded.
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const DESKTOP = { width: 1280, height: 900 };

async function publicPages(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: 701, text: "{NAME} out-stared the sun." })] });
}

test.describe("Keyboard foundation", () => {
  test("the first Tab reaches a visible skip link, and it moves focus to the page's content", async ({ page }) => {
    await publicPages(page);
    await page.goto("/goat");
    await expect(page.getByRole("heading", { level: 3, name: /out-stared the sun/i })).toBeVisible();
    const skip = page.getByTestId("skip-link");
    await expect(skip).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await expect(skip).toHaveText("Skip to main content");
    await page.keyboard.press("Enter");
    await expect(page.locator("main#main-content")).toBeFocused();
    // The address is unchanged: no route reads a fragment.
    expect(new URL(page.url()).hash).toBe("");
  });

  test("following a link moves focus to the new page's main heading, and the focus indicator shows", async ({ page }) => {
    await publicPages(page);
    await page.goto("/");
    await page.waitForURL((u) => u.pathname === "/goat");
    const link = page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" });
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/fresh");
    const heading = page.getByRole("heading", { level: 1, name: "Freshly Minted facts" });
    await expect(heading).toBeFocused();

    // Tab onward and the next control shows the indicator: a 2px outline in the ring colour.
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement as Element);
      const ring = (document.activeElement as Element).matches(":focus-visible");
      return { ring, style: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow };
    });
    expect(outline.ring).toBe(true);
    expect(outline.style !== "none" || outline.shadow !== "none", `no visible indicator: ${JSON.stringify(outline)}`).toBe(true);
  });

  test("arriving at a Profile section puts focus in that section, not at the page's top", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await page.goto("/goat");
    await expect(page.getByRole("heading", { level: 1, name: "G.O.A.T facts" })).toBeAttached();
    // An in-app navigation, as a link inside the app makes it.
    await page.evaluate(() => {
      window.history.pushState(null, "", "/profile#membership");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(page.locator("section#membership")).toBeFocused({ timeout: 15_000 });
  });

  test("arriving at the credit pack from the same page, and again, puts focus on it each time", async ({ page }) => {
    await publicPages(page);
    await page.goto("/pricing");
    await expect(page.getByRole("heading", { level: 1, name: /keep overhyping/i })).toBeVisible();
    const credits = page.locator("#credits");
    for (let i = 0; i < 2; i++) {
      await page.getByRole("heading", { level: 1 }).click();
      // Only the fragment changes, as the header's credits chip changes it.
      await page.evaluate(() => {
        window.history.pushState(null, "", "/pricing#credits");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await expect(credits, `arrival ${i + 1}`).toBeFocused();
    }
  });

  test("a making page is a page: its heading takes focus on arrival, and Tab goes on through it, held by nothing", async ({ page }) => {
    await publicPages(page);
    // A builder is for members: signed out, it opens Create account (Issue #1731, version 3).
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(page, { facts: [factDetail({ id: 702, text: "{NAME} out-ran the weekend." })] });
    await page.goto("/facts/702");
    await page.getByTestId("fact-make-meme").click();
    await expect(page.getByRole("heading", { level: 1, name: "Build your meme" })).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("making-help"), "on to the row's next control").toBeFocused();
    for (let i = 0; i < 4 && !(await page.getByTestId("skip-link").evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Shift+Tab");
    await expect(page.getByTestId("skip-link"), "and back out of the page's own part").toBeFocused();
  });

  test("a hand-built window takes focus, keeps Tab inside, closes on Escape and gives focus back", async ({ page, context }) => {
    await page.setViewportSize(DESKTOP);
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    await page.goto("/admin/users");
    // The member sheet (PLAN_ADMIN_USERS_SUPPORT.md): opened from a search result.
    await page.getByTestId("member-search").fill("e2e-");
    const opener = page.getByTestId("member-result").first();
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByTestId("member-sheet");
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((d) => d.contains(document.activeElement)), `Tab ${i + 1} left the window`).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("with reduced motion asked for, transitions and animations finish at once and scrolling jumps", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await publicPages(page);
    await page.goto("/goat");
    await expect(page.getByRole("heading", { level: 3, name: /out-stared the sun/i })).toBeVisible();
    const motion = await page.evaluate(() => {
      const animated = [...document.querySelectorAll<HTMLElement>("[class*='duration-'], [class*='animate-']")]
        .filter((el) => !el.classList.contains("animate-spin"));
      const longest = Math.max(0, ...animated.map((el) => {
        const s = getComputedStyle(el);
        return Math.max(parseFloat(s.transitionDuration) || 0, parseFloat(s.animationDuration) || 0);
      }));
      return { count: animated.length, longest, scroll: getComputedStyle(document.documentElement).scrollBehavior };
    });
    expect(motion.count, "the page has animated elements to check").toBeGreaterThan(0);
    expect(motion.longest).toBeLessThan(0.001);
    expect(motion.scroll).toBe("auto");
  });

  // Issue #1843: Safari's engine drew the support form's dropdown as a white
  // box with light text on the dark page, because the site never told the
  // browser it is dark. The controls the browser draws itself follow the
  // declared colour scheme; embedded frames keep the normal one, or the
  // browser paints a white backdrop behind the comment check and the payment form.
  test("the browser is told the site is dark, so the controls it draws itself are dark, and embedded frames are left as they were", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedIdentity(page);
    await page.goto("/support");
    const dropdown = page.locator("#support-category");
    await expect(dropdown).toBeVisible();
    const schemes = await dropdown.evaluate((select) => {
      const frame = document.createElement("iframe");
      document.body.append(frame);
      const found = {
        page: getComputedStyle(document.documentElement).colorScheme,
        dropdown: getComputedStyle(select).colorScheme,
        frame: getComputedStyle(frame).colorScheme,
      };
      frame.remove();
      return found;
    });
    expect(schemes).toEqual({ page: "dark", dropdown: "dark", frame: "normal" });
  });
});
