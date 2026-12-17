/**
 * @purpose Issue #1275: the Payment history on admin Billing shows each check, replay and repair from Stripe in words — when, who, the mode and what came of it — keeps an earlier run's repairs after a newer run, says an unfinished attempt is unfinished, pages to older records, and re-reads when told to; who acted is the record's `by`, so a deleted admin never reads as the automatic check, and a refresh during Show older never splices two snapshots (PR #1606 round 1).
 * @subsystem payments
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaymentHistoryPanel, paymentHistoryLine, who, type PaymentHistoryEntry } from "./PaymentHistoryPanel";
import { DELIVERY_CHECK_LABEL } from "@/components/admin/factSheet/historyWords";

afterEach(() => vi.unstubAllGlobals());

const at = "2026-12-04T10:00:00Z";
const RUN_NEW: PaymentHistoryEntry = { id: 9, action: "stripe_check_run", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { mode: "test", actor: "admin", complete: true, examined: 4, open: 0 } };
const REPAIR_OLD: PaymentHistoryEntry = { id: 5, action: "stripe_check_repair", by: "automatic", actorId: null, actorName: null, createdAt: at, detail: { phase: "outcome", objectId: "sub_123", kind: "access_kept", mode: "test", outcome: "repaired" } };
const REPLAY: PaymentHistoryEntry = { id: 4, action: "stripe_event_replayed", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { phase: "outcome", eventId: "evt_1", eventType: "invoice.paid", liveMode: true, outcome: "refused", reason: "wrong_mode" } };
const STALLED: PaymentHistoryEntry = { id: 3, action: "stripe_check_repair", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { phase: "attempt", objectId: "in_9", kind: "payment_unrecorded", mode: "live" } };
const RUN_OLD: PaymentHistoryEntry = { id: 2, action: "stripe_check_run", by: "automatic", actorId: null, actorName: null, createdAt: at, detail: { mode: "test", actor: "schedule", complete: true, examined: 4, repaired: 1, open: 0 } };

function stub(pages: Record<string, { entries: PaymentHistoryEntry[]; nextBefore: number | null }>) {
  const fn = vi.fn(async (url: string) => {
    const page = pages[url];
    if (!page) throw new Error(`unexpected ${url}`);
    return { ok: true, status: 200, json: async () => page } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("PaymentHistoryPanel", () => {
  it("lists each record in words, keeps an earlier run's repair after a newer run, and pages to older ones", async () => {
    stub({
      "/api/admin/stripe/history": { entries: [RUN_NEW, REPAIR_OLD, REPLAY], nextBefore: 4 },
      "/api/admin/stripe/history?before=4": { entries: [STALLED, RUN_OLD], nextBefore: null },
    });
    render(<PaymentHistoryPanel />);
    const first = await screen.findAllByTestId("payment-history-entry");
    expect(first).toHaveLength(3);
    expect(first[0]!.textContent).toMatch(/Check against Stripe.*Pat Admin · test mode/);
    expect(first[0]!.textContent).toMatch(/started by an admin: 4 checked; nothing wrong/);
    expect(first[1]!.textContent).toMatch(/Repair from Stripe.*the automatic check · test mode/);
    expect(first[1]!.textContent).toMatch(/sub_123: repaired from Stripe/);
    expect(first[2]!.textContent).toMatch(/Missed Stripe event replayed.*live mode/);
    expect(first[2]!.textContent).toMatch(/invoice\.paid evt_1: refused: the event is in the other Stripe mode/);

    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    const all = screen.getAllByTestId("payment-history-entry");
    expect(all[3]!.textContent).toMatch(/Started for in_9; no outcome was recorded/);
    expect(all[4]!.textContent).toMatch(/automatic: 4 checked; 1 repaired/);
    expect(screen.queryByTestId("payment-history-more")).toBeNull();
  });

  it("says so when nothing is recorded, and re-reads when its key changes", async () => {
    const fn = stub({ "/api/admin/stripe/history": { entries: [], nextBefore: null } });
    const { rerender } = render(<PaymentHistoryPanel reloadKey={0} />);
    expect(await screen.findByTestId("payment-history-empty")).toBeTruthy();
    rerender(<PaymentHistoryPanel reloadKey={1} />);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
  });

  it("reports a failed read instead of an empty history", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response));
    render(<PaymentHistoryPanel />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded \(HTTP 500\)/);
    expect(screen.queryByTestId("payment-history-empty")).toBeNull();
  });

  it("says who acted from the record's `by`: a deleted admin is an admin, and an older replay with no actor is not recorded", () => {
    expect(who({ ...REPAIR_OLD, by: "admin", actorId: null, actorName: null })).toBe("an admin whose account has since been deleted");
    expect(who({ ...REPLAY, by: "unknown", actorId: null, actorName: null })).toMatch(/^not recorded: the automatic check, or an admin/);
    expect(who({ ...REPAIR_OLD, by: "automatic" })).toBe("the automatic check");
  });

  it("a refresh while Show older is loading wins: the older page is dropped and paging still reaches every record", async () => {
    let releaseOlder: () => void = () => {};
    const olderGate = new Promise<void>((r) => { releaseOlder = r; });
    let firstCalls = 0;
    const NEW: PaymentHistoryEntry = { ...RUN_NEW, id: 10 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
      if (url === "/api/admin/stripe/history") {
        firstCalls++;
        // Before the refresh: 9, 5, 4. After it, a newer record 10 has arrived: 10, 9, 5.
        return json(firstCalls === 1 ? { entries: [RUN_NEW, REPAIR_OLD, REPLAY], nextBefore: 4 } : { entries: [NEW, RUN_NEW, REPAIR_OLD], nextBefore: 5 });
      }
      if (url === "/api/admin/stripe/history?before=4") { await olderGate; return json({ entries: [STALLED, RUN_OLD], nextBefore: null }); }
      if (url === "/api/admin/stripe/history?before=5") return json({ entries: [REPLAY, STALLED, RUN_OLD], nextBefore: null });
      throw new Error(`unexpected ${url}`);
    }));
    const { rerender } = render(<PaymentHistoryPanel reloadKey={0} />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3));
    fireEvent.click(screen.getByTestId("payment-history-more"));
    rerender(<PaymentHistoryPanel reloadKey={1} />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")[0]!.textContent).toMatch(/Check against Stripe/));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3));
    releaseOlder();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3);
    expect(screen.getByTestId("payment-history-more")).toBeTruthy();
    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(6));
  });

  it("labels a replay of the hourly delivery check's test event as that, and leaves a member's replay unlabelled (Operations watch, Phase 1)", () => {
    const canary: PaymentHistoryEntry = { ...REPLAY, detail: { ...REPLAY.detail, eventType: "customer.updated", outcome: "ignored_unhandled", reason: undefined, deliveryCheck: true } };
    expect(paymentHistoryLine(canary).line).toContain(DELIVERY_CHECK_LABEL);
    expect(paymentHistoryLine(REPLAY).line ?? "").not.toContain(DELIVERY_CHECK_LABEL);
  });
});
