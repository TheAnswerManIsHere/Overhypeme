/**
 * The acceptance canary (the Shell, KITT #370). Permanent, and mapped to no
 * plan item: it keeps the acceptance job non-empty, and carries the fixture's
 * lock annotation into the evidence, while no feature has a manifest or after
 * the last one is retired. Without a test that carries the annotation, the
 * review gate refuses a product PR's evidence ("the evidence names no lock").
 *
 * It checks only that a visitor reaches the home page through the fixture,
 * so a broken fixture or stack shows here rather than as a feature's failure.
 * (Shell demo step D-pair: an unrelated PR overlapping an amendment, closed unmerged.)
 */
import { expect, test } from "./fixture";

test("a visitor opens the home page", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status(), "the home page is served").toBeLessThan(400);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByText("Something broke")).toHaveCount(0);
});
