/**
 * What of the admin screens only a browser can show: how the fact sheet fits a
 * phone and a tablet, and the moderation page's gags step from its layout to
 * the real server refusing a save.
 *
 * What each screen, row, tab and count says is held by unit tests beside the
 * code (`AdminLayout.shell`, `facts`, `emailQueue`, `moderation.section`,
 * `users`, `invites`, `aiSettings`, `FactSheet`, `BulkActions`); the faults each
 * was seen to notice are in `docs/tests/BROWSER_TEST_PROOF.md` (Issue #1971).
 *
 * A fact or a review in moderation is read from typed stubs
 * (`helpers/adminStubs.ts`), because the dev stack's database has neither and
 * making one takes the AI pipeline. Saves are never stubbed.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:screens`, with the dev
 * stack up and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { adminFactRow, enrichmentWithConcept, stubAdminFacts, stubConceptReview } from "./helpers/adminStubs";
import { boxOf } from "./helpers/box";

/** 2,750 characters dense with {NAME}: fits the box (3,000), but past the 3,500-character pooled budget once names are filled in. */
const OVER_BUDGET_CONCEPT = "{NAME} leaps the canyon. ".repeat(110);

/** The server's refusal sentence for an over-budget Concept, N being the worst-case filled-in length. */
const BUDGET_SENTENCE =
  /^The Visual Concept expands to up to (\d+) characters once names\/pronouns are filled in; the maximum is 3500\. Shorten it or use fewer personalization tokens\.$/;

const TABS = ["overview", "reading", "gags", "renders", "history"];

/** Open a stubbed fact's sheet from the Facts list. */
async function openSheet(page: Page, id: number, text: string) {
  await stubAdminFacts(page, [{ row: adminFactRow({ id, text }), enrichment: enrichmentWithConcept("{NAME} stands beside a pile of stopped clocks.") }]);
  await page.goto("/admin/facts");
  await page.getByTestId(`fact-row-${id}`).click();
  const sheet = page.getByTestId("fact-sheet");
  await expect(sheet.getByTestId("sheet-wording")).toHaveText(text);
  await expect(sheet.getByTestId("sheet-panel-overview")).toBeVisible();
  return sheet;
}

test.describe("Admin described screens", () => {
  test.beforeEach(async ({ context }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  });

  // Plan Phase 3 Definition of Done ("the sheet is usable at phone width") with
  // a fact at the 2,000-character limit (PR #1217 round 1).
  test("on a phone the fact sheet fills the screen, and the longest fact leaves its tabs, panel and Deactivate on it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const long = `{NAME} ${"outlasted every clock in the building, then the building. ".repeat(40)}`.slice(0, 2000);
    const sheet = await openSheet(page, 97103, long);
    const box = await boxOf(sheet, "the sheet");
    expect({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }, "the whole screen").toEqual({ x: 0, y: 0, width: 390, height: 844 });
    expect(await sheet.evaluate((el) => el.scrollWidth), "nothing in the sheet runs off the side").toBeLessThanOrEqual(390);
    for (const t of TABS) await expect(sheet.getByTestId(`sheet-tab-${t}`), `tab ${t} is on screen`).toBeInViewport({ ratio: 1 });
    await expect(sheet.getByTestId("deactivate-fact-button"), "Deactivate is on screen").toBeInViewport({ ratio: 1 });
    await expect(sheet.getByRole("button", { name: "Close the fact sheet" }), "Close is on screen").toBeInViewport({ ratio: 1 });
    expect((await boxOf(sheet.getByTestId("sheet-panel-overview"), "the overview panel")).height, "the panel keeps a workable height").toBeGreaterThan(300);

    // The rest of the wording is reached by hand: the wheel over its box.
    const wording = sheet.getByTestId("sheet-wording");
    await wording.hover();
    await page.mouse.wheel(0, 300);
    await expect.poll(() => wording.evaluate((el) => el.scrollTop), { message: "the wording scrolls inside its box" }).toBeGreaterThan(0);
  });

  // Issue #1283: on a tablet the sheet is pinned near the top, so a short tab
  // (History with nothing recorded) never moves the title or the tab row.
  test("on a tablet the fact sheet stays pinned near the top: switching to a short tab never moves the tabs", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1366 });
    const sheet = await openSheet(page, 97104, "{NAME} taught the tide to wait.");
    const tabRow = sheet.getByRole("tablist");
    const sheetTop = (await boxOf(sheet)).y;
    const tabsTop = (await boxOf(tabRow)).y;
    expect(sheetTop, "the sheet sits near the top, not centred").toBeLessThan(1366 * 0.1);
    for (const t of ["history", "gags", "overview"]) {
      await sheet.getByTestId(`sheet-tab-${t}`).click();
      await expect(sheet.getByTestId(`sheet-panel-${t}`)).toBeVisible();
      expect((await boxOf(sheet)).y, `sheet top on ${t}`).toBe(sheetTop);
      expect((await boxOf(tabRow)).y, `tab row on ${t}`).toBe(tabsTop);
    }
  });

  // PR234 step 1 and PR687 step 4: the gag ideas sit above the gags (David,
  // 2026-12-03), and a Visual Concept over the prompt's budget is refused by
  // the real server in words, with the edit kept.
  test("moderation's gags step puts the gag ideas above the gags, and the server's refusal of an over-long one keeps the edit", async ({ page }) => {
    await stubConceptReview(page, {
      id: 98101,
      submittedText: "{NAME} leaps canyons.",
      stagingFactId: 98102,
      enrichment: enrichmentWithConcept("{NAME} leaps a canyon in one stride."),
    });
    await page.goto("/admin/moderation");
    await page.getByText('"{NAME} leaps canyons."', { exact: true }).first().click();
    const card = page.getByTestId("visual-concept-card");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("workbench-phase")).toHaveText("Writing gags");
    const top = async (testId: string) => (await boxOf(page.getByTestId(testId), testId)).y;
    const order = [await top("workbench-phase"), await top("visual-concepts"), await top("gags-panel")];
    expect(order, "the phase, then the gag ideas, then the gags").toEqual([...order].sort((a, b) => a - b));

    const scene = card.getByTestId("visual-concept-textarea");
    await scene.fill(OVER_BUDGET_CONCEPT);
    // The gag save (PUT /api/admin/facts/:id/gags/:gagId) reaches the real server.
    const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/admin\/facts\/98102\/gags\/\d+$/.test(r.url()));
    await page.getByTestId("gag-save").click();
    expect((await saved).status(), "the real server refuses the save").toBe(400);
    await expect(page.getByTestId("gag-error")).toHaveText(BUDGET_SENTENCE);
    await expect(scene, "the refused edit stays in the box so it can be shortened").toHaveValue(OVER_BUDGET_CONCEPT);
  });
});
