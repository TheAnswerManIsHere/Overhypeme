/**
 * The admin Facts list (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, items
 * 18-19 and 3D): what a row says, the needs-attention filter, stepping through
 * the filtered set in the sheet, and a bulk run followed once it starts. The
 * sheet and the bulk bar have their own tests; here the sheet stands in to show
 * what the list hands it. Read in a browser until the test proof (Issue #1971).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/admin/factSheet/FactSheet", () => ({
  FACT_SHEET_TABS: ["overview", "reading", "gags", "history"].map((id) => ({ id })),
  FactSheet: ({ factId, tab, gag, onGag, onClose, step }: { factId: number; tab: string; gag: string | null; onGag: (g: string) => void; onClose: () => void; step?: { index: number; total: number; onStep: (d: 1 | -1, tab: string) => void } }) => (
    <div data-testid="sheet" data-fact={factId} data-tab={tab} data-gag={gag}>
      {step && <span data-testid="position">{`${step.index + 1} of ${step.total}`}</span>}
      <button onClick={() => step?.onStep(1, "history")}>next, from History</button>
      <button onClick={() => onGag("v3")}>the third video</button>
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

import AdminFacts from "./facts";

const row = (id: number, text: string, over: Record<string, unknown> = {}) => ({
  id, text, isActive: true, upvotes: 1, downvotes: 0, wilsonScore: 0.5, createdAt: "2026-10-01T12:00:00Z",
  heat: 0, heatReactions: 0, heatShares: 0, heatMakes: 0, attention: [], ...over,
});
const FACTS = [
  row(1, "{NAME} outran the sunrise.", { attention: ["example_stale"] }),
  row(2, "{NAME} taught gravity to fall.", { attention: ["example_stale", "taxonomy_missing"], hasUnpublishedChanges: true }),
  row(3, "{NAME} needs nothing."),
];
const BATCH = "00000000-0000-4000-8000-000000003300";

let started: Array<{ action: string; factIds: number[]; acceptedUsd: number }>;
let listed: URLSearchParams[];
beforeEach(() => {
  started = [];
  listed = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://x");
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const reason = url.searchParams.get("attention");
    const matching = FACTS.filter((f) => !reason || f.attention.includes(reason as never));
    if (url.pathname === "/api/admin/facts") {
      listed.push(url.searchParams);
      return answer({ facts: matching, total: matching.length, attentionCounts: { example_stale: 2, taxonomy_missing: 1 } });
    }
    if (url.pathname.endsWith("/facts/ids")) return answer({ ids: matching.map((f) => f.id), truncated: false });
    if (url.pathname.endsWith("/bulk/estimate")) return answer({ action: "redraw_examples", selected: 2, eligible: 2, skipped: [], paidCalls: 2, worstCaseUsd: 0.4 });
    if (url.pathname.endsWith(`/bulk/${BATCH}`)) {
      return answer({
        batchId: BATCH, action: "redraw_examples", startedAt: "2026-10-01T12:00:00Z",
        facts: { queued: 0, running: 0, done: 2, failed: 0, skipped: 0 }, items: [], pictures: { drawing: 0, done: 2, failed: 0 },
      });
    }
    if (url.pathname.endsWith("/facts/bulk")) {
      if (init?.method !== "POST") return answer({ runs: [] });
      started.push(JSON.parse(String(init.body)));
      return answer({ batchId: BATCH, queued: 2, alreadyQueued: [] }, 202);
    }
    return answer({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

describe("the Facts list", () => {
  it("opens on live facts, with search, a choice of which to show, and the Utilities tab", async () => {
    render(<AdminFacts />);
    await screen.findByTestId("fact-row-1");
    expect(listed[0]!.get("visibility")).toBe("active");
    const show = screen.getByRole("combobox", { name: "Show facts" }) as HTMLSelectElement;
    expect(show.value).toBe("active");
    expect([...show.options].map((o) => o.text)).toEqual(["Live", "Deactivated", "Both"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Search facts" }), { target: { value: "gravity" } });
    await waitFor(() => expect(listed.at(-1)!.get("search")).toBe("gravity"));
    fireEvent.click(screen.getByRole("button", { name: "Utilities" }));
    expect(screen.getByTestId("facts-utilities")).toBeTruthy();
  });

  it("a row says why it needs a look and that it has unpublished changes, and only then", async () => {
    render(<AdminFacts />);
    const second = within(await screen.findByTestId("fact-row-2"));
    expect(second.getByTestId("fact-row-2-reason-example_stale").textContent).toBe("Example stale");
    expect(second.getByTestId("fact-row-2-reason-taxonomy_missing").textContent).toBe("Taxonomy missing");
    expect(second.getByTestId("fact-row-2-unpublished").textContent).toBe("Unpublished changes");
    expect(screen.getByTestId("fact-row-3").textContent).not.toMatch(/stale|missing|Unpublished/);
  });

  it("a needs-attention count filters the list, and the sheet steps through that set, keeping its tab", async () => {
    render(<AdminFacts />);
    await screen.findByTestId("fact-row-3");
    expect(screen.getByTestId("attention-count-example_stale").textContent).toContain("2");
    fireEvent.click(screen.getByTestId("attention-count-example_stale"));
    await waitFor(() => expect(screen.getByTestId("facts-total").textContent).toBe("2"));
    expect(screen.queryByTestId("fact-row-3")).toBeNull();
    fireEvent.click(await screen.findByTestId("fact-row-1"));
    expect((await screen.findByTestId("position")).textContent).toBe("1 of 2");
    fireEvent.click(screen.getByText("next, from History"));
    expect(screen.getByTestId("sheet").dataset).toMatchObject({ fact: "2", tab: "history" });
    expect(screen.getByTestId("position").textContent).toBe("2 of 2");
  });

  it("the address names the fact, its tab and its gag, opens them again, and closing clears it", async () => {
    window.history.replaceState(null, "", "/admin/facts?focus=2&tab=gags&gag=p7");
    render(<AdminFacts />);
    expect((await screen.findByTestId("sheet")).dataset).toMatchObject({ fact: "2", tab: "gags", gag: "p7" });
    fireEvent.click(screen.getByText("the third video"));
    await waitFor(() => expect(window.location.search).toBe("?focus=2&tab=gags&gag=v3"));
    fireEvent.click(screen.getByText("close"));
    await waitFor(() => expect(screen.queryByTestId("sheet")).toBeNull());
    expect(window.location.search).toBe("");
  });

  it("selecting the page and starting a bulk run sends those facts at the cost shown, then follows the run", async () => {
    render(<AdminFacts />);
    await screen.findByTestId("fact-row-1");
    fireEvent.click(screen.getByTestId("select-page"));
    expect(screen.getByTestId("bulk-selected").textContent).toBe("3 facts selected");
    fireEvent.click(screen.getByTestId("bulk-action-redraw_examples"));
    expect((await screen.findByTestId("bulk-cost")).textContent).toContain("at most $0.40");
    fireEvent.click(screen.getByTestId("bulk-start"));
    expect(await screen.findByTestId("bulk-run-redraw_examples")).toBeTruthy();
    expect(started).toEqual([{ action: "redraw_examples", factIds: [1, 2, 3], acceptedUsd: 0.4 }]);
  });
});
