/**
 * Issue #850 — the meme builder uses the full screen on iPad and desktop.
 *
 * The builder lays the preview and the controls side by side, or stacks the
 * preview above them, whichever shows the picture larger (amendment 1). A
 * short sideways screen is always side by side, there is no resize handle, and
 * turning the screen chooses afresh (amendment 2). Side by side, the preview
 * fills everything left of a scrolling controls column and "Make my meme" sits
 * at the column's foot. Geometry and reachability are checked here; whether it
 * feels right is David's UAT.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { boxOf } from "./helpers/box";

const WIDE_VIEWPORTS = [
  { name: "iPad landscape", width: 1180, height: 820 },
  { name: "desktop", width: 1440, height: 900 },
];
const NARROW_VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "iPad portrait", width: 820, height: 1180 },
];
const RATIOS = ["landscape", "square", "portrait"] as const;
const FACT_TEXT = "{NAME} out-ran the weekend.";

async function openBuilder(page: Page, factId: number): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: FACT_TEXT })] });
  await page.goto(`/facts/${factId}/meme`);
  await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
}

const box = (locator: Locator) => boxOf(locator);

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("Meme builder on wide screens (Issue #850)", () => {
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

  for (const vp of WIDE_VIEWPORTS) {
    test(`${vp.name} (${vp.width}x${vp.height}): preview beside the controls, filling its area for every ratio`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedIdentity(page);
      await openBuilder(page, 850);

      await expect(page.locator('[data-layout="wide"]')).toBeVisible();
      const previewCol = await box(page.getByTestId("builder-preview-column"));
      const controlsCol = await box(page.getByTestId("builder-controls-column"));
      expect(previewCol.x + previewCol.width).toBeLessThanOrEqual(controlsCol.x + 1);
      // The wide layout has no resize handle (Q25: 1).
      await expect(page.getByTestId("locked-preview-resize-handle")).toHaveCount(0);

      const area = page.getByTestId("locked-preview-area");
      const canvas = page.locator('canvas[aria-label="Meme preview"]');
      for (const ratio of RATIOS) {
        await page.getByTestId(`aspect-${ratio}`).click();
        await expect(page.getByTestId(`aspect-${ratio}`)).toHaveAttribute("aria-checked", "true");
        await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(100);
        const a = await box(area);
        const c = await box(canvas);
        // Inside its area…
        expect(c.x).toBeGreaterThanOrEqual(a.x - 1);
        expect(c.y).toBeGreaterThanOrEqual(a.y - 1);
        expect(c.x + c.width).toBeLessThanOrEqual(a.x + a.width + 1);
        expect(c.y + c.height).toBeLessThanOrEqual(a.y + a.height + 1);
        // …and reaching its full width or its full height (2px border, 2px rounding).
        const fillsWidth = a.width - c.width <= 4;
        const fillsHeight = a.height - c.height <= 4;
        expect(fillsWidth || fillsHeight, `${ratio}: canvas ${c.width}x${c.height} in area ${a.width}x${a.height}`).toBe(true);
        // …in proportion.
        const expected = ratio === "landscape" ? 1280 / 720 : ratio === "square" ? 1 : 720 / 1280;
        expect(Math.abs(c.width / c.height - expected)).toBeLessThan(0.03);
      }
    });
  }

  // Issue #850, amendment 2 (Astra C8): the same reach on a small phone on its
  // side, where David's T1b found no controls in view.
  for (const vp of [
    { name: "iPad on its side", width: 1180, height: 820, factId: 851 },
    { name: "small phone on its side", width: 667, height: 375, factId: 861 },
  ]) {
    test(`${vp.name} (${vp.width}x${vp.height}): the page scrolls the controls past the preview, and Make my meme stays in view with Advanced options open and Private chosen`, async ({ page }) => {
      await page.setViewportSize(vp);
      await openBuilder(page, vp.factId);
      await expect(page.locator('[data-layout="wide"]')).toBeVisible();

      await page.getByTestId("meme-visibility-private").click();
      await page.getByTestId("adjust-text-trigger").click();
      await page.getByTestId("advanced-options-trigger").click();

      const canvas = page.locator('canvas[aria-label="Meme preview"]');
      const before = await box(canvas);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

      // The preview did not move with the controls.
      const after = await box(canvas);
      expect(after.y).toBeCloseTo(before.y, 0);
      expect(after.height).toBeCloseTo(before.height, 0);

      // Make my meme is fully on screen, and the last control clears it.
      const action = page.getByTestId("making-foot");
      const actionBox = await box(action);
      expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(vp.height + 1);
      await expect(page.getByRole("button", { name: "Make my meme" })).toBeInViewport();
      const lastBox = await box(page.getByTestId("watermark-checkbox"));
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(actionBox.y + 1);
      // The action spans the controls column only, never the preview.
      const controlsCol = await box(page.getByTestId("builder-controls-column"));
      expect(actionBox.x).toBeGreaterThanOrEqual(controlsCol.x - 1);
    });
  }

  for (const vp of NARROW_VIEWPORTS) {
    test(`${vp.name} (${vp.width}x${vp.height}) keeps the stacked layout, with no resize handle`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await seedIdentity(page);
      await openBuilder(page, 852);
      await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
      await expect(page.getByTestId("locked-preview-resize-handle")).toHaveCount(0);
      await expect(page.getByTestId("builder-controls-column")).toHaveCount(0);
      // The preview sits above the controls.
      const canvas = await box(page.locator('canvas[aria-label="Meme preview"]'));
      const controls = await box(page.getByTestId("caption-who-me"));
      expect(canvas.y + canvas.height).toBeLessThanOrEqual(controls.y + 1);
    });
  }

  // Issue #850, amendment 1 (Q31: 1): whichever arrangement shows the picture
  // larger wins. A big iPad held upright stacks a landscape picture (much
  // wider there) and puts a portrait one beside the controls.
  test("big iPad upright: a landscape picture stacks and spans the width, a portrait one goes side by side", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1366 });
    await seedIdentity(page);
    await openBuilder(page, 856);
    const canvas = page.locator('canvas[aria-label="Meme preview"]');

    await page.getByTestId("aspect-landscape").click();
    await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
    await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(900);

    await page.getByTestId("aspect-portrait").click();
    await expect(page.locator('[data-layout="wide"]')).toBeVisible();
    // Side by side, it fills its area's width or its height.
    await expect.poll(async () => {
      const a = await page.getByTestId("locked-preview-area").boundingBox();
      const c = await canvas.boundingBox();
      if (!a || !c) return false;
      return a.width - c.width <= 4 || a.height - c.height <= 4;
    }).toBe(true);
  });

  // Codex F2 on PR #1258: the stacked canvas stops at its own 1280 px, so
  // the layout choice counts that ceiling. Where it binds, side by side wins.
  test("on a very large upright screen the stacked picture stops at 1280 px, and the choice counts that", async ({ page }) => {
    await seedIdentity(page);
    await page.setViewportSize({ width: 1600, height: 2400 });
    await openBuilder(page, 860);
    const canvas = page.locator('canvas[aria-label="Meme preview"]');
    await page.getByTestId("aspect-landscape").click();
    // Side by side would be 1130 px; stacked is capped at the canvas's 1280.
    await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
    await expect.poll(async () => Math.round((await canvas.boundingBox())?.width ?? 0)).toBe(1280);

    // At 1920 wide, stacked would still be 1280 but side by side gives 1450.
    await page.setViewportSize({ width: 1920, height: 2400 });
    await expect(page.locator('[data-layout="wide"]')).toBeVisible();
    await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(1400);
  });

  // Issue #850, amendment 2: David's T1b. Opened upright with a tall preview
  // height left by the old resize handle, then turned, the phone stayed
  // stacked. Now the stored height is deleted and a turn chooses afresh.
  test("a phone opened upright and turned sideways goes side by side, even with a height the old handle left behind", async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await seedIdentity(page);
    await page.addInitScript(() => window.localStorage.setItem("mbfo_locked_preview_max_h", "400"));
    await openBuilder(page, 862);
    for (const r of RATIOS) {
      await page.setViewportSize({ width: 393, height: 852 });
      await page.getByTestId(`aspect-${r}`).click();
      await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
      await page.setViewportSize({ width: 852, height: 393 });
      await expect(page.locator('[data-layout="wide"]'), r).toBeVisible();
    }
    expect(await page.evaluate(() => window.localStorage.getItem("mbfo_locked_preview_max_h"))).toBeNull();
  });

  // Astra C8: a desktop window too narrow for both columns stacks, with the
  // picture visible and nothing wider than the window.
  test("a short window too narrow for two columns stacks, with the picture visible and nothing off the side", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 480 });
    await seedIdentity(page);
    await openBuilder(page, 863);
    for (const r of RATIOS) {
      await page.getByTestId(`aspect-${r}`).click();
      await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
      await expect.poll(async () => (await page.locator('canvas[aria-label="Meme preview"]').boundingBox())?.width ?? 0).toBeGreaterThan(50);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    }
  });

  // David, 2026-11-24: a phone held sideways is too short to stack; the
  // picture goes beside the controls, for every shape.
  test("a phone on its side puts the picture beside the controls for every shape", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await seedIdentity(page);
    await openBuilder(page, 858);
    for (const r of ["landscape", "square", "portrait"]) {
      await page.getByTestId(`aspect-${r}`).click();
      await expect(page.locator('[data-layout="wide"]')).toBeVisible();
    }
    await expect(page.getByRole("button", { name: "Make my meme" })).toBeInViewport();
  });

  test("turning the screen keeps the choices made", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await seedIdentity(page);
    await openBuilder(page, 853);

    await page.getByTestId("aspect-square").click();
    await page.getByTestId("advanced-options-trigger").click();
    const colorButtons = page.getByRole("button", { name: /^Text color / });
    const chosen = colorButtons.nth(2);
    const chosenLabel = await chosen.getAttribute("aria-label");
    await chosen.click();
    await expect(chosen).toHaveClass(/border-\[#ff6b35\]/);

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
    await expect(page.getByTestId("aspect-square")).toHaveAttribute("aria-checked", "true");

    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.locator('[data-layout="wide"]')).toBeVisible();
    await expect(page.getByTestId("aspect-square")).toHaveAttribute("aria-checked", "true");
    // The Advanced options panel stayed open through both turns, and the colour is still the one chosen.
    await expect(page.getByTestId("advanced-options-trigger")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { name: chosenLabel! })).toHaveClass(/border-\[#ff6b35\]/);
  });

  // PR #1252's build report: turning the screen must not rebuild the builder's
  // parts, or a photo still uploading would be lost with its panel.
  test("turning the screen rebuilds nothing: the photo panel and an open options panel are the same elements", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await seedIdentity(page);
    await openBuilder(page, 855);
    await page.getByTestId("advanced-options-trigger").click();

    // The member's photo picker (a builder is for members, Issue #1731, version 3).
    const photoPanel = await page.locator('[data-testid^="picker-tab-"]').first().elementHandle();
    const optionsTrigger = await page.getByTestId("advanced-options-trigger").elementHandle();
    const captionWho = await page.getByTestId("caption-who-me").elementHandle();
    expect(photoPanel && optionsTrigger && captionWho).toBeTruthy();

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.locator('[data-layout="stacked"]')).toBeVisible();
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(page.locator('[data-layout="wide"]')).toBeVisible();

    for (const el of [photoPanel!, optionsTrigger!, captionWho!]) {
      expect(await el.evaluate((node) => node.isConnected)).toBe(true);
    }
    await expect(page.getByTestId("advanced-options-trigger")).toHaveAttribute("aria-expanded", "true");
  });

  // docs/plans/PLAN_MAKING_PAGES.md: the page's own Escape, and nothing of it left behind on the next page.
  test("Escape closes an open tip first and then the builder, whose hold on the document goes with it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: 856, text: FACT_TEXT })] });
    await page.goto("/facts/856");
    const held = () => page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.scrollPaddingTop, s.scrollPaddingBottom, getComputedStyle(document.body).paddingBottom, document.documentElement.style.cssText.includes("--making")]; });
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    const before = await held();
    await page.getByTestId("fact-make-meme").click();
    await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
    expect(await held()).not.toEqual(before);
    await page.getByTestId("meme-visibility-public").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: /^Help: / }).first().click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("meme-builder-wizard"), "the tip's to close, not the page").toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/facts\/856$/);
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    expect(await held()).toEqual(before);
  });
});
