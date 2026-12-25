/**
 * Acceptance tests for "one builder" whose drawing is refused
 * (docs/plans/PLAN_ONE_BUILDER.md, Issue #2295). LOCKED once
 * merged: .agents/acceptance/one-builder.json maps each to its plan item. They
 * run on the AI spending server, where the AI's answers are set for everyone
 * at once and the tests run one at a time.
 */
import { expect, obligation, test } from "./fixture";
import { FACT_ID, SOON, chooseNewPhoto, free, freshStart, giveHypium, hypium, member, setAi, spendEarlierHypium, sql, startDrawing } from "./aiSpendKit";
import { save } from "./oneBuilderKit";

test.beforeEach(async ({ browser }) => {
  test.setTimeout(150_000);
  await freshStart(browser);
});
test.afterEach(() => { setAi({}); });

const finished = (email: string): number => Number(sql("SELECT count(*) FROM overhypes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email';", { email }));

test("a refused drawing gives its Hy back", async ({ browser }) => {
  const email = free(0); // free(3) has used its photos for the day by now (aiSpendAlert.spec.ts)
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const page = await member(browser, email);
  await obligation("MNC-1", async () => {
    await chooseNewPhoto(page);
    setAi({ refusePictures: true });
    await startDrawing(page);
    await expect.poll(() => hypium(page), SOON).toBe(0);
    await expect.poll(() => hypium(page), { message: "the Hy comes back", timeout: 60_000 }).toBe(1);
  });
});

test("a refused drawing never opens the caption step, and is never a background to choose", async ({ browser }) => {
  const email = free(0); // free(3) has used its photos for the day by now (aiSpendAlert.spec.ts)
  spendEarlierHypium(email);
  giveHypium(email, "bought", 1);
  const page = await member(browser, email);
  await obligation("MNC-4", async () => {
    await chooseNewPhoto(page);
    setAi({ refusePictures: true });
    await startDrawing(page);
    await expect(page.getByTestId("ai-picture-status")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("ai-picture-continue")).toHaveCount(0);
    await page.waitForTimeout(2_000);
    expect(new URL(page.url()).pathname).toBe(`/facts/${FACT_ID}/ai-image`);
    await expect(save(page)).toHaveCount(0);
    expect(finished(email)).toBe(0);
    const attempt = sql("SELECT max(p.id) FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email';", { email });
    await page.goto(`/facts/${FACT_ID}/ai-image?attempt=${attempt}`);
    await expect(page.getByTestId("ai-picture-status")).toBeVisible(SOON);
    await expect(save(page)).toHaveCount(0);
  });
});
