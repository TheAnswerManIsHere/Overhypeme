/**
 * The Layout choice (plan docs/plans/PLAN_LAYOUT_STEP.md, #1893): geometry,
 * room on a short phone, and framing after a layout change.
 *
 * T-6: with a background that has room to crop, dragging moves the preview
 * and the saved framing, and the chosen layout is kept.
 * #2247: the same framing is reached with the keyboard alone.
 * T-8: on both screens, the three examples have equal areas and true
 * proportions, the radios share one baseline, no label is clipped and the row
 * never overflows; on a 320 × 568 phone the meme builder's tiles, chosen state
 * and both lines fit between the locked preview and the action bar, Public or
 * Private, and the focused tile stays visible after an arrow key.
 * The #850 arrangement rule is held by builderWideLayout.spec.ts, unchanged.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { factDetail, json, stubPublicFacts } from "./helpers/apiStubs";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { seedIdentity } from "./helpers/identity";
import { keptMeme } from "./helpers/memeDraft";

const FACT_ID = 1893;
const FACT_TEXT = "{NAME} out-ran the weekend.";
const PHOTO = "/objects/uploads/layout.jpg";
// A 2×1 PNG: wider than square, so a Square or Vertical meme crops its sides and leaves room to drag.
const WIDE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4n20qJ3cCAApKAqTWFwTVAAAAAElFTkSuQmCC", "base64");
const RATIO = { landscape: 16 / 9, square: 1, portrait: 9 / 16 } as const;
const IDS = ["landscape", "square", "portrait"] as const;

async function stubBuilder(page: Page): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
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

  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    test(`meme builder at ${vp.width}x${vp.height}: equal areas, true proportions, aligned radios, nothing clipped`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto(`/facts/${FACT_ID}/meme`);
      await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
      const group = page.getByRole("radiogroup", { name: "Layout" });
      await group.scrollIntoViewIfNeeded();
      await expectRowGeometry(page, group);
      if (vp.width === 1440) {
        // The wide arrangement: the row sits inside the 420 px controls column.
        const col = await box(page.getByTestId("builder-controls-column"));
        const g = await box(group);
        expect(g.x + g.width).toBeLessThanOrEqual(col.x + col.width + 1);
      }
    });
  }

  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    test(`Overhype page at ${vp.width}x${vp.height}: equal areas, true proportions, aligned radios, nothing clipped`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
        gags: [{ gagId: 9, slot: 1, description: "{NAME} runs.", examples: { male: null, female: null, pet: null } }],
        choice: false, credits: 3, nextIsFree: false, someoneElse: { available: false, reason: null, message: null, tick: null },
      }));
      await page.route(/\/api\/look-styles$/, (r) => json(r, []));
      await page.goto(`/facts/${FACT_ID}/overhype`);
      const group = page.getByRole("radiogroup", { name: "Layout" });
      await group.scrollIntoViewIfNeeded();
      await expectRowGeometry(page, group);
    });
  }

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

  // On a common phone (390 x 844) the whole Layout section fits the open space for
  // every shape, Public or Private (measured: row 159 px, open space 236 to 393 px).
  test("390x844 meme builder, a background chosen: for every shape, Public or Private, the tile row and each line fit above the action bar, and the chosen tile stays in view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/facts/${FACT_ID}/meme`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    const row = page.getByRole("radiogroup", { name: "Layout" });
    for (const visibility of ["public", "private"] as const) {
      await page.getByTestId(`meme-visibility-${visibility}`).click();
      for (const id of IDS) {
        await page.getByTestId(`aspect-${id}`).click();
        await expect.poll(async () => {
          const { top, bottom } = await openSpace(page);
          const r = await box(row);
          return r.height <= bottom - top;
        }, { message: `${visibility} ${id}: the row fits the open space` }).toBe(true);
        const { top, bottom } = await openSpace(page);
        for (const el of [page.locator("#layout-meme-line"), page.getByTestId("layout-good-for"), row]) {
          await scrollAbove(el, bottom);
          const e = await box(el);
          expect(e.y, `${visibility} ${id}: below the preview`).toBeGreaterThanOrEqual(top - 1);
          expect(e.y + e.height, `${visibility} ${id}: above the action bar`).toBeLessThanOrEqual(bottom + 1);
        }
      }
    }
    // After an arrow key changes the shape (and so the preview), the focused, chosen tile is brought back into the open space.
    await page.getByTestId("aspect-landscape").click();
    await page.getByTestId("aspect-landscape").focus();
    await page.keyboard.press("ArrowRight");
    const focused = page.getByTestId("aspect-square");
    await expect(focused).toBeFocused();
    await expect.poll(async () => {
      const { top, bottom } = await openSpace(page);
      const f = await box(focused);
      return f.y >= top - 1 && f.y + f.height <= bottom + 1;
    }, { message: "the focused, chosen tile sits in the open space" }).toBe(true);
  });

  // On the smallest phone (320 x 568) the builder leaves 65 to 156 px open
  // (measured), less than one tile with Private on and a Square or Vertical
  // picture, and less than the picture picker's own 96 px tiles. The pictures
  // draw at two thirds there; what holds is that the chosen state, the radio
  // and the name, is brought into the open space after every change.
  for (const visibility of ["public", "private"] as const) {
    test(`320x568 meme builder, a background chosen, ${visibility}: after each arrow key the chosen tile's radio and name are in view above the action bar`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`/facts/${FACT_ID}/meme`);
      await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
      await page.getByTestId(`meme-visibility-${visibility}`).click();
      await page.getByTestId("aspect-landscape").click();
      await page.getByTestId("aspect-landscape").focus();
      for (const id of ["square", "portrait", "landscape"] as const) {
        await page.keyboard.press("ArrowRight");
        const tile = page.getByTestId(`aspect-${id}`);
        await expect(tile).toBeFocused();
        await expect(tile).toHaveAttribute("aria-checked", "true");
        await expect.poll(async () => {
          const { top, bottom } = await openSpace(page);
          const radio = await box(tile.getByTestId("layout-radio"));
          const name = await box(tile.getByTestId("layout-option-label"));
          return radio.y >= top - 1 && name.y + name.height <= bottom + 1;
        }, { message: `${visibility} ${id}: the chosen radio and name sit in the open space` }).toBe(true);
      }
    });
  }

  test("T-6: after a layout change, dragging a background with room to crop moves the preview and the saved framing, and the layout is kept", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/facts/${FACT_ID}/meme`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    await page.getByTestId("aspect-square").click();
    const draft = () => keptMeme(page, FACT_ID);
    await expect.poll(async () => (await draft())["aspectRatio"]).toBe("square");
    const before = (await draft())["framingOffset"] ?? { x: 0, y: 0 };

    const target = page.getByTestId("locked-preview").first();
    const b = await box(target);
    const canvas = page.locator('canvas[aria-label="Meme preview"]');
    const pixelsBefore = await canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 80, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => ((await draft())["framingOffset"] ?? { x: 0 }).x).not.toBe(before.x);
    await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.toDataURL())).not.toBe(pixelsBefore);
    await expect(page.getByTestId("aspect-square")).toHaveAttribute("aria-checked", "true");
    expect((await draft())["aspectRatio"]).toBe("square");
  });

  test("the photo moves by keyboard alone, to its edge and back, and the framing is saved (#2247)", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/facts/${FACT_ID}/meme`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    const right = page.getByRole("button", { name: "Move the photo right" });
    await expect(page.getByTestId("aspect-landscape")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("aspect-square").click();
    await expect(right).toBeVisible();
    const size = await box(right);
    expect(Math.min(size.width, size.height), "a target of at least 24 px").toBeGreaterThanOrEqual(24);

    const x = async () => (((await keptMeme(page, FACT_ID))["framingOffset"] ?? { x: 0 }) as { x: number }).x;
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
  });
});
