/**
 * Captures for Phase 17, increment 5b (plan docs/plans/PLAN_PHASE17_UX_POLISH.md, Amendment 1; David's Q61: 1):
 * an Overhype whose fact is off the site, as its owner sees it, at phone and desktop width, signed in as the
 * free test account. The owner's page for a pulled fact (its words kept) and for a fact held after a report
 * (its words withheld), each with the plain notice, Download and Delete and nothing that shows it to anyone
 * else; and its Library tile, with the lock, "Only you can see this now", no Share, and Details that say why.
 * The answers are stubbed; Claude reads each shot at run time, and this spec states what a machine can.
 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { FIXTURES, factIdByText, saveShot, ensureFreeSession, FREE_SESSION } from "./captureKit";

const DOC = "PHASE17_INC5B_PULLED_FACT";
const FACT = "Firearms carry {NAME} for protection.";
const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
] as const;
const PICTURE = fs.readFileSync(path.join(FIXTURES, "tile-portrait.png"));
const NO_REACTIONS = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };
const NOW = new Date().toISOString();

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }, info) => {
  await ensureFreeSession(browser, String(info.project.use.baseURL));
});
test.use({ storageState: FREE_SESSION });

let factId = 0;
let userId = "";

function overhype(slug: string, factOff: "pulled" | "held") {
  const withheld = factOff === "held";
  return {
    id: 99300, slug, factId, imageUrl: `/api/overhypes/${slug}/image`, marked: true, aspectRatio: "portrait", isPublic: true,
    factText: withheld ? null : "Firearms carry Pat for protection.",
    factReading: withheld ? null : { template: FACT, name: "Pat", pronouns: "they/them" },
    factOff, ownerName: "Pat", ownerHandle: null, ownerLegendary: false, createdAt: NOW,
    reactionCounts: NO_REACTIONS, reactionTotal: 0, viewerReactions: [], viewerOwns: true, isOwner: true,
    aiImageId: 99300, drawnAs: { name: "Pat", pronouns: "they/them" }, canMakePrivate: false,
  };
}

async function stub(page: Page): Promise<void> {
  await page.route(/\/api\/overhypes\/e2e-pulled-(pulled|held)\/image/, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PICTURE }));
  await page.route(/\/api\/memes\/ai-user\/image/, (route) => route.fulfill({ status: 200, contentType: "image/png", body: PICTURE }));
  await page.route(/\/api\/overhypes\/e2e-pulled-(pulled|held)$/, (route) => {
    const off = /e2e-pulled-(pulled|held)$/.exec(route.request().url())![1] as "pulled" | "held";
    return route.fulfill({ json: overhype(`e2e-pulled-${off}`, off) });
  });
  await page.route(/\/api\/users\/me\/ai-images\?(.*)$/, (route) => {
    if (!route.request().url().includes("imageType=member_picture")) return route.fulfill({ json: { images: [], nextCursor: null } });
    return route.fulfill({
      json: {
        images: [
          { id: 99301, factId, gender: "neutral", storagePath: "e2e-pulled.png", imageType: "member_picture", createdAt: NOW, permalinkSlug: "e2e-pulled-pulled", restricted: false, isPublic: true, factOff: "pulled", reactionCounts: NO_REACTIONS, reactionTotal: 0, viewerReactions: [], viewerOwns: true },
          { id: 99302, factId, gender: "neutral", storagePath: "e2e-live.png", imageType: "member_picture", createdAt: NOW, permalinkSlug: "e2e-pulled-live", restricted: false, isPublic: true, factOff: null, reactionCounts: NO_REACTIONS, reactionTotal: 0, viewerReactions: [], viewerOwns: true },
        ],
        nextCursor: null,
      },
    });
  });
  await page.route(/\/api\/member-pictures$/, (route) => route.fulfill({ json: { pictures: [] } }));
}

test("the fact and the member", async ({ page }) => {
  factId = await factIdByText(page.request, FACT);
  userId = ((await (await page.request.get("/api/auth/user")).json()) as { user: { id: string } }).user.id;
  expect(userId).toBeTruthy();
});

for (const { name, viewport } of WIDTHS) {
  test.describe(`at ${name} width`, () => {
    test.use({ viewport });

    for (const off of ["pulled", "held"] as const) {
      test(`the owner's page, fact ${off} (${name})`, async ({ page }) => {
        await stub(page);
        await page.goto(`/o/e2e-pulled-${off}`, { waitUntil: "networkidle" });
        const notice = page.getByTestId("overhype-retained");
        await expect(notice).toBeVisible();
        await expect(notice).toContainText(off === "held" ? "being looked at after a report" : "taken off the site");
        await expect(page.getByTestId("overhype-download")).toBeVisible();
        await expect(page.getByTestId("overhype-delete")).toBeVisible();
        for (const id of ["overhype-share", "overhype-make-public", "overhype-turn-into-meme"]) await expect(page.getByTestId(id)).toHaveCount(0);
        if (off === "held") await expect(page.getByText("Firearms carry Pat")).toHaveCount(0);
        saveShot(`pulled-page-${off}-${name}`, await page.screenshot({ fullPage: true }), {
          doc: DOC, step: "capture", shows: `the owner's Overhype page at ${name} width, its fact ${off}: the plain notice, Download and Delete, no Share, no switch, no meme${off === "held" ? ", the fact's words withheld" : ", the fact's words kept"}`,
        });
      });
    }

    test(`Library, an Overhype whose fact is off (${name})`, async ({ page }) => {
      await stub(page);
      await page.goto("/library", { waitUntil: "networkidle" });
      const tiles = page.getByTestId("owner-tile-overhype");
      await expect(tiles).toHaveCount(2);
      await expect(page.getByTestId("owner-tile-retained")).toHaveCount(1);
      await expect(page.getByTestId("tile-share"), "Share only on the live one").toHaveCount(1);
      saveShot(`pulled-library-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "capture", shows: `My Overhypes at ${name} width: the Overhype whose fact is off shows the lock and "Only you can see this now" and no Share; the other keeps its Share`,
      });
      await tiles.first().getByTestId("tile-menu").click();
      const menu = page.getByRole("menu");
      await expect(menu.getByRole("menuitem", { name: /Share/ })).toHaveCount(0);
      await expect(menu.getByRole("menuitem", { name: /Make private|Make public/ })).toHaveCount(0);
      await menu.getByRole("menuitem", { name: /Details/ }).click();
      await expect(page.getByTestId("tile-details-visibility")).toHaveText("Only you");
      await expect(page.getByTestId("tile-details-fact-off")).toContainText("taken off the site");
      saveShot(`pulled-details-${name}`, await page.screenshot(), {
        doc: DOC, step: "capture", shows: `that tile's Details at ${name} width: who can see it, "Only you", and why its fact is off`,
      });
    });
  });
}
