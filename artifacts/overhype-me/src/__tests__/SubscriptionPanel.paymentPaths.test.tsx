import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { SubscriptionPanel } from "@/components/SubscriptionPanel";

/**
 * Issue #1807: what the Membership card shows on the payment paths PR #600's
 * and #602's UAT scripts named, with the server stubbed. The server half of each
 * — that the routes do what these responses say — is
 * `api-server/src/__tests__/issue1807.paymentPaths.test.ts`.
 *
 * Kept apart from `SubscriptionPanel.test.tsx` so this test-only change does not
 * edit a file the member-screens work (#1566) is changing.
 */

const MONTHLY_PRICE_ID = "price_monthly_test";
const ANNUAL_PRICE_ID = "price_annual_test";

/** $3.99 a month against $24.99 a year: the year costs 52% of twelve months, a 48% saving. */
const PLANS = [
  {
    id: "prod_monthly", name: "Legendary Monthly", description: null,
    metadata: { membership: "true", overhype_membership: "true" },
    prices: [{ id: MONTHLY_PRICE_ID, unit_amount: 399, currency: "usd", recurring: { interval: "month", interval_count: 1 } }],
  },
  {
    id: "prod_annual", name: "Legendary Annual", description: null,
    metadata: { membership: "true", overhype_membership: "true" },
    prices: [{ id: ANNUAL_PRICE_ID, unit_amount: 2499, currency: "usd", recurring: { interval: "year", interval_count: 1 } }],
  },
];

const APP_SUB = {
  id: 1, userId: "user_1", stripeSubscriptionId: "sub_test", plan: "monthly", status: "active",
  currentPeriodEnd: "2026-09-29T12:00:00.000Z", cancelAtPeriodEnd: false,
};

const MIRRORED_MONTHLY_SUB = {
  id: "sub_test", status: "active", current_period_end: 1790654400, cancel_at_period_end: false,
  items: { data: [{ price: { id: MONTHLY_PRICE_ID, unit_amount: 399, recurring: { interval: "month" } } }] },
};

const PREVIEW = {
  amountDue: 2366,
  currency: "usd",
  lines: [
    { description: "Unused time on Legendary monthly", amount: -133 },
    { description: "Remaining time on Legendary annual", amount: 2499 },
  ],
};

/**
 * A stateful server: the switch answers with `switchBody`, and the subscription
 * read reports the plan `plan()` returns at the moment it is asked.
 */
function server(opts: { plan: () => string; switchBody?: unknown; history?: unknown[] }) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
    let body: unknown = {};
    if (url.includes("/api/stripe/subscription/switch-preview")) body = PREVIEW;
    else if (url.includes("/api/stripe/subscription/switch-plan")) body = opts.switchBody ?? { subscription: { id: "sub_test" } };
    else if (url.includes("/api/stripe/subscription")) {
      body = {
        subscription: opts.plan() === "monthly" ? MIRRORED_MONTHLY_SUB : null,
        appSubscription: { ...APP_SUB, plan: opts.plan() },
        membershipTier: "legendary",
        isLifetime: false,
      };
    } else if (url.includes("/api/stripe/payment-history")) body = { history: opts.history ?? [] };
    else if (url.includes("/api/stripe/plans")) body = { plans: PLANS };
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response);
  });
  return { fetchMock, calls };
}

function renderPanel() {
  const { hook } = memoryLocation({ path: "/profile" });
  return render(
    <Router hook={hook}>
      <SubscriptionPanel hasBillingAccount />
    </Router>,
  );
}

const NOT_SYNCED = /our own records haven't caught up yet/;

describe("SubscriptionPanel: Switch to Annual (PR #600 T2–T4, PR #602 R1)", () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("names the button \"Switch to Annual — save 48%\" for $3.99 a month against $24.99 a year", async () => {
    vi.stubGlobal("fetch", server({ plan: () => "monthly" }).fetchMock);
    renderPanel();
    const button = await screen.findByRole("button", { name: /Switch to Annual/ });
    await waitFor(() => expect(button.textContent?.trim()).toBe("Switch to Annual — save 48%"));
  });

  it("shows the preview's lines and what is due now, then switches to the previewed annual price", async () => {
    const { fetchMock, calls } = server({ plan: () => "monthly" });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));

    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog.textContent).toContain("Due now"));
    expect(dialog.textContent).toContain("Unused time on Legendary monthly");
    expect(dialog.textContent).toContain("-$1.33");
    expect(dialog.textContent).toContain("Remaining time on Legendary annual");
    expect(dialog.textContent).toContain("$24.99");
    expect(dialog.textContent).toMatch(/Due now\s*\$23\.66/);
    expect(calls.some((c) => c.url.includes(`switch-preview?targetPriceId=${ANNUAL_PRICE_ID}&subscriptionId=sub_test`))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Confirm Switch/ }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/api/stripe/subscription/switch-plan"))).toBe(true));
    const sent = calls.find((c) => c.url.includes("/api/stripe/subscription/switch-plan"))!;
    expect(sent.method).toBe("POST");
    // The previewed price and the subscription the card showed (Issue #1870).
    expect(JSON.parse(sent.body!)).toEqual({ targetPriceId: ANNUAL_PRICE_ID, subscriptionId: "sub_test" });
  });

  it("a switch that lands everywhere at once shows the annual plan and no \"not yet synced\" notice", async () => {
    let plan = "monthly";
    const { fetchMock } = server({ plan: () => plan, switchBody: { subscription: { id: "sub_test" } } });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
    const confirm = await screen.findByRole("button", { name: /Confirm Switch/ });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    plan = "annual";
    fireEvent.click(confirm);

    await waitFor(() => expect(screen.queryByRole("button", { name: /Switch to Annual/ })).toBeNull());
    expect(screen.getByText(/^Annual subscription/)).toBeTruthy();
    expect(screen.queryByText(NOT_SYNCED)).toBeNull();
  });

  it("a switch our records have not caught up to shows the amber notice, which clears on its own once they have", async () => {
    let plan = "monthly";
    const { fetchMock, calls } = server({ plan: () => plan, switchBody: { subscription: { id: "sub_test" }, localStateStale: true } });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/ }));
    const confirm = await screen.findByRole("button", { name: /Confirm Switch/ });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);

    const notice = await screen.findByText(NOT_SYNCED);
    expect(notice.closest("[role=status]")?.className).toContain("amber");

    // Still behind at the first re-check: the notice stays.
    const readsBefore = calls.filter((c) => c.url.endsWith("/api/stripe/subscription")).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(calls.filter((c) => c.url.endsWith("/api/stripe/subscription")).length).toBeGreaterThan(readsBefore);
    expect(screen.queryByText(NOT_SYNCED)).toBeTruthy();

    // The webhook lands; the next re-check sees the annual plan, and the notice goes with no action by the member.
    plan = "annual";
    await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
    await waitFor(() => expect(screen.queryByText(NOT_SYNCED)).toBeNull());
    expect(screen.getByText(/^Annual subscription/)).toBeTruthy();
  });
});

describe("SubscriptionPanel payment history: an annual charge (PR #600 T6)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("lists the annual subscription's charge with its plan and amount", async () => {
    // The two rows the webhook writes for an annual purchase, as the server test
    // reads them back: the activation with no amount, and the paid invoice.
    vi.stubGlobal("fetch", server({
      plan: () => "annual",
      history: [
        { id: 8, event: "invoice_paid", plan: "annual", amount: 2499, currency: "usd", createdAt: "2026-12-01T12:00:01.000Z" },
        { id: 7, event: "subscription_activated", plan: "annual", amount: null, currency: "usd", createdAt: "2026-12-01T12:00:00.000Z" },
      ],
    }).fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Payment History \(2\)/ }));
    const paid = screen.getByText("Payment Received").closest("div.flex.items-center.justify-between") as HTMLElement;
    expect(paid.textContent).toContain("Annual");
    expect(paid.textContent).toContain("$24.99");
    expect(screen.getByText("Subscription Activated")).toBeTruthy();
  });
});
