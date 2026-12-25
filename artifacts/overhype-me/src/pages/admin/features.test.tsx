/**
 * The Features screen shows the grid the server holds in code, tier by tier,
 * and offers nothing to switch (launch Phase 13, increment 6; the refusal of a
 * write is the server's, routes.adminConfig.levers.test.ts). Read in a browser
 * until the test proof (Issue #1971).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminFeatures from "./features";

const KEY = "overhype_private_visibility";
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
    features: [{ key: KEY, displayName: "Private Meme Visibility", description: null }],
    tiers: ["admin", "legendary", "registered", "unregistered"],
    permissions: ["unregistered", "registered", "legendary", "admin"].map((tier) => ({ tier, featureKey: KEY, enabled: tier === "legendary" || tier === "admin" })),
  }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows each tier's column in order, ticks what it includes, and has no control", async () => {
  render(<AdminFeatures />);
  const grid = within(await screen.findByRole("table"));
  expect(grid.getAllByRole("columnheader").map((h) => h.firstElementChild?.firstElementChild?.textContent ?? h.textContent)).toEqual(["Feature", "Unregistered", "Registered", "Legendary", "Admin"]);
  expect(grid.getAllByRole("cell").slice(1).map((c) => [c.querySelector("[title]")!.getAttribute("title"), c.querySelector("svg")!.getAttribute("aria-label")])).toEqual([
    ["Private Meme Visibility: not included for Unregistered", "Not included"],
    ["Private Meme Visibility: not included for Registered", "Not included"],
    ["Private Meme Visibility: included for Legendary", "Included"],
    ["Private Meme Visibility: included for Admin", "Included"],
  ]);
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(screen.queryAllByRole("checkbox")).toEqual([]);
});
