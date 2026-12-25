/**
 * Acceptance test for "one builder", increment 7: a spending stop met by the
 * look at a finished AI Image (docs/plans/PLAN_ONE_BUILDER.md, Issue #2377).
 * LOCKED once merged: .agents/acceptance/one-builder.json maps it to its plan
 * item. It runs on the AI spending server, one test at a time.
 */
import { expect, obligation, test } from "./fixture";
import { SOON, chooseNewPhoto, free, freshStart, giveHypium, hypium, member, setAi, spendEarlierHypium, startDrawing } from "./aiSpendKit";
import { DRAWN, carryOn, finishedOf, imagesOf, saveIt } from "./oneBuilderKit";
import { USUAL, ready, settings } from "./oneBuilderPlaceKit";

test.beforeEach(async ({ browser }) => {
  test.setTimeout(240_000);
  await freshStart(browser);
});
test.afterEach(() => { setAi({}); });

test("a member's spending stop reached as the AI Image finishes still delivers it for 1 Hy, and its caption opens as today", async ({ browser }) => {
  const email = free(0); // free(3) has used its photos for the day by now (aiSpendAlert.spec.ts)
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const had = imagesOf(email).length;
  const page = await member(browser, email);
  await obligation("MNC-16", async () => {
    await chooseNewPhoto(page);
    // The last check on the finished picture takes the account past its $10 for the day, so nothing more may be asked of an AI for it.
    setAi({ usd: { safetyCheck: 10.5 } });
    await startDrawing(page);
    await expect(carryOn(page)).toBeVisible(DRAWN);
    await expect.poll(() => imagesOf(email).length, DRAWN).toBe(had + 1);
    await expect.poll(() => hypium(page), SOON).toBe(0);
    await page.waitForTimeout(3_000);
    expect(await hypium(page), "charged once and not given back").toBe(0);
    await carryOn(page).click();
    await ready(page);
    const at = await settings(page);
    expect(at.size, "the usual size of an upright picture").toBe(USUAL.portrait);
    expect(at.top, "the first words near the top").toBeLessThanOrEqual(18);
    expect(at.bottom, "the last near the foot").toBeGreaterThanOrEqual(82);
    await saveIt(page);
    expect(finishedOf(email)[0]).toMatchObject({ aiImageId: imagesOf(email)[0]!.id });
  });
});
