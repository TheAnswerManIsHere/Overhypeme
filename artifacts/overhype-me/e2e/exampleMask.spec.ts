/**
 * The face cut-out on gag example pictures, in a real browser (Issue #1733;
 * plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md, Testing Plan, Browser):
 *   - a placed example shows a drawn cut-out, painted on its overlay, and no
 *     switch, on the hero card in all three layouts (portrait and landscape on
 *     a phone, and a short screen, a phone held sideways) and on the fact page;
 *   - the member's own picture never gets one, even with a placement beside it.
 *
 * The public answers are stubbed; what the server sends (the placement read,
 * checked and left out when bad) is tested against the real database in the
 * api-server suite. Approved Renders' Save turning Approve on is in
 * moderationTestRenders.spec.ts, beside the rest of that screen.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { EXAMPLE, FACTS, OWN, PLACEMENT, stubPictures } from "./helpers/exampleMaskStubs";
import { seedIdentity } from "./helpers/identity";

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

/** How many of the overlay's pixels are painted: the cut-out is drawn, not just placed. */
async function paintedPixels(overlay: Locator): Promise<number> {
  return overlay.evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext("2d");
    if (!ctx || !c.width || !c.height) return 0;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
    return n;
  });
}

async function expectDrawn(scope: Locator) {
  const masked = scope.getByTestId("masked-example");
  await expect(masked).toHaveAttribute("data-mask-state", "drawn");
  await expect(scope.locator("img").first()).toBeVisible();
  await expect.poll(() => paintedPixels(scope.getByTestId("masked-example-overlay")), { message: "the cut-out is painted" }).toBeGreaterThan(500);
  await expect(scope.getByTestId("mask-switch"), "no switch is left").toHaveCount(0);
  await expect(scope.getByTestId("no-oval-tag")).toHaveCount(0);
}

const card = (page: Page, id: number) => page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);

test.describe("The face cut-out on example pictures (Issue #1733)", () => {
  test.beforeEach(async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
  });

  for (const [layout, viewport, shape] of [
    ["portrait, on a phone", PHONE, "portrait"],
    ["landscape, on a phone", PHONE, "landscape"],
    ["on a short screen", SIDEWAYS, "portrait"],
  ] as const) {
    test(`the hero card draws it, ${layout}; the member's own picture gets none`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await stubPictures(page, shape);
      await page.goto("/goat");
      const example = card(page, EXAMPLE);
      await example.scrollIntoViewIfNeeded();
      await expectDrawn(example);
      if (shape === "landscape" && viewport === PHONE) await expect(example).toHaveAttribute("data-picture-side", "bottom");

      const own = card(page, OWN);
      await own.scrollIntoViewIfNeeded();
      await expect(own.locator("img").first()).toBeVisible();
      await expect(own.getByTestId("masked-example-overlay"), "the member's own picture is never covered").toHaveCount(0);
    });
  }

  test("the fact page's hero card draws it, and its picture opens large in a modal that keeps the cut-out, closed by its X or Close (Issue #1731, version 4)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubPictures(page, "portrait");
    await page.goto(`/facts/${EXAMPLE}`);
    const hero = card(page, EXAMPLE);
    await hero.scrollIntoViewIfNeeded();
    await expectDrawn(hero);
    await expect(page.getByTestId("fact-examples"), "no separate examples block").toHaveCount(0);

    await hero.getByTestId("hero-picture-full").click();
    const box = page.getByTestId("picture-lightbox");
    await expect(box).toBeVisible();
    await expectDrawn(box);
    await box.getByTestId("picture-lightbox-close").click();
    await expect(box).toHaveCount(0);
    expect(page.url(), "the modal keeps the visitor on the page").toContain(`/facts/${EXAMPLE}`);

    await hero.getByTestId("hero-picture-full").click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click(); // the X
    await expect(box).toHaveCount(0);
  });
});
