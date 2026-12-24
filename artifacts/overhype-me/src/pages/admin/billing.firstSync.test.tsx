/**
 * Admin Billing opened while the server's first Stripe sync is still running
 * (Issue #2194): the products show once the sync has them, without a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

// Panels with their own tests and their own requests.
vi.mock("./StripeRecordPanels", () => ({ StripeRecordPanels: () => null }));
vi.mock("./StripeOffersPanel", () => ({ StripeOffersPanel: () => null }));

import AdminBilling from "./billing";

type Row = { status: "idle" | "running" | "complete" | "error"; synced: boolean };
const NEVER: Row = { status: "idle", synced: false };
const RUNNING: Row = { status: "running", synced: false };
const DONE: Row = { status: "complete", synced: true };

function status(products: Row, prices: Row, customers?: Row) {
  const row = (resource: string, r: Row) => ({ resource, status: r.status, lastSyncedAt: r.synced ? new Date().toISOString() : null, errorMessage: null, syncedCount: r.synced ? 1 : null });
  return { inProgress: [products, prices, customers].some((r) => r?.status === "running"), resources: [row("products", products), row("prices", prices), ...(customers ? [row("customers", customers)] : [])], startedAt: null, finishedAt: null, durationMs: null };
}

const PLAN = { id: "prod_1", name: "Legendary for Life", description: null, metadata: {}, prices: [] };
const realFetch = globalThis.fetch;

/** The server: each status read moves the sync one step on, and the products are there from the step that finished them. */
function serve(steps: ReturnType<typeof status>[], productsFromStep: number) {
  let step = -1;
  let planReads = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/api/admin/stripe/sync/status")) {
      step = Math.min(step + 1, steps.length - 1);
      return Response.json(steps[step]);
    }
    if (url.endsWith("/api/stripe/plans")) {
      planReads++;
      return planReads > 1 && step >= productsFromStep ? Response.json({ plans: [PLAN] }) : Response.json({ plans: [] });
    }
    if (url.endsWith("/api/admin/config")) return Response.json([]);
    if (url.endsWith("/missed-events")) return Response.json({ status: "ok", mode: "test", unprocessed: 0, events: [] });
    return Response.json({});
  }) as typeof fetch;
}

const statusReads = () => vi.mocked(globalThis.fetch).mock.calls.filter(([u]) => String(u).endsWith("/sync/status")).length;

describe("Admin Billing during the first Stripe sync (#2194)", () => {
  beforeEach(() => localStorage.setItem("admin_section_billing_plans", "1"));
  afterEach(() => { localStorage.clear(); globalThis.fetch = realFetch; });

  it("shows the products once a sync that was running at load finishes, through the pause between products and prices", async () => {
    serve([status(RUNNING, NEVER), status(DONE, NEVER), status(DONE, RUNNING), status(DONE, DONE)], 3);
    render(<AdminBilling />);
    await waitFor(() => expect(screen.getAllByText(/Legendary for Life/).length).toBeGreaterThan(0), { timeout: 4_500 });
  });

  it("shows the products when the sync finished between the page's two first reads", async () => {
    serve([status(DONE, DONE)], 0);
    render(<AdminBilling />);
    await waitFor(() => expect(screen.getAllByText(/Legendary for Life/).length).toBeGreaterThan(0));
    expect(statusReads(), "a finished sync is not watched").toBe(1);
  });

  it("reads the products again when a sync that had finished runs over again", async () => {
    // Prices from an earlier run, customers still syncing, then products start over.
    serve([status(DONE, DONE, RUNNING), status(RUNNING, DONE), status(DONE, DONE)], 2);
    render(<AdminBilling />);
    await waitFor(() => expect(screen.getAllByText(/Legendary for Life/).length).toBeGreaterThan(0), { timeout: 4_000 });
  });

  it("keeps the products it has when the second read fails", async () => {
    let reads = 0;
    serve([status(DONE, DONE)], 0);
    const answer = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).endsWith("/api/stripe/plans")) return answer(input);
      return ++reads === 1 ? Response.json({ plans: [PLAN] }) : Response.json({ error: "down" }, { status: 503 });
    }) as typeof fetch;
    render(<AdminBilling />);
    await waitFor(() => expect(reads).toBe(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getAllByText(/Legendary for Life/).length).toBeGreaterThan(0);
  });

  it("stops watching when the page is left", async () => {
    serve([status(RUNNING, NEVER)], 9);
    const { unmount } = render(<AdminBilling />);
    await waitFor(() => expect(statusReads()).toBe(1));
    unmount();
    await new Promise((r) => setTimeout(r, 1_300));
    expect(statusReads()).toBe(1);
  });
});
