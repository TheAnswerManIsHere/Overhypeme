/**
 * Issue #1260 — in the builder, the caption's position sliders stopped at
 * limits that had nothing to do with where the text was (David's iPad,
 * portrait, the pushups fact).
 *
 * In a real browser, with the real caption face: a slider starts where its
 * block is drawn, one step moves that block and not the other, and the two
 * brought together never touch. That only holds while the sliders measure the
 * caption in the face the preview draws, which no other test can see. The
 * arithmetic, at every position, length, ratio and size, is held with the
 * server's canvas (`captionFitsCanvas.test.ts`), and what each slider sends by
 * `captionSliders.test.tsx` (Issue #1971).
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const FACT_TEXT = "When {NAME} does pushups, {SUBJ} doesn't push {REFL} up – {Subj} pushes the Earth down.";

/**
 * The preview's caption ink, read from the canvas's middle columns (clear of
 * the watermark): the bands of rows holding caption-coloured pixels, and the
 * canvas height. Each caption line is one band; lines drawn over each other
 * merge into one.
 */
async function inkBands(page: Page): Promise<{ bands: { from: number; to: number }[]; height: number }> {
  return page.locator('canvas[aria-label="Overhype preview"]').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const ctx = canvas.getContext("2d")!;
    const x0 = Math.floor(canvas.width * 0.2);
    const w = Math.floor(canvas.width * 0.6);
    const { data } = ctx.getImageData(x0, 0, w, canvas.height);
    const bands: { from: number; to: number }[] = [];
    let open: { from: number; to: number } | null = null;
    for (let y = 0; y < canvas.height; y++) {
      let ink = false;
      for (let x = 0; x < w && !ink; x++) {
        const i = (y * w + x) * 4;
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
        // White text, or the name's orange; the backdrop is #111 and the outline black.
        ink = (r > 200 && g > 200 && b > 200) || (r > 200 && g > 80 && g < 160 && b < 90);
      }
      if (ink) {
        if (open) open.to = y;
        else bands.push((open = { from: y, to: y }));
      } else open = null;
    }
    return { bands, height: canvas.height };
  });
}

/** The preview redraws on the frame after a change. */
const redrawn = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

test.describe("Overhype builder caption position sliders (Issue #1260)", () => {
  // A builder is for members: signed out, it opens Create account (Issue
  // #1731, version 3). One sign-in for the file, its session reused: an
  // account may sign in 30 times in 15 minutes, and the shard's other specs
  // sign in as this account too.
  let session: Session;
  test.beforeAll(async ({ browser }, testInfo) => {
    const { baseURL, storageState } = testInfo.project.use;
    const context = await browser.newContext({ baseURL, storageState });
    await signInThroughForm(await context.newPage(), FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    session = await context.storageState();
    await context.close();
  });
  test.use({ storageState: async ({}, use) => { await use(session); } });

  test("the top slider starts where its block is drawn, one step moves that block alone, and at its limit it stops short of the other", async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await seedIdentity(page, "David Franklin", "he/him");
    await stubPublicFacts(page, { facts: [factDetail({ id: 1260, text: FACT_TEXT })] });
    await page.goto("/facts/1260/overhype");
    await expect(page.locator('canvas[aria-label="Overhype preview"]')).toHaveAttribute("data-caption-font-status", "ready");
    await page.getByTestId("aspect-portrait").click();
    await page.getByTestId("adjust-text-trigger").click();
    const top = page.getByRole("slider", { name: "Top position" });
    const at = async (what: "now" | "min" | "max") => Number(await top.getAttribute(`aria-value${what}`));
    await redrawn(page);

    const before = await inkBands(page);
    const topLines = before.bands.length - 2; // the bottom half is two lines in portrait
    expect(topLines, "the caption is drawn, its top half over several lines").toBeGreaterThan(2);
    // The top block starts at its slider's upper end: the five-line block cannot sit at the 17% default.
    expect(await at("now")).toBe(await at("min"));
    await top.focus();
    await page.keyboard.press("ArrowRight");
    await redrawn(page);
    const after = await inkBands(page);
    expect(after.bands[0]!.from, "one step on the top slider moves the top block down").toBeGreaterThan(before.bands[0]!.from);
    expect(after.bands[topLines]!.from, "the bottom block did not move").toBe(before.bands[topLines]!.from);

    await page.keyboard.press("End");
    await redrawn(page);
    expect(await at("now")).toBe(await at("max"));
    const together = await inkBands(page);
    expect(together.bands.length, "every line is still separate (lines drawn over each other merge)").toBe(before.bands.length);
    expect(together.bands[topLines]!.from, "the bottom block still did not move").toBe(before.bands[topLines]!.from);
    expect(together.bands.at(-1)!.to, "nothing cut by the bottom edge").toBeLessThan(together.height - 1);
  });
});
