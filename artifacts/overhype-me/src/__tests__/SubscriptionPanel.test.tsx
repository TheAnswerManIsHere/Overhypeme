import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { SubscriptionPanel } from "@/components/SubscriptionPanel";

/**
 * Regression coverage for the Membership card's subscription controls.
 *
 * The bug: the controls block — "Switch to Annual" AND "Cancel Subscription" —
 * was gated on `subscription`, the row mirrored out of Stripe by the sync
 * library. That mirror is populated by the Stripe webhook, so it is EMPTY for
 * the first minutes of every new subscription, while `appSubscription` (our own
 * entitlement row) is written synchronously at checkout verification. A monthly
 * subscriber who had just paid therefore saw no way to switch plans and no way
 * to cancel, on a card that otherwise rendered their renewal date correctly.
 *
 * The app DB is the authority here; the mirror is a lagging cache.
 */

const MONTHLY_PRICE_ID = "price_monthly_test";
const ANNUAL_PRICE_ID = "price_annual_test";

/** Shaped after the real /api/stripe/plans payload: separate membership
 *  products for monthly and annual, each tagged with the membership key. */
const PLANS = [
  {
    id: "prod_monthly",
    name: "Legendary Monthly",
    description: null,
    metadata: { membership: "true", overhype_membership: "true" },
    prices: [
      {
        id: MONTHLY_PRICE_ID,
        unit_amount: 399,
        currency: "usd",
        recurring: { interval: "month", interval_count: 1 },
      },
    ],
  },
  {
    id: "prod_annual",
    name: "Legendary Annual",
    description: null,
    metadata: { membership: "true", overhype_membership: "true" },
    prices: [
      {
        id: ANNUAL_PRICE_ID,
        unit_amount: 2499,
        currency: "usd",
        recurring: { interval: "year", interval_count: 1 },
      },
    ],
  },
];

const ACTIVE_MONTHLY_APP_SUB = {
  id: 1,
  userId: "user_1",
  stripeSubscriptionId: "sub_test",
  plan: "monthly",
  status: "active",
  currentPeriodEnd: "2026-09-29T04:10:05.000Z",
  cancelAtPeriodEnd: false,
};

/** The mirrored Stripe row, once the webhook has synced it. */
const MIRRORED_MONTHLY_SUB = {
  id: "sub_test",
  status: "active",
  current_period_end: 1790654400,
  cancel_at_period_end: false,
  items: {
    data: [
      {
        price: {
          id: MONTHLY_PRICE_ID,
          unit_amount: 399,
          recurring: { interval: "month" },
        },
      },
    ],
  },
};

function mockFetch(subscriptionResponse: unknown, history: unknown[] = []) {
  return vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/api/stripe/subscription")
      ? subscriptionResponse
      : url.includes("/api/stripe/payment-history")
        ? { history }
        : url.includes("/api/stripe/plans")
          ? { plans: PLANS }
          : {};
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);
  });
}

function renderPanel(hasBillingAccount = true) {
  const { hook } = memoryLocation({ path: "/profile" });
  return render(
    <Router hook={hook}>
      <SubscriptionPanel hasBillingAccount={hasBillingAccount} />
    </Router>,
  );
}

describe("SubscriptionPanel subscription controls", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers Switch to Annual and Cancel while the Stripe mirror has not synced the subscription yet", async () => {
    // subscription: null is exactly what GET /stripe/subscription returns when
    // the webhook has not yet written the row into stripe.subscriptions.
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: ACTIVE_MONTHLY_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    expect(await screen.findByRole("button", { name: /Switch to Annual/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancel Subscription/i })).toBeTruthy();
  });

  it("still offers both controls once the mirror has caught up", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ACTIVE_MONTHLY_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    expect(await screen.findByRole("button", { name: /Switch to Annual/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancel Subscription/i })).toBeTruthy();
  });

  it("offers no recurring-subscription controls to a Legendary for Life member", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: null,
        membershipTier: "legendary",
        isLifetime: true,
      }),
    );

    renderPanel();

    // Wait for the panel to leave its loading state before asserting absence.
    await screen.findByRole("button", { name: /Manage billing/i });
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel Subscription/i })).toBeNull();
  });

  it("offers no recurring-subscription controls to a non-member", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: null,
        membershipTier: "registered",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Go Legendary/i });
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel Subscription/i })).toBeNull();
  });

  it("hides the controls block when the subscription is already set to cancel at period end", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: { ...ACTIVE_MONTHLY_APP_SUB, cancelAtPeriodEnd: true },
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Manage billing/i });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
    });
    expect(screen.queryByRole("button", { name: /Cancel Subscription/i })).toBeNull();
  });
});

/** After a successful monthly -> annual switch, before the Stripe webhook has
 *  synced. The app DB says annual; the mirror still describes the old monthly
 *  price. This is the #601 state. */
const ANNUAL_APP_SUB = {
  ...ACTIVE_MONTHLY_APP_SUB,
  plan: "annual",
  currentPeriodEnd: "2027-08-29T04:46:17.000Z",
};

/** The mirrored Stripe row once the webhook has caught up to annual. */
const MIRRORED_ANNUAL_SUB = {
  ...MIRRORED_MONTHLY_SUB,
  items: {
    data: [
      {
        price: {
          id: ANNUAL_PRICE_ID,
          unit_amount: 2499,
          recurring: { interval: "year" },
        },
      },
    ],
  },
};

describe("SubscriptionPanel after a plan switch the mirror has not caught up to", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports the annual plan from the app DB while the mirror still says monthly", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ANNUAL_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    // The card must not re-offer a switch the user has already paid for.
    await screen.findByRole("button", { name: /Cancel Subscription/i });
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
  });

  it("shows the annual renewal date from the app DB, not the mirror's monthly one", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ANNUAL_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Cancel Subscription/i });
    // App DB: 2027-08-29 (a year out). Mirror: 2026-09-29 (the old monthly
    // period). "Annual" above next month's date is the #602 round-1 defect.
    expect(screen.getByText(/August 2\d, 2027/)).toBeTruthy();
    expect(screen.queryByText(/September 2\d, 2026/)).toBeNull();
  });

  it("suppresses the charged amount rather than showing the pre-switch price", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ANNUAL_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Cancel Subscription/i });
    // $3.99/month is the stale mirror amount. Showing it next to an Annual plan
    // label would read as authoritative and be wrong.
    expect(screen.queryByText(/\$3\.99/)).toBeNull();
  });

  it("shows the annual amount once the mirror agrees", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_ANNUAL_SUB,
        appSubscription: ANNUAL_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Cancel Subscription/i });
    expect(screen.getByText(/\$24\.99/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
  });

  it("still shows the monthly amount and the switch button when both agree", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ACTIVE_MONTHLY_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    expect(await screen.findByRole("button", { name: /Switch to Annual/i })).toBeTruthy();
    expect(screen.getByText(/\$3\.99/)).toBeTruthy();
  });

  it("falls back to the mirror interval when the app DB has no plan", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: { ...ACTIVE_MONTHLY_APP_SUB, plan: "" },
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    // With nothing authoritative to say otherwise, the mirror is still the best
    // available answer -- the fix inverts precedence, it does not drop the mirror.
    expect(await screen.findByRole("button", { name: /Switch to Annual/i })).toBeTruthy();
  });
});

/** A renewal date at local noon on 2026-09-29, serialized to ISO. Built from
 *  local time, so the card formats it as September 29 whatever timezone the
 *  suite runs under (a fixed UTC instant reads as September 30 from UTC+12). */
const MIDDAY_APP_SUB = { ...ACTIVE_MONTHLY_APP_SUB, currentPeriodEnd: new Date(2026, 8, 29, 12).toISOString() };

describe("SubscriptionPanel card text the UAT steps name", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lists purchase, refund and dispute entries with their labels in the profile payment history", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch(
        {
          subscription: MIRRORED_MONTHLY_SUB,
          appSubscription: ACTIVE_MONTHLY_APP_SUB,
          membershipTier: "legendary",
          isLifetime: false,
        },
        [
          { id: 1, event: "lifetime_purchase", plan: "lifetime", amount: 9900, currency: "usd", createdAt: "2026-08-01T12:00:00.000Z" },
          { id: 2, event: "refund", plan: null, amount: 399, currency: "usd", createdAt: "2026-08-02T12:00:00.000Z" },
          { id: 3, event: "dispute_opened", plan: null, amount: 399, currency: "usd", createdAt: "2026-08-03T12:00:00.000Z" },
        ],
      ),
    );

    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /Payment History \(3\)/ }));
    expect(screen.getByText("Legendary for Life Purchase")).toBeTruthy();
    expect(screen.getByText("Refund")).toBeTruthy();
    expect(screen.getByText("Dispute Opened")).toBeTruthy();
  });

  it("names a Legendary for Life member's card as Legendary for Life and shows no Reactivate Subscription button", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: null,
        membershipTier: "legendary",
        isLifetime: true,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Manage billing/i });
    // Said once, in the badge: the separate note under it repeated it (UAT of PR #1952, T1).
    expect(screen.getAllByText(/access never expires/i)).toHaveLength(1);
    expect(screen.getByText("legendary for life")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reactivate Subscription/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Cancel Subscription/i })).toBeNull();
  });

  it("shows the Free Plan block text beside Go Legendary for a free account", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: null,
        membershipTier: "registered",
        isLifetime: false,
      }),
    );

    renderPanel();

    expect(await screen.findByText("Free Plan")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go Legendary" })).toBeTruthy();
    // The nudge names the pricing page's Legendary list, credits first (#1483).
    expect(screen.getByTestId("free-plan-legendary-gist").textContent).toBe(
      "Go Legendary. Hypium every month. Every look and outfit, no watermark, no ads, private Overhypes.",
    );
  });

  it("shows the renewal date on the card while the Stripe mirror is still empty", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: null,
        appSubscription: MIDDAY_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Cancel Subscription/i });
    expect(screen.getByText("September 29, 2026")).toBeTruthy();
  });

  it("reads Monthly as the plan label and $3.99/month on the price line for a genuine monthly subscriber", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetch({
        subscription: MIRRORED_MONTHLY_SUB,
        appSubscription: ACTIVE_MONTHLY_APP_SUB,
        membershipTier: "legendary",
        isLifetime: false,
      }),
    );

    renderPanel();

    await screen.findByRole("button", { name: /Switch to Annual/i });
    expect(screen.getByText(/^Monthly subscription/)).toBeTruthy();
    expect(screen.getByText("$3.99/month")).toBeTruthy();
  });

  it("cancel then reactivate: Subscription cancelled with the renewal date, Reactivate Subscription, no Cancel, then Cancel Subscription back", async () => {
    // Stateful stub: the cancel/reactivate routes flip the app-DB flag the
    // background refetch of /api/stripe/subscription then reads back.
    let cancelAtPeriodEnd = false;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        let body: unknown = {};
        if (url.includes("/api/stripe/subscription/cancel")) {
          calls.push(`${init?.method} cancel`);
          cancelAtPeriodEnd = true;
          body = { subscription: { id: "sub_test" } };
        } else if (url.includes("/api/stripe/subscription/reactivate")) {
          calls.push(`${init?.method} reactivate`);
          cancelAtPeriodEnd = false;
          body = { subscription: { id: "sub_test" } };
        } else if (url.includes("/api/stripe/subscription")) {
          body = {
            subscription: null,
            appSubscription: { ...MIDDAY_APP_SUB, cancelAtPeriodEnd },
            membershipTier: "legendary",
            isLifetime: false,
          };
        } else if (url.includes("/api/stripe/payment-history")) {
          body = { history: [] };
        } else if (url.includes("/api/stripe/plans")) {
          body = { plans: PLANS };
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(body) } as Response);
      }),
    );

    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: /^Cancel Subscription$/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Yes, Cancel" }));

    // Cancelled: notice + renewal date + Reactivate, and the controls are gone.
    expect(await screen.findByText("Subscription cancelled")).toBeTruthy();
    expect(screen.getByText("September 29, 2026")).toBeTruthy();
    const reactivate = await screen.findByRole("button", { name: /Reactivate Subscription/i });
    expect(screen.queryByRole("button", { name: /Cancel Subscription/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Switch to Annual/i })).toBeNull();

    fireEvent.click(reactivate);

    // Reactivated: the controls come back and the Reactivate button is gone.
    expect(await screen.findByRole("button", { name: /Cancel Subscription/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Switch to Annual/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Reactivate Subscription/i })).toBeNull();
    expect(calls).toEqual(["POST cancel", "POST reactivate"]);
  });
});

/**
 * The billing actions (plan PLAN_PROFILE_REDESIGN.md, Testing Plan "Billing
 * action"; Q10: 1): Manage billing exactly when the profile read says the
 * account has a billing account, whatever its payment history; Go Legendary
 * exactly when the account is not a member (PR287 step 22), so a member with
 * no billing account is offered neither. Each is asserted present AND absent.
 */
describe("SubscriptionPanel billing actions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const PAID = [{ id: 1, event: "purchase", plan: "credits", amount: 499, currency: "usd", createdAt: "2026-11-01T00:00:00Z" }];
  const ACCOUNTS = {
    free: { member: false, sub: { subscription: null, appSubscription: null, membershipTier: "registered", isLifetime: false } },
    legendary: { member: true, sub: { subscription: null, appSubscription: ACTIVE_MONTHLY_APP_SUB, membershipTier: "legendary", isLifetime: false } },
    lifetime: { member: true, sub: { subscription: null, appSubscription: null, membershipTier: "legendary", isLifetime: true } },
    // Granted by an admin: Legendary with no subscription and no purchase behind it.
    adminGranted: { member: true, sub: { subscription: null, appSubscription: null, membershipTier: "legendary", isLifetime: false } },
  } as const;

  for (const [name, { member, sub }] of Object.entries(ACCOUNTS)) {
    for (const hasBillingAccount of [true, false]) {
      it(`${name}, ${hasBillingAccount ? "with" : "with no"} billing account: Manage billing ${hasBillingAccount ? "shown" : "absent"}, Go Legendary ${member ? "absent" : "shown"}, even with payment history`, async () => {
        vi.stubGlobal("fetch", mockFetch(sub, PAID));
        renderPanel(hasBillingAccount);
        // The history has loaded, so a rule keyed on it would have shown by now.
        expect(await screen.findByRole("button", { name: /Payment History \(1\)/ })).toBeTruthy();
        expect(screen.queryAllByTestId("membership-manage-billing")).toHaveLength(hasBillingAccount ? 1 : 0);
        expect(screen.queryByRole("button", { name: /View Charge History/i })).toBeNull();
        expect(screen.queryAllByTestId("membership-go-legendary")).toHaveLength(member ? 0 : 1);
      });
    }
  }
});

/**
 * Issue #1820: a member whose subscription Stripe no longer has sees the
 * server's sentence inside the dialog they opened, which stays open. Before,
 * the error sat in the panel's banner, behind the dialog.
 */
describe("SubscriptionPanel when Stripe does not have the subscription", () => {
  const MISSING = "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out.";
  const SUB = { subscription: MIRRORED_MONTHLY_SUB, appSubscription: ACTIVE_MONTHLY_APP_SUB, membershipTier: "legendary", isLifetime: false };

  function fetchWith(action: Record<string, { status: number; body: unknown }>) {
    return vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const hit = Object.entries(action).find(([path]) => url.includes(path));
      if (hit) return Promise.resolve({ ok: hit[1].status < 400, status: hit[1].status, json: () => Promise.resolve(hit[1].body) } as Response);
      return mockFetch(SUB)(input);
    });
  }

  afterEach(() => { vi.unstubAllGlobals(); });

  // Codex, PR #1846 round 1: Stripe can apply a change and its answer still be lost, so an
  // unknown outcome never claims "nothing was changed"; a coded refusal keeps its own words.
  it.each([
    ["a server failure", () => fetchWith({ "/api/stripe/subscription/cancel": { status: 500, body: { error: "Unable to cancel subscription. Please try again." } } })],
    ["a dropped connection", () => vi.fn((input: RequestInfo | URL) => String(input).includes("/api/stripe/subscription/cancel") ? Promise.reject(new TypeError("Failed to fetch")) : mockFetch(SUB)(input))],
  ])("after %s, a cancel says the outcome is unconfirmed and to check before retrying", async (_label, fetchFor) => {
    vi.stubGlobal("fetch", fetchFor());
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel Subscription/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: /Yes, Cancel/i }));
    await waitFor(() => expect(dialog.textContent).toContain("We couldn't confirm your change"));
    expect(dialog.textContent).not.toMatch(/nothing was changed|Unable to cancel/i);
  });

  it("shows the sentence inside the open Cancel dialog, which stays open", async () => {
    vi.stubGlobal("fetch", fetchWith({ "/api/stripe/subscription/cancel": { status: 409, body: { error: MISSING, code: "missing_at_provider" } } }));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel Subscription/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: /Yes, Cancel/i }));
    await waitFor(() => expect(dialog.textContent).toContain(MISSING));
    expect(screen.getByRole("dialog")).toBe(dialog);
  });

  it("shows the sentence inside the Switch dialog when the preview finds the subscription missing", async () => {
    vi.stubGlobal("fetch", fetchWith({ "/api/stripe/subscription/switch-preview": { status: 409, body: { error: MISSING, code: "missing_at_provider" } } }));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/i }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(MISSING));
  });

  it("after a failed preview, Confirm Switch stays disabled and no switch is sent", async () => {
    const fetchMock = fetchWith({ "/api/stripe/subscription/switch-preview": { status: 502, body: { error: "Unable to preview subscription change. Please try again." } } });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/i }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain("We couldn't work out the cost of switching"));
    const confirm = screen.getByRole("button", { name: /Confirm Switch/i }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/api/stripe/subscription/switch-plan"))).toBe(false);
  });

  it("shows the sentence inside the Switch dialog when the switch itself finds it missing", async () => {
    vi.stubGlobal("fetch", fetchWith({
      "/api/stripe/subscription/switch-preview": { status: 200, body: { amountDue: 1000, currency: "usd", lines: [] } },
      "/api/stripe/subscription/switch-plan": { status: 409, body: { error: MISSING, code: "missing_at_provider" } },
    }));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Switch to Annual/i }));
    const confirm = await screen.findByRole("button", { name: /Confirm Switch/i });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(MISSING));
  });
});
