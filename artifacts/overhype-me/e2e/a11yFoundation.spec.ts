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

/** What has keyboard focus, as a short description. */
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return "body";
  return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} ${(el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}`;
});

test.describe("Keyboard foundation", () => {
  test("the first Tab reaches a visible skip link, and it moves focus to the page's content", async ({ page }) => {
    await publicPages(page);
    await page.goto("/top-facts");
    await expect(page.getByRole("heading", { level: 1, name: /everyone's memeing/i })).toBeVisible();
    const skip = page.getByTestId("skip-link");
    await expect(skip).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await expect(skip).toHaveText("Skip to main content");
    await page.keyboard.press("Enter");
    expect(await focused(page)).toMatch(/^main#main-content/);
    // The address is unchanged: no route reads a fragment.
    expect(new URL(page.url()).hash).toBe("");
  });

  test("following a link moves focus to the new page's main heading, and the focus indicator shows", async ({ page }) => {
    await publicPages(page);
    await page.goto("/");
    const link = page.getByRole("link", { name: "Top Facts", exact: true }).filter({ visible: true }).first();
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/top-facts");
    const heading = page.getByRole("heading", { level: 1, name: /everyone's memeing/i });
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
    await page.goto("/top-facts");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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

  test("a window that opens on itself keeps Shift+Tab inside it", async ({ page }) => {
    await publicPages(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: 702, text: "{NAME} out-ran the weekend." })] });
    await page.goto("/facts/702/meme");
    const builder = page.getByRole("dialog", { name: "Meme builder" });
    await expect(builder).toBeVisible();
    await expect(builder).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    expect(await builder.evaluate((d) => d.contains(document.activeElement) && document.activeElement !== d), "Shift+Tab from the window lands on its last control").toBe(true);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await builder.evaluate((d) => d.contains(document.activeElement)), `Shift+Tab ${i + 2} left the window`).toBe(true);
    }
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
    await page.goto("/top-facts");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
});
