/**
 * @purpose The pricing page's membership credits note (launch Phase 7, increment 5; plan §5, Q8: 1; Codex, PR #1432 round 3): "Credits are not refunded if you delete your account." is in both the desktop and the phone layouts when a plan carries credits, with no credit pack on sale, and absent when no plan carries credits.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, user: null, isLoading: false }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import Pricing from "./Pricing";

const plan = (metadata: Record<string, string>) => [{
  id: "prod_legendary", name: "Legendary", description: null, metadata: { overhype_membership: "true", ...metadata },
  prices: [
    { id: "price_m", unit_amount: 499, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
    { id: "price_y", unit_amount: 3499, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
  ],
}];

function serve(plans: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: plans, plans }) }) as Response));
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("Pricing — the membership credits note", () => {
  it("is in both the desktop and the phone layouts when a plan carries credits and no pack is on sale", async () => {
    serve(plan({ overhype_credits_monthly: "40", overhype_credits_annual: "400" }));
    render(<Pricing />);
    await waitFor(() => expect(screen.getAllByTestId("membership-credits-note")).toHaveLength(2));
    const notes = screen.getAllByTestId("membership-credits-note");
    expect(notes.map((n) => n.textContent)).toEqual(Array(2).fill("Credits are not refunded if you delete your account."));
    expect(notes.some((n) => n.closest(".md\\:hidden")), "one sits in the phone layout").toBe(true);
    expect(notes.some((n) => n.closest(".hidden.md\\:grid")), "one sits in the desktop layout").toBe(true);
  });

  it("is absent when no plan carries credits", async () => {
    serve(plan({}));
    render(<Pricing />);
    await waitFor(() => expect(screen.getAllByText(/Monthly/).length).toBeGreaterThan(0));
    expect(screen.queryAllByTestId("membership-credits-note")).toHaveLength(0);
  });
});
