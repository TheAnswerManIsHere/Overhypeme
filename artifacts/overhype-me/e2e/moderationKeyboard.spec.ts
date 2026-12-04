/**
 * Keyboard review and the AI's triage suggestion, in a real browser (launch
 * Phase 13, increment 3; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Testing Plan*, Keyboard and Triage suggestion).
 *
 * What it owns is the screen: the suggestion shows on Triage with its reason
 * and that David decides; j / k move between facts; a key typed into a field
 * does nothing; a reject key waits for a second press — a held key's repeats
 * are not one — and only that second press rejects; Esc cancels it; `a`
 * accepts; `?` opens the shortcut sheet. A saved wording puts the shown
 * suggestion aside until its replacement lands, and a suggestion waiting on
 * paused AI is watched until it finishes.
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

type Suggestion = { status: string; suggestion: string | null; reason: string | null; model: string | null; at: string | null; note: string | null };
const ok = (suggestion: string, reason: string): Suggestion => ({ status: "ok", suggestion, reason, model: "test-model", at: "2026-12-03T00:01:00.000Z", note: null });
const pending = (note: string | null = null): Suggestion => ({ status: "pending", suggestion: null, reason: null, model: null, at: null, note });

/**
 * `later` replaces a review's suggestion after that many more detail reads —
 * a job finishing while the review is open.
 */
async function stubQueue(page: Page, opts: { initial?: Record<number, Suggestion>; later?: Record<number, { after: number; then: Suggestion }> } = {}): Promise<{ rejects: () => Array<{ id: number; rejectionReason: string }>; accepts: () => number[]; finishAfter: (id: number, after: number, then: Suggestion) => void }> {
  const rejects: Array<{ id: number; rejectionReason: string }> = [];
  const accepts: number[] = [];
  const texts = new Map(REVIEWS.map((r) => [r.id, r.text]));
  const suggestions = new Map<number, Suggestion>(REVIEWS.map((r) => [r.id, opts.initial?.[r.id] ?? ok("lame", `A flat boast: ${r.text}.`)]));
  const later = new Map(Object.entries(opts.later ?? {}).map(([k, v]) => [Number(k), { ...v }]));
  const row = (r: (typeof REVIEWS)[number]) => ({
    id: r.id, submittedText: texts.get(r.id)!, matchingFactId: null, matchingSimilarity: 0, status: "pending",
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
      const l = later.get(r.id);
      if (l && --l.after < 0) { suggestions.set(r.id, l.then); later.delete(r.id); }
      return route.fulfill({ json: {
        ...row(r),
        visualConcepts: { status: null, candidates: [], current: false, humorNote: null },
        triageSuggestion: suggestions.get(r.id),
      } });
    });
    await page.route(new RegExp(`/api/admin/reviews/${r.id}/wording$`), (route: Route) => {
      const { text } = route.request().postDataJSON() as { text: string };
      texts.set(r.id, text);
      // The server replaces the suggestion with a request for the new wording.
      suggestions.set(r.id, pending());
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
  return { rejects: () => rejects, accepts: () => accepts, finishAfter: (id, after, then) => { later.set(id, { after, then }); } };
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

    // The window closes and the list reloads; then k opens the last fact.
    await expect(openReview(page)).toHaveCount(0);
    await expect(page.getByText(`"${REVIEWS[1]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("k");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[1]!.id}`);
    await page.keyboard.press("a");
    await expect.poll(() => server.accepts()).toEqual([REVIEWS[1]!.id]);

    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toContainText("press it twice to confirm");
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
  });

  test("a saved wording puts the old suggestion aside and shows the new one when it lands", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("j");
    const card = page.getByTestId("triage-suggestion");
    await expect(card).toContainText(`A flat boast: ${REVIEWS[0]!.text}.`);

    await page.getByTestId("submission-wording-input").fill("Alex taught the moon to wink twice");
    await expect(card).toHaveAttribute("data-status", "stale");
    server.finishAfter(REVIEWS[0]!.id, 1, ok("accept", "Specific and absurd."));
    await page.getByTestId("submission-wording-save").click();
    await expect(card, "the old advice never returns for the new wording").not.toContainText("A flat boast");
    await expect(card).toContainText("AI suggests: Accept");
    await expect(card).toContainText("Specific and absurd.");
  });

  test("a suggestion waiting on paused AI is still watched, and shows when it lands", async ({ page }) => {
    await stubQueue(page, {
      initial: { [REVIEWS[0]!.id]: pending("Paid AI is paused; the suggestion waits for it.") },
      later: { [REVIEWS[0]!.id]: { after: 1, then: ok("spam", "An advert.") } },
    });
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("j");
    const card = page.getByTestId("triage-suggestion");
    await expect(card).toContainText("Suggestion unavailable: Paid AI is paused");
    await expect(card, "paid AI resumed and the job finished, with the review left open").toContainText("AI suggests: Reject: spam", { timeout: 25_000 });
  });

  test("while the shortcut sheet is open, no key acts on the fact behind it", async ({ page }) => {
    const server = await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    // A reject waiting for its second press is cancelled by opening the sheet.
    await page.keyboard.press("2");
    await expect(page.getByTestId("reject-armed")).toBeVisible();
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcut-sheet")).toBeVisible();
    await expect(page.getByTestId("reject-armed")).toHaveCount(0);

    for (const key of ["a", "4", "4", "2", "j", "p"]) await page.keyboard.press(key);
    await expect(openReview(page), "j moved nothing behind the sheet").toHaveText(`Review #${REVIEWS[0]!.id}`);
    expect(server.accepts(), "a accepted nothing behind the sheet").toEqual([]);
    expect(server.rejects(), "two reject presses rejected nothing behind the sheet").toEqual([]);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
    await expect(page.getByTestId("reject-armed"), "closing the sheet leaves nothing armed").toHaveCount(0);
    await page.keyboard.press("2");
    await expect(page.getByTestId("reject-armed"), "keys work again, with a fresh confirmation").toContainText("Press 2 again");
    expect(server.rejects()).toEqual([]);
  });

  test("a decision still saving never closes the next fact opened with j", async ({ page }) => {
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
    await page.keyboard.press("j");
    await expect(openReview(page)).toHaveText(`Review #${REVIEWS[0]!.id}`);

    await page.keyboard.press("a");
    await expect.poll(() => heldAccepts).toEqual([REVIEWS[0]!.id]);
    await page.keyboard.press("j");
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
});
