/**
 * @purpose Issue #1189: the Subscription panel's "Manage billing & receipts" opens the Stripe billing portal by taking this tab there once the portal address arrives, never by opening a new tab after the network request (a strict browser blocks a tab opened outside the tap); a refused portal shows its error and leaves the page where it is.
 * @subsystem membership
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { SubscriptionPanel } from "./SubscriptionPanel";

type Reply = { status?: number; body: unknown };
let routes: Record<string, Reply>;
let assigned: string[];
let opened: unknown[][];

/** A lifetime member: no subscription, so the portal button is the panel's billing action. */
const LIFETIME = { subscription: null, appSubscription: null, membershipTier: "legendary", isLifetime: true };

beforeEach(() => {
  assigned = [];
  opened = [];
  routes = {
    "/api/stripe/subscription": { body: LIFETIME },
    "/api/stripe/payment-history": { body: { history: [] } },
    "/api/stripe/plans": { body: { plans: [] } },
    "/api/stripe/portal": { body: { url: "https://billing.stripe.test/p/session_1" } },
  };
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const r = routes[url] ?? { status: 404, body: {} };
    const status = r.status ?? 200;
    return Promise.resolve({ ok: status < 400, status, json: async () => r.body } as Response);
  }));
  vi.spyOn(window, "open").mockImplementation((...args: unknown[]) => { opened.push(args); return null; });
  vi.stubGlobal("location", { ...window.location, search: "", pathname: "/profile", set href(v: string) { assigned.push(v); } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Subscription panel — Manage billing (Issue #1189)", () => {
  it("takes this tab to the portal once its address arrives, and opens no new tab after the request", async () => {
    render(<SubscriptionPanel hasBillingAccount />);
    fireEvent.click(await screen.findByRole("button", { name: /Manage billing & receipts/ }));
    await waitFor(() => expect(assigned).toEqual(["https://billing.stripe.test/p/session_1"]));
    expect(opened).toEqual([]);
  });

  it("a refused portal says so in our words, never the server's, and goes nowhere (Phase 17, increment 1)", async () => {
    routes["/api/stripe/portal"] = { status: 400, body: { error: "No billing account found" } };
    render(<SubscriptionPanel hasBillingAccount />);
    fireEvent.click(await screen.findByRole("button", { name: /Manage billing & receipts/ }));
    expect(await screen.findByText("The billing page didn't open. Try again in a moment.")).toBeTruthy();
    expect(screen.queryByText("No billing account found")).toBeNull();
    expect(assigned).toEqual([]);
    expect(opened).toEqual([]);
  });
});
