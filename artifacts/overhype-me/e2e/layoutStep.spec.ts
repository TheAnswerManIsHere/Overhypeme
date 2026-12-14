/**
 * The Layout choice (plan docs/plans/PLAN_LAYOUT_STEP.md, #1893): geometry,
 * room on a short phone, and framing after a layout change.
 *
 * T-6: with a background that has room to crop, dragging moves the preview
 * and the saved framing, and the chosen layout is kept.
 * T-8: on both screens, the three examples have equal areas and true
 * proportions, the radios share one baseline, no label is clipped and the row
 * never overflows; on a 320 × 568 phone the meme builder's tiles, chosen state
 * and both lines fit between the locked preview and the action bar, Public or
 * Private, and the focused tile stays visible after an arrow key.
 * The #850 arrangement rule is held by builderWideLayout.spec.ts, unchanged.
 */
import { expect, test, type BrowserContext, type Locator, type Page, type Route } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { seedIdentity } from "./helpers/identity";

const FACT_ID = 1893;
const FACT_TEXT = "{NAME} out-ran the weekend.";
const PHOTO = "/objects/uploads/layout.jpg";
// A 2×1 PNG: wider than square, so a Square or Vertical meme crops its sides and leaves room to drag.
const WIDE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4n20qJ3cCAApKAqTWFwTVAAAAAElFTkSuQmCC", "base64");
const RATIO = { landscape: 16 / 9, square: 1, portrait: 9 / 16 } as const;
const IDS = ["landscape", "square", "portrait"] as const;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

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
  const radioYs = await Promise.all(IDS.map(async (id) => (await box(page.getByTestId(`aspect-${id}`).getByTestId("layout-radio"))).y));
  expect(Math.max(...radioYs) - Math.min(...radioYs)).toBeLessThanOrEqual(1);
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

  for (const visibility of ["public", "private"] as const) {
    test(`320x568 meme builder, a background chosen, ${visibility}: the Layout row and both lines fit above the action bar, and focus stays visible`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`/facts/${FACT_ID}/meme`);
      await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
      if (visibility === "private") await page.getByTestId("meme-visibility-private").click();

      const action = await box(page.getByTestId("wizard-primary-action"));
      const preview = await box(page.getByTestId("locked-preview"));
      const top = preview.y + preview.height;
      const bottom = action.y;
      // The tiles and the chosen state fit the open space together; each line can be scrolled into it.
      // The open space is measured, not assumed (Astra, round 2).
      const row = page.getByRole("radiogroup", { name: "Layout" });
      const r = await box(row);
      test.info().annotations.push({ type: "open space", description: `${Math.round(bottom - top)} px; tile row ${Math.round(r.height)} px` });
      expect(r.height, "the tile row fits the open space").toBeLessThanOrEqual(bottom - top);
      for (const el of [page.locator("#layout-meme-line"), page.getByTestId("layout-good-for"), row]) {
        await el.evaluate((node, gapBottom) => {
          // Scroll whichever ancestor scrolls (the stacked builder's controls, or the page) until the node's bottom sits at gapBottom.
          let p: HTMLElement | null = node.parentElement;
          while (p && !(p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
          const delta = node.getBoundingClientRect().bottom - gapBottom;
          if (p) p.scrollTop += delta; else window.scrollBy(0, delta);
        }, bottom - 4);
        const e = await box(el);
        expect(e.y, "below the preview").toBeGreaterThanOrEqual(top - 1);
        expect(e.y + e.height, "above the action bar").toBeLessThanOrEqual(bottom + 1);
      }

      // After an arrow key, the focused tile and its chosen state are in that space.
      await page.getByTestId("aspect-landscape").focus();
      await page.keyboard.press("ArrowRight");
      const focused = page.getByTestId("aspect-square");
      await expect(focused).toBeFocused();
      await expect(focused).toHaveAttribute("aria-checked", "true");
      const f = await box(focused);
      const p2 = await box(page.getByTestId("locked-preview"));
      const a2 = await box(page.getByTestId("wizard-primary-action"));
      expect(f.y).toBeGreaterThanOrEqual(p2.y + p2.height - 1);
      expect(f.y + f.height).toBeLessThanOrEqual(a2.y + 1);
    });
  }

  test("T-6: after a layout change, dragging a background with room to crop moves the preview and the saved framing, and the layout is kept", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/facts/${FACT_ID}/meme`);
    await page.locator(`button:has(img[src*="layout.jpg"])`).first().click();
    await page.getByTestId("aspect-square").click();
    const draft = () => page.evaluate((id) => JSON.parse(window.sessionStorage.getItem(`pending_meme_wizard_v2::${id}`) ?? "{}"), String(FACT_ID));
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
});
