/**
 * Acceptance test for "one builder", increment 7: a spending stop met by the
 * look at a finished AI Image (docs/plans/PLAN_ONE_BUILDER.md, Issue #2377).
 * LOCKED once merged: .agents/acceptance/one-builder.json maps it to its plan
 * item. It runs on the AI spending server, one test at a time.
 */
import { expect, obligation, test } from "./fixture";
import { SOON, chooseNewPhoto, freshStart, giveHypium, hypium, member, ringsOnce, setAi, spendEarlierHypium, sql, startDrawing } from "./aiSpendKit";
import { DRAWN, carryOn, draw, saveIt } from "./oneBuilderKit";
import { USUAL, ready, settings } from "./oneBuilderPlaceKit";
import { makeAccount } from "./walkRemovalsKit";

test.beforeEach(async ({ browser }) => {
  test.setTimeout(240_000);
  await freshStart(browser);
});
test.afterEach(() => { setAi({}); });

// Read through this server's own control directory: the other builder tests' readings use the purchase server's.
const newestImage = (user: string): string => sql("SELECT coalesce(max(id)::text, '') FROM user_ai_images WHERE user_id = :'user' AND image_type = 'member_picture' AND deleted_at IS NULL;", { user });
const madeFrom = (user: string): string => sql("SELECT string_agg(coalesce(image_source->>'aiImageId', ''), ',') FROM overhypes WHERE created_by_id = :'user' AND deleted_at IS NULL;", { user });

test("a member's spending stop reached as the AI Image finishes still delivers it for 1 Hy, and its caption opens as today", async ({ browser }) => {
  // A member of its own: the shared ones are known by other tests to have made nothing.
  const { id: user, email } = makeAccount(sql, "free");
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const page = await member(browser, email);
  await obligation("MNC-16", async () => {
    await chooseNewPhoto(page);
    await expect(draw(page), "the photo has passed its own checks, at their usual price").toBeEnabled(SOON);
    // The last check on the finished picture takes the account past its $10 for the day, so nothing more may be asked of an AI for it.
    setAi({ usd: { safetyCheck: 10.5 } });
    await startDrawing(page);
    await expect(carryOn(page)).toBeVisible(DRAWN);
    await expect.poll(() => newestImage(user), DRAWN).not.toBe("");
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
    expect(madeFrom(user), "one Overhype, of that AI Image").toBe(newestImage(user));
    await ringsOnce(page, "ai_spend_account_stop", user);
  });
});
