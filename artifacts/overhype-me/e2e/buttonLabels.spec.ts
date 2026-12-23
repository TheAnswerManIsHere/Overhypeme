/**
 * Every button's label stays inside its button on a phone (walk item W31,
 * Issue #1566; W26 was the first case). Every customer surface in the
 * accessibility inventory (`a11y/inventory.ts`) is opened at phone width, with
 * its open states, so a new page is checked by having its entry. Two screens
 * the walk found, reached only by doing something first, are opened here too.
 */
import { expect, test, type Page } from "@playwright/test";
import { INVENTORY } from "./a11y/inventory";
import { openEntry, settle, signedIn } from "./a11y/open";
import { labelsLeavingButtons } from "./helpers/buttonLabels";
import { boxOf } from "./helpers/box";
import { seedIdentity } from "./helpers/identity";

const PHONE = { width: 390, height: 844 };
/** The narrowest phones still in use: Submit's buttons stack there. */
const SMALL_PHONE = { width: 320, height: 640 };

test.describe("button labels at phone width", () => {
  test.describe.configure({ mode: "parallel" });
  test.use({ viewport: PHONE });

  for (const entry of INVENTORY.filter((e) => e.audience === "customer")) {
    test.describe(() => {
      if (entry.firstVisit) test.use({ storageState: { cookies: [], origins: [] } });
      test(`${entry.id}`, async ({ page }) => {
        await openEntry(page, entry);
        expect(await labelsLeavingButtons(page), entry.url).toEqual([]);
        for (const state of entry.states ?? []) {
          await page.goto(entry.url);
          await entry.ready(page);
          await state.open(page);
          await settle(page);
          expect(await labelsLeavingButtons(page), `${entry.url}, ${state.name}`).toEqual([]);
        }
      });
    });
  }

  /** Submit's preview step, whose button says one of four things. */
  async function openPreview(page: Page, verdict: Record<string, unknown>): Promise<void> {
    await seedIdentity(page);
    await signedIn(page, "free");
    await page.route("**/api/ai/tokenize-fact", (r) => r.fulfill({ json: { template: "{NAME} out-stared a lighthouse." } }));
    await page.route("**/api/ai/check-duplicate", (r) => r.fulfill({ json: verdict }));
    await page.route("**/api/ai/suggest-hashtags", (r) => r.fulfill({ json: { hashtags: [] } }));
    await page.goto("/submit");
    await page.getByPlaceholder(/When David does pushups/).fill("Alex out-stared a lighthouse, and it looked away first.");
    await page.getByRole("button", { name: /Preview/ }).click();
    await expect(page.getByTestId("submit-fact")).toBeVisible();
  }

  test("Submit a fact, the preview", async ({ page }) => {
    await openPreview(page, { outcome: "distinct", isDuplicate: false, confidence: 1, llmChecked: true });
    await settle(page);
    expect(await labelsLeavingButtons(page)).toEqual([]);
  });

  test("Submit a fact, the preview of a fact like one that exists", async ({ page }) => {
    await openPreview(page, { outcome: "duplicate", isDuplicate: true, confidence: 82, matchingFactId: 4242, matchingFactText: "{NAME} blinked.", matchingCanonicalText: "Alex blinked.", llmChecked: true });
    const submit = page.getByTestId("submit-fact");
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    await expect(submit).toHaveText(/Submit anyway/);
    for (const viewport of [PHONE, SMALL_PHONE]) {
      await page.setViewportSize(viewport);
      await settle(page);
      expect(await labelsLeavingButtons(page), `${viewport.width} px`).toEqual([]);
      // Each label is on one line: the buttons stack before a label wraps.
      expect((await boxOf(submit)).height, `${viewport.width} px`).toBe((await boxOf(edit)).height);
    }
    expect((await boxOf(submit)).y, "stacked on the narrowest phone").toBeGreaterThan((await boxOf(edit)).y);
  });

  test("Pricing, a Legendary member", async ({ page }) => {
    await seedIdentity(page);
    await signedIn(page, "paid");
    await page.goto("/pricing");
    await expect(page.getByTestId("pricing-manage-membership")).toBeVisible();
    await settle(page);
    expect(await labelsLeavingButtons(page)).toEqual([]);
  });

  test("the check sees a label that leaves its button, and not one that is shortened or for screen readers", async ({ page }) => {
    await page.setContent(`
      <button style="width:120px;height:40px;font:20px sans-serif">Looks Great — Submit this now</button>
      <a href="#" style="display:block;width:60px;border:1px solid;white-space:nowrap">Manage membership</a>
      <button style="width:200px;height:40px">Fits</button>
      <button style="width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Shortened on purpose</button>
      <button style="width:40px;height:40px"><span style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">Close this window</span>×</button>
      <a href="#">an ordinary link in a sentence</a>`);
    const found = await labelsLeavingButtons(page);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("Looks Great — Submit");
    expect(found[1]).toContain("Manage membership");
  });
});
