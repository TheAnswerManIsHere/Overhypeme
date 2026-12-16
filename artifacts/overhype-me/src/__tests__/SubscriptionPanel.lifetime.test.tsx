import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { SubscriptionPanel, LIFETIME_COVERS_MESSAGE } from "@/components/SubscriptionPanel";

/**
 * Issue #1870: a lifetime member who also subscribes manages that subscription
 * from the Membership card, and the card never draws a failed read, or a
 * changed subscription under an open confirmation, as something it is not.
 * The server half is the "Issue #1870" block of
 * `api-server/src/__tests__/issue1807.paymentPaths.test.ts`.
 */

const MONTHLY_PRICE_ID = "price_monthly_test";
const ANNUAL_PRICE_ID = "price_annual_test";
const PLANS = [
  { id: "prod_monthly", name: "Legendary Monthly", description: null, metadata: { membership: "true", overhype_membership: "true" },
    prices: [{ id: MONTHLY_PRICE_ID, unit_amount: 399, currency: "usd", recurring: { interval: "month", interval_count: 1 } }] },
  { id: "prod_annual", name: "Legendary Annual", description: null, metadata: { membership: "true", overhype_membership: "true" },
    prices: [{ id: ANNUAL_PRICE_ID, unit_amount: 2499, currency: "usd", recurring: { interval: "year", interval_count: 1 } }] },
];
const PREVIEW = { amountDue: 2366, currency: "usd", lines: [{ description: "Remaining time on Legendary annual", amount: 2366 }] };

interface State {
  lifetime: boolean;
  /** The subscription the read reports, or none. */
  subscriptionId: string | null;
  qualifies: boolean;
  cancelling: boolean;
  /** How the next subscription read answers. */
  read: "ok" | "http_error" | "network_error";
}

/** Words a lifetime member must never be shown about their access (Issue #1870). */
const ACCESS_LOSS = /lose access|revert|free plan/i;

function server(initial: Partial<State> = {}) {
  const state: State = { lifetime: true, subscriptionId: "sub_a", qualifies: true, cancelling: false, read: "ok", ...initial };
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const answers: Record<string, () => { status: number; body: unknown }> = {};
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
    const ok = (body: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response);
    for (const [path, answer] of Object.entries(answers)) {
      if (url.includes(path)) { const a = answer(); return ok(a.body, a.status); }
    }
    if (url.includes("/api/stripe/subscription/switch-preview")) return ok(PREVIEW);
    if (url.includes("/api/stripe/subscription/cancel")) { state.cancelling = true; return ok({ subscription: {} }); }
    if (url.includes("/api/stripe/subscription/reactivate")) { state.cancelling = false; return ok({ subscription: {} }); }
    if (url.includes("/api/stripe/subscription/switch-plan")) return ok({ subscription: {} });
    if (url.includes("/api/stripe/subscription")) {
      if (state.read === "network_error") return Promise.reject(new TypeError("Failed to fetch"));
      if (state.read === "http_error") return ok({ error: "Service unavailable" }, 503);
      const id = state.subscriptionId;
      return ok({
        subscription: id ? {
          id, status: "active", current_period_end: 1790654400, cancel_at_period_end: state.cancelling,
          items: { data: [{ price: { id: MONTHLY_PRICE_ID, unit_amount: 399, recurring: { interval: "month" } } }] },
        } : null,
        appSubscription: id ? {
          id: 1, userId: "u", stripeSubscriptionId: id, plan: "monthly", status: state.qualifies ? "active" : "canceled",
          currentPeriodEnd: "2026-09-29T12:00:00.000Z", cancelAtPeriodEnd: state.cancelling,
        } : null,
        membershipTier: state.lifetime || state.qualifies ? "legendary" : "registered",
        isLifetime: state.lifetime,
        subscriptionQualifies: !!id && state.qualifies,
      });
    }
    if (url.includes("/api/stripe/payment-history")) return ok({ history: [] });
    if (url.includes("/api/stripe/plans")) return ok({ plans: PLANS });
    return ok({});
  });
  const sentTo = (path: string) => calls.filter((c) => c.url.includes(path) && c.method === "POST").map((c) => JSON.parse(c.body ?? "{}"));
  return { state, calls, answers, fetchMock, sentTo };
}

function renderPanel(refetchTrigger?: unknown) {
  const { hook } = memoryLocation({ path: "/profile" });
  return render(<Router hook={hook}><SubscriptionPanel hasBillingAccount refetchTrigger={refetchTrigger} /></Router>);
}

describe("SubscriptionPanel: a lifetime member's subscription (Issue #1870)", () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("lifetime only: today's Legendary for Life card, with no subscription section or controls", async () => {
    vi.stubGlobal("fetch", server({ subscriptionId: null, qualifies: false }).fetchMock);
    renderPanel();
    await screen.findAllByText(/access never expires/i);
    expect(screen.queryByTestId("membership-lifetime-subscription")).toBeNull();
    expect(screen.queryByText(LIFETIME_COVERS_MESSAGE)).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel Subscription/ })).toBeNull();
  });

  it("lifetime beside an ended subscription: no section, no controls and no renewal date", async () => {
    vi.stubGlobal("fetch", server({ qualifies: false }).fetchMock);
    renderPanel();
    await screen.findAllByText(/access never expires/i);
    expect(screen.queryByTestId("membership-lifetime-subscription")).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel Subscription|Switch to Annual|Reactivate/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Renews on/);
  });

  it("lifetime beside a live subscription: the section, the Q1 line, and cancel and reactivate that name it, in words that never threaten access", async () => {
    const srv = server();
    vi.stubGlobal("fetch", srv.fetchMock);
    renderPanel();
    const section = await screen.findByTestId("membership-lifetime-subscription");
    expect(section.textContent).toContain("Your subscription");
    expect(section.textContent).toContain("Monthly");
    expect(section.textContent).toMatch(/Renews on/);
    expect(section.textContent).toContain(LIFETIME_COVERS_MESSAGE);
    expect(screen.getAllByText(/access never expires/i).length).toBeGreaterThan(0);
    expect(await screen.findByRole("button", { name: /Switch to Annual/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Cancel Subscription/ }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/unless\s+you reactivate it/);
    expect(dialog.textContent).toContain("Your Legendary for Life access continues.");
    expect(dialog.textContent).toContain("You keep your existing Hypium");
    expect(document.body.textContent).not.toMatch(ACCESS_LOSS);

    fireEvent.click(screen.getByRole("button", { name: /Yes, Cancel/ }));
    await waitFor(() => expect(srv.sentTo("/subscription/cancel")).toEqual([{ subscriptionId: "sub_a", lifetimeAssured: true }]));
    await screen.findByText("Renewal stopped. Your Legendary for Life access continues.");
    await waitFor(() => expect(section.textContent).toMatch(/This subscription ends on .*Your Legendary for Life access continues\./));
    expect(section.textContent).toContain(LIFETIME_COVERS_MESSAGE);
    expect(document.body.textContent).not.toMatch(ACCESS_LOSS);

    fireEvent.click(await screen.findByRole("button", { name: /Reactivate Subscription/ }));
    await waitFor(() => expect(srv.sentTo("/subscription/reactivate")).toEqual([{ subscriptionId: "sub_a" }]));
  });

  it("lifetime beside a live subscription: the switch previews and confirms the subscription shown", async () => {
    const srv = server();
    vi.stubGlobal("fetch", srv.fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
    const confirm = await screen.findByRole("button", { name: /Confirm Switch/ });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    expect(srv.calls.some((c) => c.url.includes("switch-preview") && c.url.includes("subscriptionId=sub_a"))).toBe(true);
    fireEvent.click(confirm);
    await waitFor(() => expect(srv.sentTo("/subscription/switch-plan")).toEqual([{ targetPriceId: ANNUAL_PRICE_ID, subscriptionId: "sub_a" }]));
  });

  it("a plain subscriber keeps today's card and wording, and says so to the server", async () => {
    const srv = server({ lifetime: false });
    vi.stubGlobal("fetch", srv.fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel Subscription/ }));
    expect(screen.queryByTestId("membership-lifetime-subscription")).toBeNull();
    expect(screen.queryByText(LIFETIME_COVERS_MESSAGE)).toBeNull();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("you will lose access to premium features");
    fireEvent.click(screen.getByRole("button", { name: /Yes, Cancel/ }));
    await waitFor(() => expect(srv.sentTo("/subscription/cancel")).toEqual([{ subscriptionId: "sub_a", lifetimeAssured: false }]));
    await screen.findByText(/You'll keep access until the end of the billing period/);
  });

  for (const failure of ["http_error", "network_error"] as const) {
    it(`a ${failure === "http_error" ? "refused" : "failed"} re-read after a cancel keeps the last state and says so, never Free`, async () => {
      const srv = server();
      vi.stubGlobal("fetch", srv.fetchMock);
      renderPanel();
      fireEvent.click(await screen.findByRole("button", { name: /Cancel Subscription/ }));
      srv.state.read = failure;
      fireEvent.click(await screen.findByRole("button", { name: /Yes, Cancel/ }));
      await screen.findByText(/We couldn't refresh your membership details/);
      expect(document.body.textContent).not.toMatch(/Free Plan/);
      expect(screen.getAllByText(/access never expires/i).length).toBeGreaterThan(0);
      expect(screen.getByTestId("membership-lifetime-subscription")).toBeTruthy();

      srv.state.read = "ok";
      fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
      await waitFor(() => expect(screen.queryByTestId("membership-read-failed")).toBeNull());
    });
  }

  it("a failed first load says so, never Free", async () => {
    vi.stubGlobal("fetch", server({ read: "http_error" }).fetchMock);
    renderPanel();
    await screen.findByText("We couldn't load your membership. Try again.");
    expect(document.body.textContent).not.toMatch(/Free Plan/);
  });

  it("a read that swaps the subscription under an open switch preview discards it, and nothing is switched", async () => {
    const srv = server();
    vi.stubGlobal("fetch", srv.fetchMock);
    const view = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
    await screen.findByRole("button", { name: /Confirm Switch/ });
    srv.state.subscriptionId = "sub_b";
    view.rerender(<Router hook={memoryLocation({ path: "/profile" }).hook}><SubscriptionPanel hasBillingAccount refetchTrigger={1} /></Router>);
    await screen.findByText(/Your subscription details changed while that was open/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(srv.sentTo("/subscription/switch-plan")).toEqual([]);
  });

  it("a lifetime revoked under an open cancel dialog discards it, and nothing is cancelled", async () => {
    const srv = server();
    vi.stubGlobal("fetch", srv.fetchMock);
    const view = renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel Subscription/ }));
    await screen.findByRole("dialog");
    srv.state.lifetime = false;
    view.rerender(<Router hook={memoryLocation({ path: "/profile" }).hook}><SubscriptionPanel hasBillingAccount refetchTrigger={1} /></Router>);
    await screen.findByText(/Your subscription details changed while that was open/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(srv.sentTo("/subscription/cancel")).toEqual([]);
  });

  for (const order of ["old answer first", "new answer first"] as const) {
    it(`a preview still loading when its subscription is swapped never reaches the next switch (${order})`, async () => {
      // PR #1952, Codex: the discarded preview's late answer must not enable,
      // fill or close the replacement confirmation, whichever answer lands first.
      const srv = server();
      const pending: Array<(body: unknown) => void> = [];
      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes("/api/stripe/subscription/switch-preview")) {
          srv.calls.push({ url: String(input), method: "GET" });
          return new Promise<Response>((resolve) => {
            pending.push((body) => resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response));
          });
        }
        return srv.fetchMock(input, init);
      });
      vi.stubGlobal("fetch", fetchMock);
      const view = renderPanel();
      fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
      await waitFor(() => expect(pending).toHaveLength(1));
      srv.state.subscriptionId = "sub_b";
      view.rerender(<Router hook={memoryLocation({ path: "/profile" }).hook}><SubscriptionPanel hasBillingAccount refetchTrigger={1} /></Router>);
      await screen.findByText(/Your subscription details changed while that was open/);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
      await waitFor(() => expect(pending).toHaveLength(2));
      expect(srv.calls.filter((c) => c.url.includes("switch-preview"))[1].url).toContain("subscriptionId=sub_b");

      const stale = { amountDue: 9999, currency: "usd", lines: [{ description: "Stale breakdown", amount: 9999 }] };
      if (order === "old answer first") {
        pending[0](stale);
        await new Promise((r) => setTimeout(r, 20));
        expect(screen.getByRole("dialog")).toBeTruthy();
        expect(screen.queryByText("Stale breakdown")).toBeNull();
        // The replacement is still waiting on its own preview: nothing to confirm yet.
        expect(screen.getByText(/Loading proration preview/)).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Confirm Switch/ })).toBeNull();
        pending[1](PREVIEW);
      } else {
        pending[1](PREVIEW);
        await screen.findByText("Remaining time on Legendary annual");
        pending[0](stale);
        await new Promise((r) => setTimeout(r, 20));
      }
      await screen.findByText("Remaining time on Legendary annual");
      expect(screen.queryByText("Stale breakdown")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Confirm Switch/ }));
      await waitFor(() => expect(srv.sentTo("/subscription/switch-plan")).toEqual([{ targetPriceId: ANNUAL_PRICE_ID, subscriptionId: "sub_b" }]));
    });
  }

  it("a preview the server refuses as changed closes the dialog and re-reads", async () => {
    const srv = server();
    srv.answers["/api/stripe/subscription/switch-preview"] = () => ({ status: 409, body: { error: "changed", targetChanged: true, code: "target_changed" } });
    vi.stubGlobal("fetch", srv.fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
    await screen.findByText(/Your subscription changed since this page loaded/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(srv.sentTo("/subscription/switch-plan")).toEqual([]);
  });
});
