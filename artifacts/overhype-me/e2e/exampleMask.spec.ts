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
import { factDetail, json, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

const OWN = 9300;
const EXAMPLE = 9301;
const FACTS = [OWN, EXAMPLE, 9302, 9303].map((id, i) =>
  factDetail({ id, text: `{NAME} cut-out fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

const PLACEMENT = {
  oval: { x: 0.38, y: 0.12, w: 0.24, h: 0.24 },
  label: { x: 0.3, y: 0.62, w: 0.4, h: 0.08 },
  bend: null,
  rotation: 12,
  tip: null,
};

/** A plain picture of the given size, standing in for a render. */
function picture(w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#3a6"/><circle cx="${w / 2}" cy="${h / 4}" r="${Math.min(w, h) / 8}" fill="#fc9"/></svg>`;
}

async function stubPictures(page: Page, shape: "portrait" | "landscape") {
  await page.route(/\/api\/facts\/hero-pictures\?/, (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    return json(route, { pictures: ids.map((factId) => (
      factId === OWN ? { factId, imageUrl: "/api/memes/ai-user/image?storagePath=%2Fobjects%2Fmine.png", source: "own", shape: "portrait", faceMask: PLACEMENT }
        : factId === EXAMPLE ? { factId, imageUrl: "/api/member-pictures/examples/1/image", source: "example", shape, faceMask: PLACEMENT }
          : { factId, imageUrl: null, source: null, shape: null, faceMask: null })) });
  });
  const [w, h] = shape === "landscape" ? [1200, 700] : [800, 1200];
  await page.route(/\/api\/(memes\/ai-user\/image|member-pictures\/examples\/\d+\/image)/, (route) =>
    route.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(w, h) }));
}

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

  test("the fact page's examples draw it", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await stubPublicFacts(page, { facts: [factDetail({ id: EXAMPLE, text: "{NAME} cut-out fact on its own page.", overhypeExamples: [
      { gagId: 1, description: null, imageUrl: "/api/member-pictures/examples/1/image", faceMask: PLACEMENT },
    ] })] });
    await stubPictures(page, "portrait");
    await page.goto(`/facts/${EXAMPLE}`);
    const examples = page.getByTestId("fact-examples");
    await examples.scrollIntoViewIfNeeded();
    await expectDrawn(examples);
  });
});
