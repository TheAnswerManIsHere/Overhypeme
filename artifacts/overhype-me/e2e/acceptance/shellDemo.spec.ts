/**
 * The Shell demonstration feature's acceptance tests (KITT #370, Phase 2;
 * docs/plans/PLAN_SHELL_DEMO.md). Throwaway: removed with the feature,
 * through an amendment, once the demonstration is complete.
 */
import { expect, obligation, test } from "./fixture";

test.describe("shell demo", () => {
  test("PI-1: a visitor reads that the Shell holds", async ({ page }) => {
    await page.goto("/shell-demo.txt");
    await obligation("PI-1", async () => {
      await expect(page.locator("body")).toContainText("The Shell holds", { timeout: 5_000 });
    });
  });

  test("PI-2: the page also reads that increment 2 was delivered", async ({ page }) => {
    await page.goto("/shell-demo.txt");
    await obligation("PI-2", async () => {
      await expect(page.locator("body")).toContainText("Increment 2 delivered", { timeout: 5_000 });
    });
  });

  test("MNC-1: a visitor still reaches the home page", async ({ page }) => {
    await page.goto("/");
    await obligation("MNC-1", async () => {
      await expect(page.getByRole("main")).toBeVisible();
    });
  });
});
