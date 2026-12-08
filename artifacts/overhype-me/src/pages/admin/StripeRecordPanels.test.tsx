/**
 * @purpose The Billing page's Stripe record panels re-read each other (Issues #1275 and #1610): when a check run ends, the Missed Stripe events list and the Payment history re-read with no Refresh click, and a replay from the list re-reads the Payment history.
 * @subsystem payments
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { StripeRecordPanels } from "./StripeRecordPanels";
import type { CheckView } from "./StripeCheckPanel";

afterEach(() => vi.unstubAllGlobals());

const RUN = {
  jobId: 1, startedAt: "2026-12-05T00:15:00Z", finishedAt: "2026-12-05T00:16:00Z", actor: "admin", complete: true, incomplete: [],
  windowFrom: "2026-12-04T00:00:00Z", windowTo: "2026-12-05T00:00:00Z", examined: 14, findings: 0, newItems: 0, resolved: 0, open: 0,
  passedOverDeleted: 0, replayed: 1,
};
const view = (over: Partial<CheckView>): CheckView => ({ mode: "test", declared: true, lastRun: RUN, lastCompleteRunAt: RUN.finishedAt, running: null, overdue: false, items: [], repaired: [], ...over });
const BRAKE_ROW = {
  key: "stripe_check_removal_brake", value: "5", valueLabel: null, dataType: "integer", label: "Payment check: members one run may remove",
  description: "d", minValue: 0, maxValue: 1000, isPublic: false, updatedAt: null,
};
const EVENT = { id: "evt_1UejZRBoYd2wqzWnwrUPw27K", type: "invoice.paid", created: "2026-12-04T23:02:37.000Z" };

describe("StripeRecordPanels", () => {
  it("after a check run ends, the missed-events list shows what the run replayed, with no Refresh click (Issue #1610)", async () => {
    const checks = [
      view({ running: { jobId: 2, status: "processing", progress: { step: "repairing", examined: 14, startedAt: RUN.startedAt } } }),
      view({}),
    ];
    const lists = [{ status: "ok", unprocessed: 1, events: [EVENT], mode: "test" }, { status: "ok", unprocessed: 0, events: [], mode: "test" }];
    let checkCall = 0;
    let listCall = 0;
    let historyCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/admin/stripe/check") return { ok: true, status: 200, json: async () => checks[Math.min(checkCall++, checks.length - 1)] } as Response;
      if (url === "/api/admin/stripe/missed-events") return { ok: true, status: 200, json: async () => lists[Math.min(listCall++, lists.length - 1)] } as Response;
      if (url.startsWith("/api/admin/stripe/history")) { historyCalls++; return { ok: true, status: 200, json: async () => ({ entries: [], nextBefore: null }) } as Response; }
      if (url === "/api/admin/config") return { ok: true, status: 200, json: async () => [BRAKE_ROW] } as Response;
      throw new Error(`unexpected ${url}`);
    }));

    render(<StripeRecordPanels />);
    expect(await screen.findByText("invoice.paid")).toBeTruthy();
    expect(screen.getByText("— 1 unprocessed")).toBeTruthy();
    await screen.findByTestId("stripe-check-running");
    const historyBefore = historyCalls;

    await waitFor(() => expect(screen.queryByTestId("stripe-check-running")).toBeNull(), { timeout: 5_000 });
    await waitFor(() => expect(screen.getByText("— none")).toBeTruthy());
    expect(screen.queryByText("invoice.paid")).toBeNull();
    expect(listCall).toBe(2);
    await waitFor(() => expect(historyCalls).toBeGreaterThan(historyBefore));
  });
});
