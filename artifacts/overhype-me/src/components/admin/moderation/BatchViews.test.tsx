/**
 * The queue's batch views (launch Phase 13, increment 2):
 *  - "Approve selected" sends each render with the pick shown, and reports
 *    each result and one aggregate line;
 *  - "Publish selected" sends each fact with the revision shown; a refused
 *    fact keeps its reason and stays selected;
 *  - an empty view says so.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ReadyToPublish, RendersToReview } from "./BatchViews";

type Call = { url: string; method: string; body: unknown };
function stub(routes: Record<string, (body: unknown) => unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method, body });
    const answer = routes[`${method} ${url}`]?.(body) ?? { error: "no stub" };
    return new Response(JSON.stringify(answer), { status: "error" in (answer as object) ? 500 : 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const RENDER = (attemptId: number, pickAttemptId: number | null) => ({
  reviewId: 1, factId: 2, factText: "{NAME} lifts the moon.", gagId: 3, slot: 1, kind: "male", attemptId, imageUrl: `/img/${attemptId}`, scene: "lifts the moon", pickAttemptId,
});

describe("Renders to review", () => {
  it("approves the selected renders with the picks shown, and reports each and the total", async () => {
    let listed = [RENDER(10, null), RENDER(11, 9)];
    const calls = stub({
      "GET /api/admin/gags/renders-to-review": () => ({ renders: listed, capped: false }),
      "POST /api/admin/gags/approve-batch": () => {
        listed = [RENDER(11, 9)];
        return { results: [
          { attemptId: 10, outcome: "approved" },
          { attemptId: 11, outcome: "refused", code: "PICK_CHANGED", reason: "Another render was approved for this kind since you looked." },
        ] };
      },
    });
    render(<RendersToReview />);
    const items = await screen.findAllByTestId("render-to-review");
    fireEvent.click(within(items[0]!).getByRole("checkbox"));
    fireEvent.click(within(items[1]!).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("approve-selected"));
    expect((await screen.findByTestId("batch-summary")).textContent).toBe("1 approved, 1 refused, 0 failed.");
    const post = calls.find((c) => c.method === "POST")!;
    expect((post.body as { renders: Array<{ attemptId: number; pickAttemptId: number | null }> }).renders.map((r) => [r.attemptId, r.pickAttemptId])).toEqual([[10, null], [11, 9]]);
    await waitFor(() => expect(screen.getAllByTestId("render-to-review")).toHaveLength(1));
    const left = screen.getByTestId("render-to-review");
    expect(within(left).getByTestId("batch-outcome").textContent).toContain("Another render was approved");
    expect((within(left).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  });

  it("says when nothing is waiting", async () => {
    stub({ "GET /api/admin/gags/renders-to-review": () => ({ renders: [], capped: false }) });
    render(<RendersToReview />);
    expect((await screen.findByTestId("renders-review-empty")).textContent).toBe("No renders waiting for approval.");
  });
});

describe("Ready to publish", () => {
  it("publishes the selected facts with their revisions; a refused one keeps its reason and stays selected", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fact = (reviewId: number) => ({ reviewId, factId: reviewId + 100, factText: `fact ${reviewId}`, hashtags: ["strength"], revision: String(reviewId).repeat(64).slice(0, 64), gags: [{ gagId: 1, slot: 1, examples: { male: "/img/m", female: null, pet: null } }] });
    let listed = [fact(1), fact(2)];
    const calls = stub({
      "GET /api/admin/reviews/ready-to-publish": () => ({ facts: listed, capped: false }),
      "POST /api/admin/reviews/publish-batch": () => {
        listed = [fact(2)];
        return { results: [
          { reviewId: 1, outcome: "published", factId: 101 },
          { reviewId: 2, outcome: "refused", code: "CHANGED_SINCE_SELECTED", reason: "This fact changed since you selected it." },
        ] };
      },
    });
    render(<ReadyToPublish />);
    const facts = await screen.findAllByTestId("ready-fact");
    for (const f of facts) fireEvent.click(within(f).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("publish-selected"));
    expect((await screen.findByTestId("batch-summary")).textContent).toBe("1 published, 1 refused, 0 failed.");
    const post = calls.find((c) => c.method === "POST")!;
    expect((post.body as { facts: Array<{ reviewId: number; revision: string }> }).facts.map((f) => f.reviewId)).toEqual([1, 2]);
    await waitFor(() => expect(screen.getAllByTestId("ready-fact")).toHaveLength(1));
    const left = screen.getByTestId("ready-fact");
    expect(within(left).getByTestId("batch-outcome").textContent).toContain("changed since you selected it");
    expect((within(left).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  });
});
