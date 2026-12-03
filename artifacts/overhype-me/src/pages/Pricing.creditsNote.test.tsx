/**
 * @purpose The pricing page's credits note (launch Phase 7, increment 5; plan §5, Q8: 1; one layout since #1447): "Credits are not refunded if you delete your account." sits beneath the purchase controls whenever anything is on sale, and is absent when nothing can be bought.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, user: null, isLoading: false, role: "anonymous" }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("wouter", async (orig) => ({ ...(await orig<typeof import("wouter")>()), useSearch: () => "" }));

import Pricing from "./Pricing";

// The pack confirmation refreshes the shared credits read (#1502), so the page needs a query client.
function render(ui: ReactElement) {
  return rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
}

const plan = (metadata: Record<string, string>) => [{
  id: "prod_legendary", name: "Legendary", description: null, metadata: { overhype_membership: "true", ...metadata },
  prices: [
    { id: "price_m", unit_amount: 499, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
    { id: "price_y", unit_amount: 3499, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
  ],
}];

function serve(plans: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ plans }) }) as Response));
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Pricing — the credits note", () => {
  it("is shown once, beneath the purchase controls, when a membership is on sale and no pack is", async () => {
    serve(plan({ overhype_credits_monthly: "40", overhype_credits_annual: "400" }));
    render(<Pricing />);
    await waitFor(() => expect(screen.getAllByTestId("membership-credits-note")).toHaveLength(1));
    expect(screen.getByTestId("membership-credits-note").textContent).toBe("Credits are not refunded if you delete your account.");
  });

  it("is absent when the catalogue offers nothing to buy", async () => {
    serve([]);
    render(<Pricing />);
    await waitFor(() => expect(screen.getAllByTestId("pricing-retry").length).toBeGreaterThan(0));
    expect(screen.queryAllByTestId("membership-credits-note")).toHaveLength(0);
  });
});
