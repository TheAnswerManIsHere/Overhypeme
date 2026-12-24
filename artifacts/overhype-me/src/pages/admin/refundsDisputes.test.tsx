/**
 * Issue #1807, PR #287 step T35: a partial refund shows in Refunds & Disputes
 * with its own "Partial refund" label, never as a full "Refund". The server half
 * — that a partial refund is listed as `partial_refund` and keeps the member's
 * access — is `api-server/src/__tests__/issue1807.paymentPaths.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/admin/CreditPurchases", () => ({ CreditPurchases: () => null }));

import AdminRefundsDisputes from "./refundsDisputes";

const ROW = {
  createdAt: "2026-12-10T12:00:00.000Z",
  plan: "lifetime",
  currency: "usd",
  stripePaymentIntentId: "pi_test",
  stripeSubscriptionId: null,
  stripeInvoiceId: null,
  stripeDisputeId: null,
  userId: "user_1",
  userEmail: "member@example.com",
  userDisplayName: "A Member",
};

function stubApi(rows: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/admin/refunds-disputes")
      ? { rows, total: rows.length, page: 1, limit: 25, liveMode: false, eventTypes: [] }
      : {};
    return new Response(JSON.stringify(body), { status: 200 });
  }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Refunds & Disputes labels a partial refund as its own kind (PR #287 T35)", () => {
  it("shows a partial refund as \"Partial refund\" with its amount, and a full refund as \"Refund\"", async () => {
    stubApi([
      { ...ROW, id: 1, event: "partial_refund", amount: 100 },
      { ...ROW, id: 2, event: "refund", amount: 9800, userEmail: "other@example.com" },
    ]);
    render(<AdminRefundsDisputes />);

    // The badge, in each layout the table renders, sits in the row of the
    // member it belongs to with the partial amount — not the full refund's row.
    await screen.findAllByText("Partial refund");
    const badges = (text: string) => screen.getAllByText(text).filter((el) => el.closest("tr"));
    const [partialBadge] = badges("Partial refund");
    const partialRow = partialBadge!.closest("tr")!;
    expect(within(partialRow).getByText("member@example.com")).toBeTruthy();
    expect(within(partialRow).getByText("1.00 USD")).toBeTruthy();
    expect(within(partialRow).queryByText("Refund")).toBeNull();
    const [fullBadge] = badges("Refund");
    const fullRow = fullBadge!.closest("tr")!;
    expect(within(fullRow).getByText("other@example.com")).toBeTruthy();
    expect(within(fullRow).queryByText("Partial refund")).toBeNull();
  });

  it("offers a Partial refunds filter that asks the server for partial refunds only", async () => {
    stubApi([{ ...ROW, id: 1, event: "partial_refund", amount: 100 }]);
    render(<AdminRefundsDisputes />);
    await screen.findAllByText("Partial refund");
    fireEvent.click(screen.getByRole("button", { name: "Partial refunds" }));
    await vi.waitFor(() => {
      const urls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.includes("/api/admin/refunds-disputes") && u.includes("event=partial_refund"))).toBe(true);
    });
  });
});

/**
 * The grace-sweep strip (PR #287, steps 30 to 34), which must never say a
 * convergence happened that did not, and refreshes itself. It was a browser
 * test on a fake clock until 2026-12-24 (docs/tests/BROWSER_TEST_PROOF.md).
 */
describe("the membership grace sweep strip", () => {
  const HEALTH = {
    intervalSeconds: 3600, alertAfterSeconds: 21600, lastRunAt: null, lastSuccessAt: null, lastConvergedCount: null,
    lastError: null, consecutiveFailures: 0, staleSeconds: 300, alerting: false, neverRun: true, neverSucceeded: true,
  };
  const NOT_YET = { health: HEALTH, drifted: [], driftedCount: 0, driftedTruncated: false };
  const HEALTHY = { ...NOT_YET, health: { ...HEALTH, staleSeconds: 120, neverRun: false, neverSucceeded: false } };
  const NEVER_WORKED = { ...NOT_YET, health: { ...HEALTH, neverRun: false } };
  const FAILING = {
    health: { ...HEALTH, staleSeconds: 7 * 3600, alerting: true, neverRun: false, neverSucceeded: false, consecutiveFailures: 7 },
    drifted: [{ id: "u1", email: "drifted@example.test", storedTier: "legendary", effectiveTier: "registered" }], driftedCount: 1, driftedTruncated: false,
  };

  it("reads each state honestly, and re-reads itself every 30 seconds", async () => {
    vi.useFakeTimers();
    try {
      const answers = [NOT_YET, HEALTHY, NEVER_WORKED, FAILING];
      let reads = 0;
      vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
        String(input).includes("/membership/grace-sweep") ? answers[Math.min(reads++, answers.length - 1)] : { rows: [], total: 0, page: 1, limit: 25, liveMode: false, eventTypes: [] },
      ), { status: 200 })));
      render(<AdminRefundsDisputes />);
      const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const amber = (words: string) => screen.getByText(words).className.includes("amber");

      await tick(0);
      expect(amber("Not yet run · waiting 5m since start")).toBe(false);
      expect(screen.getByText("No users pending convergence")).toBeTruthy();

      await tick(29_999);
      expect(reads).toBe(1);
      await tick(1);
      expect(amber("Healthy · last converged 2m ago")).toBe(false);

      await tick(30_000);
      expect(screen.getByText("Ran but never converged · 5m since start")).toBeTruthy();

      await tick(30_000);
      expect(amber("Failing for 7h — stored tiers are drifting")).toBe(true);
      expect(screen.getByText("1 user pending convergence")).toBeTruthy();
      expect(screen.getByText("Their stored tier is stale; access is already enforced correctly on every request.")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
