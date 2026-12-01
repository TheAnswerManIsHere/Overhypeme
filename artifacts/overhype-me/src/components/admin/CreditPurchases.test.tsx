/**
 * @purpose The Refunds page's credit purchases (launch Phase 7, increment 5; Q7: 1): each purchase shows the credits it granted, how many are unspent and the suggested refund, with a link to the payment in Stripe's matching mode; a search narrows by member.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { CreditPurchases, type CreditPurchaseRow } from "./CreditPurchases";

const row: CreditPurchaseRow = {
  id: 1, createdAt: "2026-11-30T12:00:00.000Z", kind: "membership", userId: "u1", userEmail: "pat@example.com", userDisplayName: "Pat",
  stripePaymentIntentId: "pi_123", stripeInvoiceId: "in_123", amountCents: 3499, currency: "usd", livemode: false,
  creditsGranted: 400, creditsUnspent: 300, refundedCents: 0, disputedCents: 0, disputeOpen: false, suggestedRefundCents: 2624,
};

afterEach(() => { vi.unstubAllGlobals(); });

describe("CreditPurchases", () => {
  it("shows granted, unspent and the suggested refund, linked to the payment in test mode", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ rows: [row], total: 1 }) }) as Response));
    render(<CreditPurchases />);
    const table = await screen.findByTestId("credit-purchases-table");
    const cells = within(table).getAllByRole("cell").map((c) => c.textContent);
    expect(cells).toEqual(expect.arrayContaining(["Pat" + "pat@example.com", "Membership(test)", "$34.99", "400", "300", "$26.24"]));
    expect(within(table).getByRole("link", { name: /Payment/ }).getAttribute("href")).toBe("https://dashboard.stripe.com/test/payments/pi_123");
  });

  it("searches by member", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ rows: [], total: 0 }) }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    render(<CreditPurchases />);
    fireEvent.change(screen.getByLabelText("Search credit purchases"), { target: { value: "pat" } });
    fireEvent.click(screen.getByRole("button", { name: /Search/ }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String((c as unknown[])[0]).includes("search=pat"))).toBe(true));
    expect(await screen.findByText("No credit purchases match that search.")).toBeTruthy();
  });
});
