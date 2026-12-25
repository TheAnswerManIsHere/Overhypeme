/**
 * How large a look's sample is drawn on the Overhype page (plan
 * docs/plans/PLAN_OVERHYPE_GUIDANCE.md, Issue #1458): across the column on a
 * phone, at a readable width on an iPad, so it reads as an example and not a
 * thumbnail. The page's guidance, its steps, the EXAMPLE mark and the enlarged
 * sample are `AiPictureFlow.test.tsx`'s and `StylePicker.test.tsx`'s.
 *
 * Every AI Image answer is a typed stub, as in `e2e/aiPictureFlow.spec.ts`: no
 * picture is drawn and no vendor is reached. The sample is the capture
 * fixture's 1600 × 1200 chart, standing in for a look's site-wide sample.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { FIXTURES, saveShot } from "./captureKit";
import { factDetail, stubPublicFacts } from "../helpers/apiStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";
import { boxOf } from "../helpers/box";

const DOC = "OVERHYPE_GUIDANCE_UAT";
const FACT_ID = 1458;
const FACT_TEXT = "{NAME} out-lifted the forklift.";
const SAMPLE = fs.readFileSync(path.join(FIXTURES, "framing-chart.jpg"));
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

async function stubAiImagePage(page: Page): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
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
    choice: false, credits: 3, nextIsFree: false, someoneElse: { available: true, reason: null, message: null },
  }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [], credits: 3 }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
}

test("a look's sample spans the column on a phone and is held to a readable width on an iPad", async ({ page }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubAiImagePage(page);
  await page.goto(`/facts/${FACT_ID}/ai-image`);
  await page.getByTestId("ai-picture-style").selectOption("anime");
  const sample = page.getByTestId("ai-picture-style-sample");
  for (const [name, viewport, least] of [["phone", { width: 390, height: 844 }, 330], ["ipad", { width: 820, height: 1180 }, 370]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(() => sample.locator("img").evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await expect.poll(async () => (await boxOf(sample)).width, `on ${name}`).toBeGreaterThan(least);
    saveShot(`overhype-guidance-sample-${name}`, await page.locator("section", { has: sample }).screenshot(), {
      doc: DOC, step: "T2", shows: `Stylize it at ${name} width with the Anime sample: red EXAMPLE rising lower left to upper right, Tap to enlarge, the caption`,
    });
  }
});
