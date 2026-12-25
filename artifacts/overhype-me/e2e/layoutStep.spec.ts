/**
 * The Layout choice (plan docs/plans/PLAN_LAYOUT_STEP.md, #1893): geometry,
 * room on a short phone, and framing after a layout change.
 *
 * T-6 and #2247: with a background that has room to crop, a drag, or the
 * keyboard alone, moves the preview and the saved framing, by as much as the
 * finger did, and the chosen layout is kept.
 * T-8: on both screens, the three examples have equal areas and true
 * proportions, the radios share one baseline, no label is clipped and the row
 * never overflows; on the smallest phone a tapped tile is brought back between
 * the locked preview and the action bar when the preview takes its shape and
 * moves the page.
 * What the choice says and does is AspectRatioToggle.test.tsx's.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { factDetail, json, stubPublicFacts } from "./helpers/apiStubs";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { seedIdentity } from "./helpers/identity";
import { keptOverhype } from "./helpers/overhypeDraft";

const FACT_ID = 1893;
const FACT_TEXT = "{NAME} out-ran the weekend.";
const PHOTO = "/objects/uploads/layout.jpg";
// A 2×1 PNG: wider than square, so a Square or Vertical Overhype crops its sides and leaves room to drag.
const WIDE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4n20qJ3cCAApKAqTWFwTVAAAAAElFTkSuQmCC", "base64");
const RATIO = { landscape: 16 / 9, square: 1, portrait: 9 / 16 } as const;
const IDS = ["landscape", "square", "portrait"] as const;

async function stubBuilder(page: Page): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, {
    uploads: [{
      objectPath: PHOTO, width: 1600, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z",
      transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false,
    }],
    nextCursor: null,
  }));
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: WIDE_PNG }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [], credits: 2 }));
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  expect(b, "element should be laid out").not.toBeNull();
  return b!;
}

/** The row's geometry: equal areas, true proportions, one baseline for the radios, nothing clipped or overflowing. */
async function expectRowGeometry(page: Page, group: Locator): Promise<void> {
  await expect(group).toBeVisible();
  const areas: number[] = [];
  for (const id of IDS) {
    const tile = page.getByTestId(`aspect-${id}`);
    const pic = await box(tile.getByTestId("layout-example"));
    areas.push(pic.width * pic.height);
    expect(Math.abs(pic.width / pic.height - RATIO[id]) / RATIO[id], `${id} proportions`).toBeLessThan(0.02);
    const label = tile.getByTestId("layout-option-label");
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${id} label not clipped`).toBe(true);
    const lb = await box(label);
    const tb = await box(tile);
    expect(lb.x).toBeGreaterThanOrEqual(tb.x - 1);
    expect(lb.x + lb.width).toBeLessThanOrEqual(tb.x + tb.width + 1);
  }
  const max = Math.max(...areas);
  const min = Math.min(...areas);
  expect((max - min) / max, `areas ${areas.map(Math.round).join(", ")}`).toBeLessThan(0.05);
  // Every radio read in one frame: separate reads straddle a scroll still
  // settling, and under load their offsets differ by the scroll between them
  // (CI Phase 2a, Issue #1971). Same tolerance, read at one instant.
  const radioYs = await group.evaluate((el, ids) => ids.map((id) => {
    const radio = el.querySelector(`[data-testid="aspect-${id}"] [data-testid="layout-radio"]`);
    if (!radio) throw new Error(`no layout radio for ${id}`);
    return radio.getBoundingClientRect().top;
  }), [...IDS]);
  expect(Math.max(...radioYs) - Math.min(...radioYs), `radio tops ${radioYs.map(Math.round).join(", ")}`).toBeLessThanOrEqual(1);
  const g = await box(group);
  const last = await box(page.getByTestId("aspect-portrait"));
  expect(last.x + last.width).toBeLessThanOrEqual(g.x + g.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("The Layout choice (plan PLAN_LAYOUT_STEP.md)", () => {
  // One form sign-in for the file, reused by every test: an account may sign
  // in 30 times in 15 minutes (as builderWideLayout.spec.ts explains).
  let session: Session;
  test.beforeAll(async ({ browser }, testInfo) => {
    const { baseURL, storageState } = testInfo.project.use;
    const context = await browser.newContext({ baseURL, storageState });
    await signInThroughForm(await context.newPage(), PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    session = await context.storageState();
    await context.close();
  });
  test.use({ storageState: async ({}, use) => { await use(session); } });
  test.beforeEach(async ({ page }) => {
    await seedIdentity(page);
    await stubBuilder(page);
  });

  test("the row keeps equal areas, true proportions and aligned radios, with nothing clipped, in the builder on a computer and two phones and on the Overhype page on the smallest", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/facts/${FACT_ID}/overhype`);
    await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
    const group = page.getByRole("radiogroup", { name: "Layout" });
    const heights: number[] = [];
    for (const [vp, layout] of [[{ width: 1440, height: 900 }, "wide"], [{ width: 390, height: 844 }, "stacked"], [{ width: 320, height: 568 }, "stacked"]] as const) {
      await test.step(`the builder at ${vp.width}x${vp.height}`, async () => {
        await page.setViewportSize(vp);
        await expect(page.locator(`[data-layout="${layout}"]`)).toBeVisible();
        await group.scrollIntoViewIfNeeded();
        await expectRowGeometry(page, group);
        heights.push((await box(group)).height);
      });
    }
    expect(heights[2], "a short phone draws the pictures smaller, to leave room for the rest").toBeLessThan(heights[1] * 0.85);
    await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
      gags: [{ gagId: 9, slot: 1, description: "{NAME} runs.", examples: { male: null, female: null, pet: null } }],
      choice: false, credits: 3, nextIsFree: false, someoneElse: { available: false, reason: null, message: null, tick: null },
    }));
    await page.route(/\/api\/look-styles$/, (r) => json(r, []));
    await page.goto(`/facts/${FACT_ID}/ai-image`);
    await group.scrollIntoViewIfNeeded();
    await expectRowGeometry(page, group);
  });

  /** The open space between the locked preview's foot and the locked make button's top. */
  async function openSpace(page: Page) {
    const preview = await box(page.getByTestId("locked-preview"));
    const bar = await box(page.getByTestId("making-foot"));
    return { top: preview.y + preview.height, bottom: bar.y };
  }

  /** Scroll the page until `el`'s bottom sits just above the action bar. */
  async function scrollAbove(el: Locator, bottom: number) {
    await el.evaluate((node, gapBottom) => {
      window.scrollBy({ top: node.getBoundingClientRect().bottom - gapBottom, behavior: "instant" });
    }, bottom - 4);
  }

  // On the smallest phone (320 x 568) the builder leaves 65 to 156 px open
  // (measured), less than one tile with Private on and a Square or Vertical
  // picture, and less than the picture picker's own 96 px tiles. The pictures
  // draw at two thirds there; what holds is that the chosen state, the radio
  // and the name, is brought into the open space after every change.
  //
  // Tapped, and without scroll anchoring, as on an iPhone: Chromium keeps a tile
  // in place by itself when the preview above it grows, and scrolls to one an
  // arrow key focuses, so either way the test passed with ours gone (Issue #1971).
  test("320x568 Overhype builder, a background chosen, Public or Private: a tapped tile is brought back above the action bar as the preview takes its shape", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(`/facts/${FACT_ID}/overhype`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
    for (const visibility of ["public", "private"] as const) {
      await page.getByTestId(`overhype-visibility-${visibility}`).click();
      for (const id of ["portrait", "landscape", "square", "landscape"] as const) {
        const tile = page.getByTestId(`aspect-${id}`);
        // At the foot of the open space, where a taller preview pushes it under the bar.
        await scrollAbove(tile, (await openSpace(page)).bottom);
        const at = await box(tile);
        await page.mouse.click(at.x + at.width / 2, at.y + at.height - 16);
        await expect(tile).toHaveAttribute("aria-checked", "true");
        await expect.poll(async () => {
          const { top, bottom } = await openSpace(page);
          const radio = await box(tile.getByTestId("layout-radio"));
          const name = await box(tile.getByTestId("layout-option-label"));
          return radio.y >= top - 1 && name.y + name.height <= bottom + 1;
        }, { message: `${visibility} ${id}: the chosen radio and name sit in the open space` }).toBe(true);
      }
    }
  });

  test("T-6: after a layout change the photo is moved by a drag, as far as the finger went, then by keyboard alone to its edge and back, and the framing and layout are saved (#2247)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/facts/${FACT_ID}/overhype`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    const right = page.getByRole("button", { name: "Move the photo right" });
    await page.getByTestId("aspect-square").click();
    await expect(right).toBeVisible();
    const kept = async () => (await keptOverhype(page, FACT_ID)) as { aspectRatio?: string; framingOffset?: { x: number; y: number } };
    const x = async () => (await kept()).framingOffset?.x ?? 0;
    await expect.poll(async () => (await kept()).aspectRatio).toBe("square");
    expect(await x()).toBe(0);

    const canvas = page.locator('canvas[aria-label="Overhype preview"]');
    const pixels = () => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    const before = await pixels();
    const b = await box(canvas);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
    // A Square Overhype is drawn 1080 px wide.
    await expect.poll(x, "the photo moved as far as the finger, on the Overhype").toBeCloseTo((80 * 1080) / b.width, -1);
    await expect.poll(pixels, "the preview shows it").not.toBe(before);

    const size = await box(right);
    expect(Math.min(size.width, size.height), "a target of at least 24 px").toBeGreaterThanOrEqual(24);
    await right.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press("Enter");
    await expect(right).toHaveAttribute("aria-disabled", "true");
    await expect(right, "focus stays at the edge").toBeFocused();
    await expect.poll(x, "half of what a 2:1 photo overhangs a 1080 px square").toBeCloseTo(540, 0);
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Move the photo left" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect.poll(x).toBeCloseTo(486, 0);
    await expect(right).toHaveAttribute("aria-disabled", "false");
    expect((await kept()).aspectRatio, "the layout is kept").toBe("square");
  });
});
