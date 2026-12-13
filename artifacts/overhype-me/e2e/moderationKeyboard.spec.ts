/**
 * Keyboard review, in a real browser (launch Phase 13, increment 3; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Testing Plan*, Keyboard).
 *
 * What it owns is the screen: Triage shows the duplicate check and no AI
 * suggestion or agreement count (the suggestion is removed: plan
 * docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md, Issue #1607); k / j move
 * between facts; a key typed into a field does nothing; a reject key waits
 * for a second press — a held key's repeats are not one — and only that
 * second press rejects; Esc cancels it; `a` accepts; `?` opens the shortcut
 * sheet.
 *
 * The reviews and their routes are stubbed: that the server requests and
 * serves no suggestion is triageSuggestionRemoved.test.ts.
 */
import { expect, test, type Page, type Route } from "@playwright/test";

const DESKTOP = { width: 1440, height: 1000 };
const REVIEWS = [
  { id: 9711, text: "Alex taught the moon to blink" },
  { id: 9712, text: "Alex once out-waited a glacier" },
];

/** A third review, for the tests that need a middle of the page (#1594). */
const THREE = [...REVIEWS, { id: 9713, text: "Alex once taught thunder to whisper" }];

/**
 * Stubs the queue with `reviews` (two by default). `total` larger than the
 * page advertises a second page, which navigation must never cross.
 */
async function stubQueue(page: Page, reviews: ReadonlyArray<{ id: number; text: string }> = REVIEWS, total = reviews.length): Promise<{ rejects: () => Array<{ id: number; rejectionReason: string }>; accepts: () => number[] }> {
  const rejects: Array<{ id: number; rejectionReason: string }> = [];
  const accepts: number[] = [];
  const texts = new Map(reviews.map((r) => [r.id, r.text]));
  const row = (r: { id: number; text: string }) => ({
    id: r.id, submittedText: texts.get(r.id)!, matchingFactId: null, matchingSimilarity: 0, status: "pending",
    workflowStage: "triage", stagingFactId: null, stagingFact: null,
    reason: null, adminNote: null, createdAt: "2026-12-03T00:00:00.000Z", reviewedAt: null, submitter: null, matchingFact: null,
    approvedFactId: null, hashtags: [], enrichment: null, enrichmentStatus: null,
    rendersRunning: false, renderReviewState: null, readingStatus: null,
    duplicate: { state: "distinct" },
  });
  await page.route(/\/api\/admin\/reviews(\?.*)?$/, (route: Route) => route.fulfill({ json: { reviews: reviews.map(row), total, page: 1, limit: reviews.length < total ? reviews.length : 20 } }));
  for (const r of reviews) {
    await page.route(new RegExp(`/api/admin/reviews/${r.id}(\\?.*)?$`), (route: Route) => {
      if (route.request().method() !== "GET") return route.continue();
      return route.fulfill({ json: {
        ...row(r),
        visualConcepts: { status: null, candidates: [], current: false, humorNote: null },
      } });
    });
    await page.route(new RegExp(`/api/admin/reviews/${r.id}/wording$`), (route: Route) => {
      const { text } = route.request().postDataJSON() as { text: string };
      texts.set(r.id, text);
      return route.fulfill({ json: { submittedText: text, submittedTextOriginal: r.text, duplicate: { state: "distinct" } } });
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

  test("shows the duplicate check and no AI suggestion, moves with k / j, and ignores keys typed in a field", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("shortcut-sheet-open")).toBeVisible();
    await expect(page.getByTestId("suggestion-agreement"), "no agreement count on the queue header").toHaveCount(0);

    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);
    await expect(page.getByText("Not a duplicate").first(), "the duplicate check still shows").toBeVisible();
    await expect(page.getByTestId("triage-suggestion"), "no AI suggestion on Triage").toHaveCount(0);
    await expect(page.getByText(/AI suggests/)).toHaveCount(0);

    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    const note = page.getByPlaceholder(/personal message/i);
    await note.click();
    await page.keyboard.type("a 2 2 k");
    await expect(note).toHaveValue("a 2 2 k");
    await expect(openReview(page), "k typed in the note moves nothing").toHaveText(`Review #${REVIEWS[0]!.id}`);
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);
    expect(server.accepts(), "a typed in the note accepts nothing").toEqual([]);
    expect(server.rejects()).toEqual([]);
  });

  test("a reject key waits for its second press; Esc cancels; a accepts", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    // Held down, the key repeats: only the first press counts, so it asks and rejects nothing.
    await page.keyboard.down("2");
    await page.keyboard.down("2");
    await page.keyboard.down("2");
    await page.keyboard.up("2");
    await expect(page.getByTestId("reject-armed")).toContainText("Press 2 again to reject as spam");
    expect(server.rejects(), "a held key never confirms itself").toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);
    expect(server.rejects(), "nothing rejected on the first press").toEqual([]);

    await page.keyboard.press("4");
    await expect(page.getByTestId("reject-armed")).toContainText("Press 4 again to reject as lame");
    await page.keyboard.press("4");
    await expect.poll(() => server.rejects()).toEqual([{ id: REVIEWS[0]!.id, rejectionReason: "lame" }]);

    // The window closes and the list reloads; then j opens the last fact.
    await expect(openReview(page)).toHaveCount(0);
    await expect(page.getByText(`"${REVIEWS[1]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await page.keyboard.press("a");
    await expect.poll(() => server.accepts()).toEqual([REVIEWS[1]!.id]);

    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toContainText("press it twice to confirm");
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
  });

  test("while the shortcut sheet is open, no key acts on the fact behind it", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    // A reject waiting for its second press is cancelled by opening the sheet.
    await page.keyboard.press("2");
    await expect(page.getByTestId("reject-armed")).toBeVisible();
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toBeVisible();
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);

    for (const key of ["a", "4", "4", "2", "k", "p"]) await page.keyboard.press(key);
    await expect(openReview(page), "k moved nothing behind the sheet").toHaveText(`Review #${REVIEWS[0]!.id}`);
    expect(server.accepts(), "a accepted nothing behind the sheet").toEqual([]);
    expect(server.rejects(), "two reject presses rejected nothing behind the sheet").toEqual([]);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
    await expect(page.getByTestId("reject-armed"), "closing the sheet leaves nothing armed").toHaveCount(0);
    await page.keyboard.press("2");
    await expect(page.getByTestId("reject-armed"), "keys work again, with a fresh confirmation").toContainText("Press 2 again");
    expect(server.rejects()).toEqual([]);
  });

  for (const [how, moveOn] of [
    ["k", (page: Page) => page.keyboard.press("k")],
    ["the Next button (#1594)", (page: Page) => page.getByTestId("review-next").click()],
  ] as const) test(`a decision still saving never closes the next fact opened with ${how}`, async ({ page }) => {
    const server = await stubQueue(page);
    // Hold the first fact's accept answer until the second fact is open and typed in.
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const heldAccepts: number[] = [];
    await page.route(new RegExp(`/api/admin/reviews/${REVIEWS[0]!.id}/provisional-approve$`), async (route: Route) => {
      heldAccepts.push(REVIEWS[0]!.id);
      await held;
      return route.fulfill({ json: { success: true, workflowStage: "reading" } });
    });
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    await page.keyboard.press("a");
    await expect.poll(() => heldAccepts).toEqual([REVIEWS[0]!.id]);
    await moveOn(page);
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    const note = page.getByPlaceholder(/personal message/i);
    await note.fill("Half-written note on the second fact");

    release();
    // The first fact's answer lands; the second stays open with its note.
    await page.waitForTimeout(500);
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await expect(note).toHaveValue("Half-written note on the second fact");
    expect(server.accepts(), "no decision reached the second fact").toEqual([]);
  });

  test("Previous and Next buttons move as j and k do, mixed with the keys (#1594)", async ({ page }) => {
    await stubQueue(page, THREE);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${THREE[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${THREE[0]!.id}`);

    const previous = page.getByTestId("review-previous");
    const next = page.getByTestId("review-next");
    // The words as they are on screen: lowercase keys in brackets, not the button style's capitals.
    expect(await previous.innerText()).toBe("← Previous (j)");
    expect(await next.innerText()).toBe("Next → (k)");
    await expect(previous).toHaveAccessibleName("Previous fact (j)");
    await expect(next).toHaveAccessibleName("Next fact (k)");

    await next.click();
    await expect(openReview(page)).toHaveText(`Review #${THREE[1]!.id}`);
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${THREE[2]!.id}`);
    await page.getByTestId("review-previous").click();
    await expect(openReview(page)).toHaveText(`Review #${THREE[1]!.id}`);
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${THREE[0]!.id}`);
  });

  test("the buttons grey out at the ends of the page and never cross to the next page", async ({ page }) => {
    // Three on this page of a longer queue: Next on the last must not reach page 2.
    await stubQueue(page, THREE, 40);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${THREE[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${THREE[0]!.id}`);
    await expect(page.getByTestId("review-previous")).toBeDisabled();
    await expect(page.getByTestId("review-next")).toBeEnabled();

    await page.keyboard.press("j");
    await expect(openReview(page), "j on the first moves nothing").toHaveText(`Review #${THREE[0]!.id}`);
    await page.getByTestId("review-next").click();
    await page.getByTestId("review-next").click();
    await expect(openReview(page)).toHaveText(`Review #${THREE[2]!.id}`);
    await expect(page.getByTestId("review-next")).toBeDisabled();
    await expect(page.getByTestId("review-previous")).toBeEnabled();
    await page.keyboard.press("k");
    await expect(openReview(page), "k on the last stays on this page").toHaveText(`Review #${THREE[2]!.id}`);
  });

  test("a page of one fact has both buttons greyed out", async ({ page }) => {
    await stubQueue(page, [REVIEWS[0]!]);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);
    await expect(page.getByTestId("review-previous")).toBeDisabled();
    await expect(page.getByTestId("review-next")).toBeDisabled();
  });

  test("on a phone, the header keeps the buttons, the badges and Close in view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubQueue(page, THREE);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${THREE[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${THREE[0]!.id}`);
    const dialog = page.getByRole("dialog", { name: `Review #${THREE[0]!.id}` });
    for (const el of [dialog.getByTestId("review-previous"), dialog.getByTestId("review-next"), dialog.getByRole("button", { name: "Close" })]) {
      await expect(el).toBeInViewport({ ratio: 1 });
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "no sideways scroll").toBeLessThanOrEqual(0);
    await dialog.screenshot({ path: test.info().outputPath("review-header-phone.png") });
  });

  test("a decision that fails after k moved on shows its error on the queue (#1564)", async ({ page }) => {
    await stubQueue(page);
    // Hold the first fact's accept until the second fact is open, then refuse it.
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let asked = false;
    await page.route(new RegExp(`/api/admin/reviews/${REVIEWS[0]!.id}/provisional-approve$`), async (route: Route) => {
      asked = true;
      await held;
      return route.fulfill({ status: 409, json: { error: "This review was already decided." } });
    });
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    await page.keyboard.press("a");
    await expect.poll(() => asked).toBe(true);
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await expect(page.getByTestId("lost-failure"), "nothing to report while it is still saving").toHaveCount(0);

    release();
    const lost = page.getByTestId("lost-failure");
    await expect(lost).toContainText(`Accept didn't save for Review #${REVIEWS[0]!.id}`);
    await expect(lost).toContainText("This review was already decided.");
    // The second fact stays open, and its window shows no error of the first.
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);

    // Open it reopens the fact the decision was about; Dismiss clears the line.
    await page.keyboard.press("Escape");
    await lost.getByRole("button", { name: "Open it" }).click();
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);
    await page.keyboard.press("Escape");
    await lost.getByRole("button", { name: "Dismiss" }).click();
    await expect(page.getByTestId("lost-failure")).toHaveCount(0);
  });

  test("a decision that fails while its window is open shows the error in the window, not on the queue", async ({ page }) => {
    await stubQueue(page);
    await page.route(new RegExp(`/api/admin/reviews/${REVIEWS[0]!.id}/provisional-approve$`), (route: Route) =>
      route.fulfill({ status: 409, json: { error: "This review was already decided." } }));
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await page.keyboard.press("a");
    await expect(page.getByRole("dialog").getByText("This review was already decided.")).toBeVisible();
    await expect(page.getByTestId("lost-failure")).toHaveCount(0);
  });
});
