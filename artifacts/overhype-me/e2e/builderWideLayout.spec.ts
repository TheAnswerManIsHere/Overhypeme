/**
 * Issue #850 — the Overhype builder uses the full screen on iPad and desktop.
 *
 * The builder lays the preview and the controls side by side, or stacks the
 * preview above them, whichever shows the picture larger (amendment 1). A
 * short sideways screen is always side by side, there is no resize handle, and
 * turning the screen chooses afresh (amendment 2). Which arrangement each
 * screen and shape gets is `builderLayout.test.ts`'s and how the picture is
 * fitted `LockedPreview.test.tsx`'s; here is what only a laid-out page shows
 * (Issue #1971): the picture filling its area, the parts that stay put while
 * the controls scroll by hand, nothing off the side, and a turn that rebuilds
 * nothing. Whether it feels right is David's UAT.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { boxOf } from "./helpers/box";

const SHAPES = { landscape: 1280 / 720, square: 1, portrait: 720 / 1280 } as const;
const RATIOS = ["landscape", "square", "portrait"] as const;
const FACT_TEXT = "{NAME} out-ran the weekend.";

const canvasOf = (page: Page) => page.locator('canvas[aria-label="Overhype preview"]');
const arrangement = (page: Page, layout: "wide" | "stacked") => expect(page.locator(`[data-layout="${layout}"]`)).toBeVisible();
const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

async function openBuilder(page: Page, factId: number, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: FACT_TEXT })] });
  await page.goto(`/facts/${factId}/overhype`);
  await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
}

async function choose(page: Page, shape: (typeof RATIOS)[number]): Promise<void> {
  await page.getByTestId(`aspect-${shape}`).click();
  await expect(page.getByTestId(`aspect-${shape}`)).toHaveAttribute("aria-checked", "true");
}

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("Overhype builder on wide screens (Issue #850)", () => {
  // A builder is for members: signed out, it opens Create account (Issue
  // #1731, version 3). One form sign-in for the file, its session reused by
  // every test: an account may sign in 30 times in 15 minutes
  // (`api-server/src/routes/localAuth.ts`, LOGIN_EMAIL_MAX), and the shard's
  // other specs sign in as these accounts too.
  let session: Session;
  test.beforeAll(async ({ browser }, testInfo) => {
    const { baseURL, storageState } = testInfo.project.use;
    const context = await browser.newContext({ baseURL, storageState });
    await signInThroughForm(await context.newPage(), PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    session = await context.storageState();
    await context.close();
  });
  test.use({ storageState: async ({}, use) => { await use(session); } });

  test("side by side, the picture fills its area for every shape, on a computer and an iPad, beside a column no wider than its own", async ({ page }) => {
    await openBuilder(page, 850, { width: 1440, height: 900 });
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1180, height: 820 }]) {
      await page.setViewportSize(viewport);
      await arrangement(page, "wide");
      for (const shape of RATIOS) {
        await choose(page, shape);
        const where = `${shape} at ${viewport.width}x${viewport.height}`;
        // Inside its area, reaching its full width or height (2px border, 2px rounding), in proportion.
        await expect.poll(async () => {
          const [a, c] = [await boxOf(page.getByTestId("locked-preview-area")), await boxOf(canvasOf(page))];
          const inside = c.x >= a.x - 1 && c.y >= a.y - 1 && c.x + c.width <= a.x + a.width + 1 && c.y + c.height <= a.y + a.height + 1;
          const full = a.width - c.width <= 4 || a.height - c.height <= 4;
          return inside && full && Math.abs(c.width / c.height - SHAPES[shape]) < 0.03 ? "fills it" : `canvas ${JSON.stringify(c)} in area ${JSON.stringify(a)}`;
        }, where).toBe("fills it");
      }
      const [preview, controls] = [await boxOf(page.getByTestId("builder-preview-column")), await boxOf(page.getByTestId("builder-controls-column"))];
      expect(preview.x + preview.width, "the preview ends where the controls begin").toBeLessThanOrEqual(controls.x + 1);
      expect(preview.y + preview.height, "the preview reaches the foot of the screen").toBeCloseTo(viewport.height, 0);
      expect(controls.width, "the controls' own width, which the choice of arrangement counts on").toBe(420);
    }
  });

  // Issue #850, amendment 2 (Astra C8): the same reach on a small phone on its
  // side, where David's T1b found no controls in view.
  test("side by side, the wheel moves the controls past the preview while Make my Overhype stays in view, and the last control clears it", async ({ page }) => {
    await openBuilder(page, 851, { width: 1180, height: 820 });
    await page.getByTestId("overhype-visibility-private").click();
    await page.getByTestId("adjust-text-trigger").click();
    await page.getByTestId("advanced-options-trigger").click();
    for (const viewport of [{ width: 1180, height: 820 }, { width: 667, height: 375 }]) {
      await page.setViewportSize(viewport);
      await arrangement(page, "wide");
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      const make = page.getByRole("button", { name: "Make my Overhype" });
      const [preview, controls] = [await boxOf(canvasOf(page)), await boxOf(page.getByTestId("builder-controls-column"))];
      // Before the end is reached the button is in view because it is held there, not because the page has ended.
      await expect(make, "in view with the controls at their top").toBeInViewport({ ratio: 1 });
      await page.mouse.move(controls.x + controls.width / 2, viewport.height / 2);
      await expect.poll(async () => {
        await page.mouse.wheel(0, 2000);
        return page.evaluate(() => Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1);
      }, "the controls scroll to their end").toBe(true);
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

      const after = await boxOf(canvasOf(page));
      expect(after.y, "the preview has not moved").toBeCloseTo(preview.y, 0);
      expect(after.height).toBeCloseTo(preview.height, 0);
      await expect(make).toBeInViewport({ ratio: 1 });
      const [foot, last] = [await boxOf(page.getByTestId("making-foot")), await boxOf(page.getByTestId("watermark-checkbox"))];
      expect(last.y + last.height, "the last control clears the button").toBeLessThanOrEqual(foot.y + 1);
      expect(foot.x, "the button spans the controls only, never the preview").toBeGreaterThanOrEqual(controls.x - 1);
    }
  });

  // Issue #850, amendment 1 (Q31: 1) and Codex F2 on PR #1258: whichever
  // arrangement shows the picture larger wins, and the stacked one stops at the
  // canvas's own 1280 px. The rule is a unit test's; that each arrangement
  // draws the size the rule counts on is this one's.
  test("the picture is drawn as large as the choice of arrangement counts on, and a narrow window has nothing off its side", async ({ page }) => {
    await openBuilder(page, 856, { width: 1024, height: 1366 });
    const width = async () => Math.round((await canvasOf(page).boundingBox())?.width ?? 0);
    await arrangement(page, "stacked");
    await expect.poll(width, "a big iPad upright: stacked, across the screen").toBeGreaterThan(900);
    await choose(page, "portrait");
    await arrangement(page, "wide");
    await choose(page, "landscape");

    await page.setViewportSize({ width: 1600, height: 2400 });
    await arrangement(page, "stacked");
    await expect.poll(width, "stacked stops at the canvas's own width").toBe(1280);
    await page.setViewportSize({ width: 1920, height: 2400 });
    await arrangement(page, "wide");
    await expect.poll(width, "side by side is larger there").toBeGreaterThan(1400);

    for (const [viewport, shapes] of [[{ width: 820, height: 1180 }, ["landscape", "square"]], [{ width: 390, height: 480 }, RATIOS]] as const) {
      await page.setViewportSize(viewport);
      for (const shape of shapes) {
        await choose(page, shape);
        await arrangement(page, "stacked");
        await expect.poll(width).toBeGreaterThan(50);
        const picture = await boxOf(canvasOf(page));
        expect(picture.height, `${shape} at ${viewport.width}x${viewport.height}: at most 38% of the screen's height`).toBeLessThanOrEqual(viewport.height * 0.38 + 1);
        expect(await pageWidth(page), `${shape} at ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(viewport.width);
      }
    }
  });

  // David's T1b, and PR #1252's build report: turning the screen chooses afresh
  // and rebuilds nothing, or a photo still uploading would be lost with its panel.
  test("turning a phone goes side by side and back, rebuilding nothing: an open panel, the colour and shape chosen, and the photo panel are the same", async ({ page }) => {
    const [UPRIGHT, SIDEWAYS] = [{ width: 393, height: 852 }, { width: 852, height: 393 }];
    await openBuilder(page, 862, UPRIGHT);
    await choose(page, "square");
    await page.getByTestId("advanced-options-trigger").click();
    const colour = page.getByRole("button", { name: /^Text color / }).nth(2);
    await colour.click();
    // The member's photo picker (a builder is for members, Issue #1731, version 3).
    const parts = await Promise.all([page.getByRole("button", { name: "Upload new" }), page.getByTestId("advanced-options-trigger"), page.getByTestId("caption-who-me")].map((l) => l.elementHandle()));

    for (const [turned, layout] of [[SIDEWAYS, "wide"], [UPRIGHT, "stacked"]] as const) {
      await page.setViewportSize(turned);
      await arrangement(page, layout);
      for (const part of parts) expect(await part!.evaluate((node) => node.isConnected), layout).toBe(true);
      await expect(page.getByTestId("aspect-square")).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("advanced-options-trigger")).toHaveAttribute("aria-expanded", "true");
      await expect(colour).toHaveClass(/border-\[#ff6b35\]/);
    }
  });

  // docs/plans/PLAN_MAKING_PAGES.md: the page's own Escape, and nothing of it left behind on the next page.
  test("Escape closes an open tip first and then the builder, whose hold on the document goes with it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: 856, text: FACT_TEXT, canDrawAiImage: false })] });
    await page.goto("/facts/856");
    const held = () => page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.scrollPaddingTop, s.scrollPaddingBottom, document.documentElement.style.cssText.includes("--making")]; });
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    const before = await held();
    expect(before[2], "nothing of the builder's on another page").toBe(false);
    // Nothing for AI to draw: the button opens the builder on the member's own photo.
    await page.getByTestId("fact-overhype-me").click();
    await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
    // Every part of the hold, so none can be on the fact's page already and pass unnoticed.
    const inside = await held();
    for (const [i, what] of ["the top padding", "the bottom padding", "the measured heights"].entries()) expect(inside[i], what).not.toEqual(before[i]);
    await page.getByTestId("overhype-visibility-public").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: /^Help: / }).first().click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overhype-builder-wizard"), "the tip's to close, not the page").toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/facts\/856$/);
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    expect(await held()).toEqual(before);
  });
});
