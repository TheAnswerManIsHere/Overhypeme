/**
 * Keyboard review and the AI's triage suggestion, in a real browser (launch
 * Phase 13, increment 3; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Testing Plan*, Keyboard and Triage suggestion).
 *
 * What it owns is the screen: the suggestion shows on Triage with its reason
 * and that David decides; j / k move between facts; a key typed into a field
 * does nothing; a reject key waits for a second press, and only that second
 * press rejects; Esc cancels it; `a` accepts; `?` opens the shortcut sheet.
 *
 * The reviews and their routes are stubbed: that the server stores the
 * suggestion and never acts on it is phase13.triageSuggestion.test.ts.
 */
import { expect, test, type Page, type Route } from "@playwright/test";

const DESKTOP = { width: 1440, height: 1000 };
const REVIEWS = [
  { id: 9711, text: "Alex taught the moon to blink" },
  { id: 9712, text: "Alex once out-waited a glacier" },
];

async function stubQueue(page: Page): Promise<{ rejects: () => Array<{ id: number; rejectionReason: string }>; accepts: () => number[] }> {
  const rejects: Array<{ id: number; rejectionReason: string }> = [];
  const accepts: number[] = [];
  const row = (r: (typeof REVIEWS)[number]) => ({
    id: r.id, submittedText: r.text, matchingFactId: null, matchingSimilarity: 0, status: "pending",
    workflowStage: "triage", stagingFactId: null, stagingFact: null,
    reason: null, adminNote: null, createdAt: "2026-12-03T00:00:00.000Z", reviewedAt: null, submitter: null, matchingFact: null,
    approvedFactId: null, hashtags: [], enrichment: null, enrichmentStatus: null,
    rendersRunning: false, renderReviewState: null, readingStatus: null,
    duplicate: { state: "distinct" },
  });
  await page.route(/\/api\/admin\/reviews(\?.*)?$/, (route: Route) => route.fulfill({ json: { reviews: REVIEWS.map(row), total: REVIEWS.length, page: 1, limit: 20 } }));
  await page.route(/\/api\/admin\/reviews\/suggestion-agreement$/, (route: Route) => route.fulfill({ json: { decided: 5, matched: 4 } }));
  for (const r of REVIEWS) {
    await page.route(new RegExp(`/api/admin/reviews/${r.id}(\\?.*)?$`), (route: Route) => {
      if (route.request().method() !== "GET") return route.continue();
      return route.fulfill({ json: {
        ...row(r),
        visualConcepts: { status: null, candidates: [], current: false, humorNote: null },
        triageSuggestion: { status: "ok", suggestion: "lame", reason: `A flat boast: ${r.text}.`, model: "test-model", at: "2026-12-03T00:01:00.000Z", note: null },
      } });
    });
    await page.route(new RegExp(`/api/admin/reviews/${r.id}/reject$`), (route: Route) => {
      rejects.push({ id: r.id, ...(route.request().postDataJSON() as { rejectionReason: string }) });
      return route.fulfill({ json: { success: true } });
    });
    await page.route(new RegExp(`/api/admin/reviews/${r.id}/provisional-approve$`), (route: Route) => {
      accepts.push(r.id);
      return route.fulfill({ json: { success: true, workflowStage: "reading" } });
    });
  }
  return { rejects: () => rejects, accepts: () => accepts };
}

/** The review window's heading names the open review. */
const openReview = (page: Page) => page.getByRole("heading", { name: /^Review #\d+$/ });

test.describe("Admin · moderation · keyboard review", () => {
  test.beforeEach(async ({ context, page }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
    await page.setViewportSize(DESKTOP);
  });

  test("shows the suggestion, moves with j / k, and ignores keys typed in a field", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByTestId("suggestion-agreement")).toHaveText("AI suggestion matched your call on 4 of 5 decided facts");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();

    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);
    const card = page.getByTestId("triage-suggestion");
    await expect(card).toHaveAttribute("data-status", "ok");
    await expect(card).toContainText("AI suggests: Reject: lame");
    await expect(card).toContainText(`A flat boast: ${REVIEWS[0]!.text}.`);
    await expect(card).toContainText("You decide");

    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    const note = page.getByPlaceholder(/personal message/i);
    await note.click();
    await page.keyboard.type("a 2 2 j");
    await expect(note).toHaveValue("a 2 2 j");
    await expect(openReview(page), "j typed in the note moves nothing").toHaveText(`Review #${REVIEWS[0]!.id}`);
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);
    expect(server.accepts(), "a typed in the note accepts nothing").toEqual([]);
    expect(server.rejects()).toEqual([]);
  });

  test("a reject key waits for its second press; Esc cancels; a accepts", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    await page.keyboard.press("2");
    await expect(page.getByTestId("reject-armed")).toContainText("Press 2 again to reject as spam");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);
    expect(server.rejects(), "nothing rejected on the first press").toEqual([]);

    await page.keyboard.press("4");
    await expect(page.getByTestId("reject-armed")).toContainText("Press 4 again to reject as lame");
    await page.keyboard.press("4");
    await expect.poll(() => server.rejects()).toEqual([{ id: REVIEWS[0]!.id, rejectionReason: "lame" }]);

    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await page.keyboard.press("a");
    await expect.poll(() => server.accepts()).toEqual([REVIEWS[1]!.id]);

    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toContainText("press it twice to confirm");
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
  });
});
