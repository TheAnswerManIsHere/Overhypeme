/**
 * A helper for the Shell demonstration feature's acceptance tests (KITT #370,
 * Phase 2; docs/plans/PLAN_SHELL_DEMO.md). Throwaway: removed with the
 * feature. Unlocked until a revised acceptance PR lists it in the manifest's
 * `helpers`, which makes it part of the locked set.
 */
import type { Page } from "@playwright/test";

/** The text a visitor reads at /shell-demo.txt. */
export async function readDemoPage(page: Page): Promise<string> {
  await page.goto("/shell-demo.txt");
  // Lines trimmed one by one, so trailing spaces never decide a match.
  return (await page.locator("body").innerText()).split("\n").map((l) => l.trim()).join("\n").trim();
}
