/**
 * Issue #1807, PR #287 step T35: a partial refund shows in Refunds & Disputes
 * with its own "Partial refund" label, never as a full "Refund". The server half
 * — that a partial refund is listed as `partial_refund` and keeps the member's
 * access — is `api-server/src/__tests__/issue1807.paymentPaths.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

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
