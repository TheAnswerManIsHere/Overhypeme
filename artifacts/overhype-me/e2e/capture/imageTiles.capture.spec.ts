/**
 * Captures for Phase 17, increment 4 (the image surfaces; plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md; Issue #875), at phone and desktop
 * width, signed in as the free test account. The lists are answered here with
 * pictures of three shapes (wide, tall, square, each with an orange edge so a
 * crop would show), so every tile's rule is checked on each shape: the whole
 * picture drawn (object-fit contain), what a tap does on its surface, the
 * owner's Share and menu, the one delete confirmation's words by kind, nothing
 * opening a new tab, and "Made with AI" legible at the real phone tile size.
 * Claude reads each shot at run time; this spec proves the shots can be
 * produced and states what a machine can.
 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { FIXTURES, factIdByText, saveShot, ensureFreeSession, FREE_SESSION } from "./captureKit";
import { boxOf } from "../helpers/box";

const DOC = "PHASE17_INC4_IMAGE_SURFACES";
const FACT = "Firearms carry {NAME} for protection.";
const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
] as const;
const SHAPES = ["landscape", "portrait", "square"] as const;
const PICTURE = Object.fromEntries(SHAPES.map((s) => [s, fs.readFileSync(path.join(FIXTURES, `tile-${s}.png`))])) as Record<(typeof SHAPES)[number], Buffer>;
const NO_REACTIONS = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };
const NOW = new Date().toISOString();

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }, info) => {
  await ensureFreeSession(browser, String(info.project.use.baseURL));
});
test.use({ storageState: FREE_SESSION });

/** Every picture URL the stubs hand out answers with the fixture of its shape. */
async function servePictures(page: Page): Promise<void> {
  await page.route(/e2e-tile-(landscape|portrait|square)/, (route) => {
    const shape = /e2e-tile-(landscape|portrait|square)/.exec(route.request().url())![1] as (typeof SHAPES)[number];
    return route.fulfill({ status: 200, contentType: "image/png", body: PICTURE[shape] });
  });
}

const memes = (userId: string, factId: number) => SHAPES.map((shape, i) => ({
  id: 99100 + i, factId, templateId: "t", imageUrl: `/api/memes/e2e-tile-${shape}/image`, permalinkSlug: `e2e-tile-${shape}`,
  isPublic: shape !== "portrait", createdById: userId, createdAt: NOW, aspectRatio: shape,
  originalWidth: 1, originalHeight: 1, uploadFileSizeBytes: 1, madeWithAi: shape === "square",
  reactionCounts: shape === "landscape" ? { ...NO_REACTIONS, fire: 2, laugh: 1 } : NO_REACTIONS,
  reactionTotal: shape === "landscape" ? 3 : 0, viewerReactions: [], viewerOwns: true,
}));

async function stubLibrary(page: Page, userId: string, factId: number): Promise<void> {
  await servePictures(page);
  await page.route(/\/api\/users\/me\/memes(\?.*)?$/, (route) => route.fulfill({ json: { memes: memes(userId, factId), nextCursor: null } }));
  await page.route(/\/api\/users\/me\/ai-images\?(.*)$/, (route) => {
    if (!route.request().url().includes("imageType=member_picture")) return route.fulfill({ json: { images: [], nextCursor: null } });
    return route.fulfill({
      json: {
        images: SHAPES.map((shape, i) => ({
          id: 99200 + i, factId, gender: "neutral", storagePath: `e2e-tile-${shape}.png`, imageType: "member_picture", createdAt: NOW,
          permalinkSlug: `e2e-oh-${shape}`, restricted: false, isPublic: shape !== "square",
          reactionCounts: shape === "portrait" ? { ...NO_REACTIONS, love: 4 } : NO_REACTIONS, reactionTotal: shape === "portrait" ? 4 : 0,
          viewerReactions: [], viewerOwns: true,
        })),
        nextCursor: null,
      },
    });
  });
  await page.route(/\/api\/member-pictures$/, (route) => route.fulfill({
    json: {
      pictures: [
        { attemptId: 8801, factId, status: "drawing", reason: null, creditReturned: false, aiImageId: null, imageUrl: null, createdAt: NOW },
        { attemptId: 8802, factId, status: "failed", reason: "We couldn't draw this one.", creditReturned: true, aiImageId: null, imageUrl: null, createdAt: NOW },
      ],
    },
  }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      json: {
        uploads: SHAPES.map((shape) => ({
          objectPath: `/objects/e2e-tile-${shape}.png`, width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: NOW,
          isProfile: shape === "square", restricted: false,
        })),
        nextCursor: null,
      },
    });
  });
}

/** The picture is drawn whole: contained in its frame, and loaded. */
async function expectWhole(page: Page, scope: string): Promise<void> {
  const tiles = page.getByTestId("tile-picture");
  await expect(tiles.first()).toBeVisible();
  const fits = await tiles.evaluateAll((imgs) => imgs.map((img) => ({
    fit: getComputedStyle(img).objectFit, loaded: (img as HTMLImageElement).naturalWidth > 0,
  })));
  expect(fits.length, `${scope}: tiles`).toBeGreaterThanOrEqual(3);
  for (const f of fits) expect(f, `${scope}: every tile's picture is whole`).toEqual({ fit: "contain", loaded: true });
}

let factId = 0;
let userId = "";

test("the fact and the member", async ({ page }) => {
  factId = await factIdByText(page.request, FACT);
  userId = ((await (await page.request.get("/api/auth/user")).json()) as { user: { id: string } }).user.id;
  expect(userId).toBeTruthy();
});

for (const { name, viewport } of WIDTHS) {
  test.describe(`at ${name} width`, () => {
    test.use({ viewport });

    test(`Library, My Memes (${name})`, async ({ page }) => {
      const popups: string[] = [];
      page.on("popup", (p) => popups.push(p.url()));
      await stubLibrary(page, userId, factId);
      await page.goto("/library?tab=memes", { waitUntil: "networkidle" });
      await expectWhole(page, "My Memes");
      const tile = page.getByTestId("owner-tile-meme");
      await expect(tile).toHaveCount(3);
      await expect(tile.first().getByRole("link")).toHaveAttribute("href", "/m/e2e-tile-landscape");
      await expect(page.getByTestId("tile-private")).toHaveCount(1);
      // A private meme offers no Share (PLAN_SHARING.md, PI-4).
      await expect(page.getByTestId("tile-share")).toHaveCount(2);
      await expect(tile.filter({ has: page.getByTestId("tile-private") }).getByTestId("tile-share")).toHaveCount(0);
      // Counts only, and only where there are some (Q38: 1).
      await expect(page.getByTestId("library-own-counts")).toHaveCount(1);
      // "Made with AI" legible at the tile's real size: whole inside the tile, at least 10 px.
      const label = page.getByTestId("made-with-ai").first();
      await expect(label).toBeVisible();
      const [l, t] = [(await boxOf(label)), (await boxOf(tile.nth(2)))];
      expect(l.x >= t.x && l.x + l.width <= t.x + t.width, "the label sits whole inside its tile").toBe(true);
      expect(parseFloat(await label.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(10);
      saveShot(`tiles-memes-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `My Memes at ${name} width: three shapes drawn whole (orange edges uncut), Share on each but the private one, which says Private, counts on the one with reactions, Made with AI on the one built on an Overhype`,
      });

      await tile.first().getByTestId("tile-menu").click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      for (const item of ["Share", "Download", "Make private", "Details", "Delete"]) await expect(menu.getByRole("menuitem", { name: new RegExp(item) })).toBeVisible();
      await expect(menu.getByText(/full resolution|copy link/i)).toHaveCount(0);
      saveShot(`tiles-meme-menu-${name}`, await page.screenshot(), { doc: DOC, step: "capture", shows: `a meme tile's menu at ${name} width: Share, Download, Make private (Legendary), Details, Delete` });
      await menu.getByRole("menuitem", { name: /Delete/ }).click();
      const confirm = page.getByTestId("delete-confirm");
      await expect(confirm).toContainText("Delete this meme?");
      await expect(confirm).toContainText("for 30 days");
      await expect(confirm).toContainText("up to a day");
      await expect(page.getByTestId("delete-confirm-cancel")).toBeVisible();
      saveShot(`tiles-delete-meme-${name}`, await page.screenshot(), { doc: DOC, step: "capture", shows: `the one delete confirmation for a meme at ${name} width` });
      await page.getByTestId("delete-confirm-cancel").click();
      expect(popups, "nothing opened a new tab").toEqual([]);
    });

    test(`Library, My Overhypes (${name})`, async ({ page }) => {
      await stubLibrary(page, userId, factId);
      await page.goto("/library", { waitUntil: "networkidle" });
      await expectWhole(page, "My Overhypes");
      await expect(page.getByTestId("owner-tile-overhype")).toHaveCount(3);
      // Every one is made with AI, so the tab says it once and no tile repeats it (W23, Issue #1566).
      await expect(page.getByTestId("my-ai-pictures")).toContainText("drawn into a fact by AI");
      await expect(page.getByTestId("made-with-ai")).toHaveCount(0);
      // Private is words, clear of the tile's menu button (W22).
      const hidden = page.getByTestId("tile-private");
      await expect(hidden).toHaveText("Private");
      const [mark, menuButton] = [await boxOf(hidden), await boxOf(page.getByTestId("owner-tile-overhype").filter({ has: hidden }).getByTestId("tile-menu"))];
      expect(mark.x + mark.width, "the label ends before the menu button").toBeLessThanOrEqual(menuButton.x);
      await expect(page.getByTestId("my-ai-picture-drawing")).toHaveAttribute("href", `/facts/${factId}/overhype?attempt=8801`);
      await expect(page.getByTestId("my-ai-picture-failed")).toHaveAttribute("href", `/facts/${factId}/overhype?attempt=8802`);
      saveShot(`tiles-overhypes-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `My Overhypes at ${name} width: one drawing and one failed tile, each opening its progress; three shapes drawn whole, no Made with AI on any, Private on the private one, counts on the one with reactions`,
      });
      await page.getByTestId("owner-tile-overhype").first().getByTestId("tile-menu").click();
      await page.getByRole("menuitem", { name: /Delete/ }).click();
      await expect(page.getByTestId("delete-confirm")).toContainText("Its Hypium is not returned.");
      saveShot(`tiles-delete-overhype-${name}`, await page.screenshot(), { doc: DOC, step: "capture", shows: `the one delete confirmation for an Overhype at ${name} width` });
    });

    test(`Library, My Photos (${name})`, async ({ page }) => {
      const popups: string[] = [];
      page.on("popup", (p) => popups.push(p.url()));
      await stubLibrary(page, userId, factId);
      await page.goto("/library?tab=photos", { waitUntil: "networkidle" });
      await expectWhole(page, "My Photos");
      await expect(page.getByTestId("library-add-photo")).toBeVisible();
      await expect(page.getByTestId("library-photos-private")).toContainText("Only you can see these");
      await expect(page.getByTestId("library-profile-badge")).toBeVisible();
      await expect(page.getByTestId("tile-share")).toHaveCount(0);
      saveShot(`tiles-photos-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `My Photos at ${name} width: Add a photo first, three shapes drawn whole, the profile photo marked and with no menu, "Only you can see these" with its exception`,
      });
      await page.getByRole("button", { name: "Open this photo large" }).first().click();
      await expect(page.getByTestId("tile-modal")).toBeVisible();
      saveShot(`tiles-photo-modal-${name}`, await page.screenshot(), { doc: DOC, step: "capture", shows: `a photo opened large in the site's modal at ${name} width, with the large X and Close` });
      await page.getByTestId("tile-modal-close").click();
      await page.getByTestId("tile-menu").first().click();
      const items = await page.getByRole("menuitem").allTextContents();
      expect(items.map((s) => s.trim()).filter((s) => s !== "Cancel")).toEqual(["Delete"]);
      expect(popups, "nothing opened a new tab").toEqual([]);
    });

    test(`a fact page's gallery: yours and the community's (${name})`, async ({ page }) => {
      await servePictures(page);
      const mine = memes(userId, factId);
      const community = SHAPES.map((shape, i) => ({ ...mine[i]!, id: 99300 + i, createdById: "someone-else", permalinkSlug: `e2e-tile-${shape}`, viewerOwns: false, isPublic: true }));
      await page.route(/\/api\/facts\/\d+\/memes\?(.*)$/, (route) => {
        const v = new URL(route.request().url()).searchParams.get("visibility");
        const body = v === "community" ? community : v === "my-public" ? mine.filter((m) => m.isPublic) : v === "my-private" ? mine.filter((m) => !m.isPublic) : [];
        return route.fulfill({ json: { memes: body } });
      });
      await page.goto(`/facts/${factId}`, { waitUntil: "networkidle" });
      await page.getByTestId("fact-meme-grid").scrollIntoViewIfNeeded();
      await expectWhole(page, "community gallery");
      // Someone else's: its page on a tap, the full row, nothing to manage.
      await expect(page.getByTestId("tile-menu")).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Reactions" }).nth(1)).toBeVisible();
      saveShot(`tiles-fact-community-${name}`, await page.screenshot({ fullPage: true }), { doc: DOC, step: "capture", shows: `a fact's community memes at ${name} width: three shapes whole, full reaction rows, no menu` });
      await page.getByRole("button", { name: /^mine/i }).click();
      await expect(page.getByTestId("owner-tile-meme")).toHaveCount(3);
      await expect(page.getByText(/^public$/i)).toHaveCount(0);
      await expect(page.getByTestId("tile-private")).toHaveCount(1);
      saveShot(`tiles-fact-mine-${name}`, await page.screenshot({ fullPage: true }), { doc: DOC, step: "capture", shows: `a fact's Mine at ${name} width: the owner's tiles with the menu, Share on each but the private one, which says Private, no PUBLIC badge over the menu` });
    });
  });
}
