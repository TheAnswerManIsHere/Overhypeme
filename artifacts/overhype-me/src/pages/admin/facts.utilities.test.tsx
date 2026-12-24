/**
 * @purpose The admin Facts page's Utilities tab holds the gag fold (plan PLAN_FACT_LIFECYCLE_REBUILD.md, 2A), whose run on the live database is still owed and which has no other way in.
 * @subsystem moderation
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/admin/GagFoldPanel", () => ({ GagFoldPanel: () => <div data-testid="gag-fold-panel" /> }));

import AdminFacts from "./facts";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("Utilities opens the gag fold", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ facts: [], total: 0, attentionCounts: {}, runs: [] }), { status: 200 })));
  render(<AdminFacts />);
  expect(screen.queryByTestId("gag-fold-panel")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Utilities" }));
  expect(within(screen.getByTestId("facts-utilities")).getByTestId("gag-fold-panel")).toBeTruthy();
});
