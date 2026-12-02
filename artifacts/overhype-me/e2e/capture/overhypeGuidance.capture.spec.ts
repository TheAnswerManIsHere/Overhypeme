/**
 * Captures for the Overhype page's guidance (plan docs/plans/PLAN_OVERHYPE_GUIDANCE.md,
 * Issue #1458): the page's "How it works" card and numbered steps; a look's
 * sample with its red rising EXAMPLE mark, "Tap to enlarge" and caption, inline
 * and enlarged; the drawing screen's guidance while a picture is drawn; and the
 * owner's "What now?" on a finished Overhype's page. At a phone's width and an
 * iPad's. Claude reads each shot against its UAT step at run time; this spec
 * proves the shots can be produced, and asserts what a machine can state.
 *
 * Every Overhype answer is a typed stub, as in `e2e/aiPictureFlow.spec.ts`: no
 * picture is drawn and no vendor is reached. The sample is the capture
 * fixture's 1600 × 1200 chart, standing in for a look's site-wide sample.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { FIXTURES, saveShot } from "./captureKit";
import { factDetail, stubPublicFacts } from "../helpers/apiStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

const DOC = "OVERHYPE_GUIDANCE_UAT";
const FACT_ID = 1458;
const FACT_TEXT = "{NAME} out-lifted the forklift.";
const SLUG = "guide1458";
const SAMPLE = fs.readFileSync(path.join(FIXTURES, "framing-chart.jpg"));
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const VIEWPORTS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "ipad", viewport: { width: 820, height: 1180 } },
] as const;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const drawing = {
  attemptId: 5, factId: FACT_ID, status: "drawing", reason: null, creditReturned: false, aiImageId: null, imageUrl: null,
  aspectRatio: "portrait", caption: null, drawnAs: { name: "Alex", pronouns: null }, slug: null,
  createdAt: new Date(Date.now() - 8_000).toISOString(), serverNow: new Date().toISOString(),
  pacing: { medianMs: 45_000, p90Ms: 80_000 }, showOrdinal: 0, showSeed: 1, figure: "human",
};

async function stubOverhypePage(page: Page, opts: { drawingNow?: boolean } = {}): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/me.jpg", subjectCheck: { state: "checked", subject: "person" } }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [], nextCursor: null }));
  // Playwright tries the most recently added route first: the samples' route goes after the catch-all.
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/storage\/objects\/look-samples\//, (r) => r.fulfill({ status: 200, contentType: "image/jpeg", body: SAMPLE }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, [
    { id: "anime", label: "Anime", description: "A hand-drawn Japanese animation still.", previewImagePath: "/objects/look-samples/anime-1.jpg" },
  ]));
  await page.route(/\/api\/member-pictures\/typical-time/, (r) => json(r, { pacing: { medianMs: 45_000, p90Ms: 80_000 } }));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} lifts the forklift with one hand.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits: 3, nextIsFree: false,
  }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: opts.drawingNow ? [drawing] : [], credits: 3 }));
  await page.route(/\/api\/member-pictures\/5$/, (r) => json(r, { picture: drawing, credits: 3 }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
}

async function openOverhypePage(page: Page): Promise<void> {
  await page.goto(`/facts/${FACT_ID}`);
  await page.getByTestId("fact-overhype-me").click();
  await expect(page.getByRole("heading", { name: "Overhype Me" })).toBeVisible();
}

for (const { name, viewport } of VIEWPORTS) {
  test.describe(`on ${name}`, () => {
    test.use({ viewport });

    test(`the Overhype page opens with How it works and numbered steps (${name})`, async ({ page }) => {
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await stubOverhypePage(page);
      await openOverhypePage(page);
      await expect(page.getByTestId("ai-picture-how-time")).toContainText("about 45 seconds");
      await expect(page.getByTestId("ai-picture-step-number")).toHaveText(["Step 1", "Step 2", "Step 3", "Step 4", "Step 5"]);
      saveShot(`overhype-guidance-top-${name}`, await page.screenshot(), {
        doc: DOC, step: "T1", shows: `the top of the Overhype page at ${name} width: How it works, then step 1`,
      });
    });

    test(`a look's sample reads as an example, inline and enlarged (${name})`, async ({ page }) => {
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await stubOverhypePage(page);
      await openOverhypePage(page);
      await page.getByTestId("ai-picture-style").selectOption("anime");
      const sample = page.getByTestId("ai-picture-style-sample");
      await expect(sample.locator("img")).toHaveJSProperty("complete", true);
      await expect(sample.getByTestId("ai-picture-example-mark")).toHaveAttribute("data-angle", "-36.9");
      await expect(page.getByTestId("ai-picture-style-sample-caption")).toContainText("not a preview of this fact");
      // The sample spans the column on a phone, and is held to a readable width on an iPad.
      const box = (await sample.boundingBox())!;
      expect(box.width).toBeGreaterThan(name === "phone" ? 330 : 370);
      await page.getByTestId("ai-picture-style").scrollIntoViewIfNeeded();
      saveShot(`overhype-guidance-sample-${name}`, await page.locator("section", { has: sample }).screenshot(), {
        doc: DOC, step: "T2", shows: `Stylize it at ${name} width with the Anime sample: red EXAMPLE rising lower left to upper right, Tap to enlarge, the caption`,
      });
      await sample.click();
      const enlarged = page.getByTestId("ai-picture-style-sample-enlarged");
      await expect(enlarged.getByTestId("ai-picture-example-mark")).toBeVisible();
      saveShot(`overhype-guidance-enlarged-${name}`, await page.screenshot(), {
        doc: DOC, step: "T2", shows: `the enlarged Anime sample at ${name} width, with the EXAMPLE mark and the caption`,
      });
    });

    test(`the drawing screen says what is happening and what comes next (${name})`, async ({ page }) => {
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await stubOverhypePage(page, { drawingNow: true });
      await openOverhypePage(page);
      await expect(page.getByTestId("ai-picture-drawing-guide")).toContainText("Library → My Overhypes");
      await expect(page.getByTestId("ai-picture-how")).toHaveCount(0);
      saveShot(`overhype-guidance-drawing-${name}`, await page.screenshot(), {
        doc: DOC, step: "T3", shows: `the drawing screen at ${name} width, its guidance above the animation`,
      });
    });

    test(`a finished Overhype's owner is told what to do now (${name})`, async ({ page }) => {
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/jpeg", body: SAMPLE }));
      await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, {
        slug: SLUG, factId: FACT_ID, factText: "Alex out-lifted the forklift.", imageUrl: `/api/overhypes/${SLUG}/image`,
        aspectRatio: "portrait", isPublic: true, ownerName: "Alex", createdAt: "2026-12-02T00:00:00Z", isOwner: true,
        aiImageId: 77, drawnAs: { name: "Alex", pronouns: null }, canMakePrivate: false,
      }));
      await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));
      await page.goto(`/o/${SLUG}`);
      const whatNow = page.getByTestId("overhype-what-now");
      await expect(whatNow).toContainText("anyone with the link");
      await whatNow.scrollIntoViewIfNeeded();
      saveShot(`overhype-guidance-finished-${name}`, await page.screenshot(), {
        doc: DOC, step: "T3", shows: `a finished Overhype's page for its owner at ${name} width, with What now?`,
      });
    });
  });
}
