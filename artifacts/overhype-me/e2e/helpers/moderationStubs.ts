/**
 * @purpose The moderation queue stubbed for browser tests (launch Phase 13, increment 3; Issue #1618): fact reviews at the Triage stage, each with its detail, wording, reject and accept routes, and what the page sent to them.
 */
import type { Page, Route } from "@playwright/test";

export const REVIEWS = [
  { id: 9711, text: "Alex taught the moon to blink" },
  { id: 9712, text: "Alex once out-waited a glacier" },
];

/** A third review, for the tests that need a middle of the page (#1594). */
export const THREE = [...REVIEWS, { id: 9713, text: "Alex once taught thunder to whisper" }];

/**
 * Stubs the queue with `reviews` (two by default). `total` larger than the
 * page advertises a second page, which navigation must never cross.
 */
export async function stubQueue(page: Page, reviews: ReadonlyArray<{ id: number; text: string }> = REVIEWS, total = reviews.length): Promise<{ rejects: () => Array<{ id: number; rejectionReason: string }>; accepts: () => number[] }> {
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
