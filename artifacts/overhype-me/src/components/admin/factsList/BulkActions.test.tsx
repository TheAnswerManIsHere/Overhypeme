/**
 * The Facts list's bulk bar and runs (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md,
 * 3D; Issue #1018, increment 3.3): the cost is stated before a start, the start
 * carries the cost that was shown, a risen cost is shown again rather than
 * started, nothing to do starts nothing, and a run's counts and failures show.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { FactBulkEstimate, FactBulkRunStatus } from "@workspace/api-zod";
import { BulkBar, BulkRuns } from "./BulkActions";

const EST: FactBulkEstimate = { action: "rerun_taxonomy", selected: 3, eligible: 2, skipped: [{ factId: 3, reason: "deactivated" }], paidCalls: 2, worstCaseUsd: 0.2 };

function stubFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const { status = 200, body } = handler(String(url), init);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("BulkBar", () => {
  it("states the cost and who is left out, and the start carries that cost", async () => {
    const calls = stubFetch((url) => url.endsWith("/estimate") ? { body: EST } : { status: 202, body: { batchId: "b1", queued: 2, alreadyQueued: [] } });
    const onStarted = vi.fn();
    render(<BulkBar selected={[1, 2, 3]} onClear={vi.fn()} onStarted={onStarted} />);
    fireEvent.click(screen.getByTestId("bulk-action-rerun_taxonomy"));
    expect((await screen.findByTestId("bulk-cost")).textContent).toBe("2 facts: up to 2 paid AI calls, at most $0.20.");
    expect(screen.getByTestId("bulk-skipped").textContent).toBe("Left out: 1 deactivated.");
    fireEvent.click(screen.getByTestId("bulk-start"));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("b1", []));
    expect(calls.find((c) => c.url === "/api/admin/facts/bulk")!.body).toEqual({ action: "rerun_taxonomy", factIds: [1, 2, 3], acceptedUsd: 0.2 });
  });

  it("a risen cost is shown again, not started", async () => {
    const risen = { ...EST, paidCalls: 3, worstCaseUsd: 0.3 };
    stubFetch((url) => url.endsWith("/estimate") ? { body: EST } : { status: 409, body: { code: "COST_CHANGED", estimate: risen, error: "The cost went up since it was shown." } });
    const onStarted = vi.fn();
    render(<BulkBar selected={[1, 2, 3]} onClear={vi.fn()} onStarted={onStarted} />);
    fireEvent.click(screen.getByTestId("bulk-action-rerun_taxonomy"));
    await screen.findByTestId("bulk-cost");
    fireEvent.click(screen.getByTestId("bulk-start"));
    await waitFor(() => expect(screen.getByTestId("bulk-cost").textContent).toContain("at most $0.30"));
    expect(screen.getByRole("status").textContent).toContain("The cost went up");
    expect(onStarted).not.toHaveBeenCalled();
  });

  it("a start every fact of which is still in an earlier run names no run", async () => {
    stubFetch((url) => url.endsWith("/estimate") ? { body: EST } : { status: 200, body: { batchId: null, queued: 0, alreadyQueued: [1, 2, 3] } });
    const onStarted = vi.fn();
    render(<BulkBar selected={[1, 2, 3]} onClear={vi.fn()} onStarted={onStarted} />);
    fireEvent.click(screen.getByTestId("bulk-action-rerun_taxonomy"));
    await screen.findByTestId("bulk-cost");
    fireEvent.click(screen.getByTestId("bulk-start"));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(null, [1, 2, 3]));
  });

  it("with nothing to do, Start is held", async () => {
    stubFetch(() => ({ body: { ...EST, action: "redraw_examples", eligible: 0, paidCalls: 0, worstCaseUsd: 0, skipped: [{ factId: 1, reason: "nothing_to_redraw" }] } }));
    render(<BulkBar selected={[1]} onClear={vi.fn()} onStarted={vi.fn()} />);
    fireEvent.click(screen.getByTestId("bulk-action-redraw_examples"));
    expect((await screen.findByTestId("bulk-cost")).textContent).toContain("Nothing to do");
    expect((screen.getByTestId("bulk-start") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("BulkRuns", () => {
  it("shows a run's counts, its pictures and its failed facts, each opening the fact", async () => {
    const run: FactBulkRunStatus = {
      batchId: "b1", action: "redraw_examples", startedAt: "2026-11-28T10:00:00Z",
      facts: { queued: 0, running: 0, done: 1, failed: 1, skipped: 1 },
      items: [
        { factId: 7, state: "done", reason: null, error: null },
        { factId: 8, state: "failed", reason: null, error: "No picture could be started." },
        { factId: 9, state: "skipped", reason: "deactivated", error: null },
      ],
      pictures: { drawing: 0, done: 2, failed: 0 },
    };
    stubFetch(() => ({ body: { runs: [run] } }));
    const onOpenFact = vi.fn();
    render(<BulkRuns started={null} onOpenFact={onOpenFact} onRunFinished={vi.fn()} />);
    const card = await screen.findByTestId("bulk-run-redraw_examples");
    expect(screen.getByTestId("bulk-run-failed").textContent).toBe("1");
    expect(screen.getByTestId("bulk-run-pictures").textContent).toContain("approve its new pictures");
    expect(card.textContent).toContain("Skipped: 1 deactivated.");
    fireEvent.click(screen.getByText("#8"));
    expect(onOpenFact).toHaveBeenCalledWith(8);
  });

  it("an earlier run the server stops listing stays on the panel until it is shown finished, and its finish is reported", async () => {
    const base = { action: "rerun_taxonomy" as const, items: [], pictures: null };
    const earlierBusy = { ...base, batchId: "a", startedAt: "2026-11-28T10:00:00Z", facts: { queued: 0, running: 1, done: 0, failed: 0, skipped: 0 } };
    const earlierDone = { ...earlierBusy, facts: { queued: 0, running: 0, done: 1, failed: 0, skipped: 0 } };
    const later = { ...base, batchId: "b", startedAt: "2026-11-28T10:05:00Z", facts: { queued: 1, running: 0, done: 0, failed: 0, skipped: 0 } };
    let polls = 0;
    stubFetch((url) => {
      if (url === "/api/admin/facts/bulk") { polls++; return { body: { runs: polls === 1 ? [later, earlierBusy] : [later] } }; }
      if (url === "/api/admin/facts/bulk/a") return { body: earlierDone };
      return { status: 404, body: { error: "No such run" } };
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onRunFinished = vi.fn();
    render(<BulkRuns started={null} onOpenFact={vi.fn()} onRunFinished={onRunFinished} />);
    await waitFor(() => expect(screen.getAllByTestId("bulk-run-rerun_taxonomy")).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(() => expect(onRunFinished).toHaveBeenCalled());
    const cards = screen.getAllByTestId("bulk-run-rerun_taxonomy");
    expect(cards).toHaveLength(2);
    expect(cards[1]!.textContent).toContain("Finished");
    vi.useRealTimers();
  });
});
