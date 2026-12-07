/**
 * The queue's batch views (launch Phase 13, increment 2):
 *  - "Approve selected" sends each render with the pick shown, and reports
 *    each result and one aggregate line — including items the batch removed
 *    from the list, whether approved or refused (PR #1545 round 1);
 *  - "Publish selected" sends each fact with the revision shown; a refused
 *    fact keeps its reason, and stays selected while it is still listed;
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
        // Both leave the list: one approved, one refused because its gag changed.
        listed = [];
        return { results: [
          { attemptId: 10, ordinal: 1, outcome: "approved" },
          { attemptId: 11, ordinal: 1, outcome: "refused", code: "CONTENT_CHANGED", reason: "This render was made from different content than the gag holds now." },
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
    await waitFor(() => expect(screen.queryAllByTestId("render-to-review")).toHaveLength(0));
    const shown = screen.getAllByTestId("batch-result");
    expect(shown).toHaveLength(2);
    expect(within(shown[0]!).getByTestId("batch-outcome").getAttribute("data-outcome")).toBe("approved");
    expect(within(shown[1]!).getByTestId("batch-outcome").textContent).toContain("different content");
    expect(shown[1]!.textContent).toContain("Gag 1");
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
    expect((within(left).getByRole("checkbox") as HTMLInputElement).checked, "still listed, still selected").toBe(true);
    const shown = screen.getAllByTestId("batch-result");
    expect(shown.map((r) => within(r).getByTestId("batch-outcome").getAttribute("data-outcome"))).toEqual(["published", "refused"]);
    expect(shown[1]!.textContent).toContain("changed since you selected it");
    expect(shown[0]!.textContent).toContain("fact 1");
  });
});
