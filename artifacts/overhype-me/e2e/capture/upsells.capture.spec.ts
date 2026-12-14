/**
 * Captures for Phase 17, increment 5 (upsells and Legendary locks; plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md), at phone and desktop width, signed in
 * as the free test account: every lock and limit a free member meets shows an
 * offer with a button whose words match what is being made (the watermark on
 * a meme and on an Overhype, the fact page's private-meme hint, the daily
 * meme limit, the daily photo limit), out of credits offers credits or
 * Legendary for the Overhype in hand, Pricing advertises no ads and the meme
 * limit, and the Legendary mark sits beside a Legendary member's name on a
 * meme's byline and the creator page. Server answers that a free account
 * cannot reach by itself (a limit met, no credits, another member's pages) are
 * typed stubs. Claude reads each shot at run time; this spec proves the shots
 * can be produced and states what a machine can.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { saveShot, FIXTURES } from "./captureKit";
import path from "node:path";
import { PIXEL, factDetail, memeDetail, memeItem, stubPublicFacts } from "../helpers/apiStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

const DOC = "PHASE17_INC5_UPSELLS";
const FACT_ID = 1705;
const FACT_TEXT = "{NAME} counted to infinity. Twice.";
const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 900 } },
] as const;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The offer box is open with this headline; its button is there. */
async function expectOffer(page: Page, headline: RegExp): Promise<void> {
  const modal = page.getByTestId("unified-upgrade-modal");
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("heading")).toHaveText(headline);
  await expect(modal.getByTestId("unified-upgrade-cta")).toBeVisible();
}

async function stubOverhypeFlow(page: Page, credits: number): Promise<void> {
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [], nextCursor: null }));
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(/\/api\/member-pictures\/typical-time/, (r) => json(r, { pacing: { medianMs: 45_000, p90Ms: 80_000 } }));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} counts to infinity.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits, nextIsFree: false, someoneElse: { available: true, reason: null, message: null },
  }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [], credits }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
}

for (const { name, viewport } of WIDTHS) {
  test.describe(`on ${name}`, () => {
    test.use({ viewport });
    test.beforeEach(async ({ page }) => {
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    });

    test(`the Overhype flow: out of credits, and the watermark's offer names the Overhype (${name})`, async ({ page }) => {
      await stubOverhypeFlow(page, 0);
      await page.goto(`/facts/${FACT_ID}`);
      await page.getByTestId("fact-overhype-me").click();
      const offer = page.getByTestId("out-of-credits-offer");
      await expect(offer).toContainText("this Overhype");
      await expect(offer.getByTestId("ai-picture-buy-credits")).toBeVisible();
      await expect(offer.getByTestId("out-of-credits-legendary")).toBeVisible();
      await offer.scrollIntoViewIfNeeded();
      saveShot(`upsell-out-of-credits-${name}`, await page.screenshot(), {
        doc: DOC, step: "T1", shows: `Make it with no credits left at ${name} width: Get credits to make this Overhype, Buy credits and Go Legendary`,
      });
      await page.getByTestId("watermark-upgrade").click();
      await expectOffer(page, /Overhypes without the watermark/);
      saveShot(`upsell-watermark-overhype-${name}`, await page.screenshot(), {
        doc: DOC, step: "T1", shows: `the watermark's offer in the Overhype flow at ${name} width: headline and first perk name the Overhype`,
      });
    });

    test(`the meme builder: the watermark's offer, and the daily meme limit's (${name})`, async ({ page }) => {
      await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT })] });
      await page.goto(`/facts/${FACT_ID}/meme`, { waitUntil: "networkidle" });
      await page.getByText("UPLOAD NEW").click();
      await page.route(/\/api\/storage\/upload-meme/, (r) => json(r, { objectPath: "/objects/uploads/e2e-upsell.jpg", width: 1600, height: 1200, isLowRes: false, fileSizeBytes: 1000 }));
      await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/jpeg", body: PIXEL }));
      await page.locator('input[type="file"]').first().setInputFiles(path.join(FIXTURES, "framing-chart.jpg"));
      await page.getByRole("button", { name: /^confirm$/i }).click();
      await page.getByTestId("watermark-upgrade").click();
      await expectOffer(page, /memes without the watermark/);
      saveShot(`upsell-watermark-meme-${name}`, await page.screenshot(), {
        doc: DOC, step: "T1", shows: `the watermark's offer in the meme builder at ${name} width`,
      });
      await page.getByRole("button", { name: "Not now" }).click();

      await page.route(/\/api\/memes$/, (r) => r.request().method() === "POST"
        ? json(r, { error: "daily_cap_reached", code: "daily_cap_reached", limit: 30, cap: 30, retryAfterSeconds: 3600 }, 429)
        : r.fallback());
      await page.getByRole("button", { name: "Make my meme" }).click();
      const limit = page.getByTestId("limit-offer-meme-limit");
      await expect(limit).toContainText("200 memes a day");
      await limit.scrollIntoViewIfNeeded();
      saveShot(`upsell-meme-limit-${name}`, await page.screenshot(), {
        doc: DOC, step: "T2", shows: `a save refused at the daily meme limit at ${name} width: the plain line, Legendary's limit and Go Legendary`,
      });
      await limit.getByTestId("limit-offer-cta").click();
      await expectOffer(page, /save more memes today/);
    });

    test(`Library: the daily photo limit's offer (${name})`, async ({ page }) => {
      await page.route(/\/api\/storage\/upload-meme/, (r) => json(r, { error: "Daily upload limit reached.", code: "upload_limit_reached", limit: 20, retryAfterSeconds: 3600 }, 429));
      await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => r.request().method() === "GET"
        ? json(r, { uploads: [{ objectPath: "/objects/uploads/e2e-one.jpg", width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: new Date().toISOString(), isProfile: false, restricted: false }], nextCursor: null })
        : r.fallback());
      await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
      await page.goto("/library?tab=photos");
      await page.getByTestId("library-add-photo-input").setInputFiles(path.join(FIXTURES, "framing-chart.jpg"));
      await page.getByRole("button", { name: /^confirm$/i }).click();
      await expect(page.getByTestId("library-add-photo-error")).toContainText("today's photo upload limit");
      await expect(page.getByTestId("limit-offer-upload-limit")).toContainText("200 photos a day");
      saveShot(`upsell-upload-limit-${name}`, await page.getByTestId("library-add-photo").screenshot(), {
        doc: DOC, step: "T2", shows: `Add a photo refused at the daily photo limit at ${name} width: the plain line and the offer`,
      });
      await page.getByTestId("limit-offer-cta").click();
      await expectOffer(page, /upload more photos today/);
    });

    test(`the fact page's private-meme hint has a button for a free member (${name})`, async ({ page }) => {
      const mine = memeItem({ id: 77001, factId: FACT_ID, permalinkSlug: "e2e-mine" });
      await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT })] });
      await page.route(new RegExp(`/api/facts/${FACT_ID}/memes\\?visibility=my-public`), (r) => json(r, { memes: [mine] }));
      await page.route(/\/api\/memes\/e2e-mine\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
      await page.goto(`/facts/${FACT_ID}`);
      await page.getByRole("button", { name: /^mine/i }).click();
      const hint = page.getByTestId("fact-private-meme-hint");
      await expect(hint).toBeVisible();
      await hint.scrollIntoViewIfNeeded();
      saveShot(`upsell-fact-hint-${name}`, await hint.screenshot(), {
        doc: DOC, step: "T1", shows: `the Mine tab's private-meme hint at ${name} width, with Go Legendary`,
      });
      await page.getByTestId("fact-private-meme-upgrade").click();
      await expectOffer(page, /keep memes private/);
    });

    test(`Pricing advertises no ads and the meme limit (${name})`, async ({ page }) => {
      await page.goto("/pricing");
      const body = page.locator("body");
      await expect(body).toContainText("No ads");
      await expect(body).toContainText("Save up to 200 memes a day");
      saveShot(`upsell-pricing-${name}`, await page.screenshot({ fullPage: true }), {
        doc: DOC, step: "T3", shows: `Pricing at ${name} width: Legendary's perks with no ads, the meme limit, and memes and Overhypes`,
      });
    });

    test(`the Legendary mark beside a Legendary member's name (${name})`, async ({ page }) => {
      const slug = "e2e-legend-meme";
      await stubPublicFacts(page, {
        facts: [factDetail({ id: FACT_ID, text: FACT_TEXT })],
        memeDetails: [{ ...memeDetail({ id: 77002, factId: FACT_ID, permalinkSlug: slug, factText: "Ava counted to infinity. Twice." }), createdByName: "Ava", createdByHandle: "ava", createdByLegendary: true } as never],
        images: [`/api/memes/${slug}/image`],
      });
      await page.goto(`/m/${slug}`);
      const byline = page.getByTestId("meme-byline");
      await expect(byline.getByTestId("legendary-mark")).toBeVisible();
      saveShot(`mark-meme-byline-${name}`, await page.screenshot(), {
        doc: DOC, step: "T3", shows: `a Legendary member's meme at ${name} width: the crown beside "Made by Ava"`,
      });

      await page.route(/\/api\/creators\/ava$/, (r) => json(r, { creator: {
        handle: "ava", displayName: "Ava", avatarUrl: null, pronouns: null, memberSince: "2026-10-01T00:00:00.000Z",
        counts: { memes: 0, overhypes: 0, facts: 0 }, reactionsReceived: 0, legendary: true, isYou: false,
      } }));
      await page.route(/\/api\/creators\/ava\/(memes|overhypes|facts)/, (r) => json(r, { kind: "memes", items: [], next: null, matches: 0 }));
      await page.goto("/@ava");
      await expect(page.getByTestId("creator-name").getByTestId("legendary-mark")).toBeVisible();
      saveShot(`mark-creator-page-${name}`, await page.screenshot(), {
        doc: DOC, step: "T3", shows: `a Legendary member's creator page at ${name} width: the crown beside the name, the gold ring on the picture`,
      });
    });
  });
}
