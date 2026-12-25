/**
 * Where a tile's labels sit, on a phone, whose tiles are the narrowest (Phase 17, increment 4; Issue #875; W22): "Made
 * with AI" whole inside its tile and at least 10 px, and "Private" clear of the menu button beside it. A picture that
 * is drawn uncut is `ImageCard.test.tsx`'s, and what each tile says and offers `Library.tiles.test.tsx`'s and
 * `FactDetail.gallery.test.tsx`'s; this holds only the geometry, on real pictures of three shapes, each with an orange
 * edge so a crop would show in the shots.
 */
import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { FIXTURES, saveShot, ensureFreeSession, FREE_SESSION } from "./captureKit";
import { NO_REACTIONS } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";

const DOC = "PHASE17_INC4_IMAGE_SURFACES";
const SHAPES = ["landscape", "portrait", "square"] as const;
const NOW = new Date().toISOString();

test.beforeAll(async ({ browser }, info) => {
  await ensureFreeSession(browser, String(info.project.use.baseURL));
});
test.use({ storageState: FREE_SESSION, viewport: { width: 390, height: 844 } });

test("on a phone, a tile's Made with AI is whole and readable, and its Private is clear of the menu button", async ({ page }) => {
  await page.route(/e2e-tile-(landscape|portrait|square)/, (route) => {
    const shape = /e2e-tile-(landscape|portrait|square)/.exec(route.request().url())![1]!;
    return route.fulfill({ status: 200, contentType: "image/png", body: fs.readFileSync(path.join(FIXTURES, `tile-${shape}.png`)) });
  });
  await page.route(/\/api\/users\/me\/overhypes(\?.*)?$/, (route) => route.fulfill({ json: {
    overhypes: SHAPES.map((shape, i) => ({
      id: 99100 + i, factId: 1, templateId: "t", imageUrl: `/api/overhypes/e2e-tile-${shape}/image`, permalinkSlug: `e2e-tile-${shape}`, isPublic: shape !== "portrait",
      createdAt: NOW, originalWidth: 1, originalHeight: 1, uploadFileSizeBytes: 1, madeWithAi: true, ...NO_REACTIONS, viewerOwns: true,
    })),
    nextCursor: null,
  } }));
  await page.goto("/library?tab=overhypes");
  const tiles = page.getByTestId("owner-tile-overhype");
  await expect(tiles).toHaveCount(3);
  await expect.poll(() => page.getByTestId("tile-picture").evaluateAll((imgs) => imgs.every((img) => (img as HTMLImageElement).naturalWidth > 0)), "the pictures load").toBe(true);

  const label = tiles.first().getByTestId("made-with-ai");
  const [l, t] = [await boxOf(label), await boxOf(tiles.first())];
  expect(l.x >= t.x && l.x + l.width <= t.x + t.width, "Made with AI sits whole inside its tile").toBe(true);
  expect(parseFloat(await label.evaluate((el) => getComputedStyle(el).fontSize)), "Made with AI is readable").toBeGreaterThanOrEqual(10);

  const hidden = page.getByTestId("tile-private");
  await expect(hidden).toHaveText("Private");
  const [mark, menu] = [await boxOf(hidden), await boxOf(tiles.filter({ has: hidden }).getByTestId("tile-menu"))];
  expect(mark.x + mark.width, "Private ends before the menu button").toBeLessThanOrEqual(menu.x);

  saveShot("tiles-overhypes-phone", await page.screenshot({ fullPage: true }), {
    doc: DOC, step: "capture", shows: "My Overhypes at phone width: three shapes drawn whole (orange edges uncut), Share and Made with AI on each, Private on the private one, clear of its menu button",
  });
});
