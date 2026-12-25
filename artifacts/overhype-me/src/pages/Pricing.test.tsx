/**
 * @purpose The pricing page's behaviour (#1447; Phase 17, Plan 2, B7): every price, Hy count and saving comes from Stripe's catalogue, monthly is shown first and recommended, and no cost per picture is printed; the Legendary button goes to the checkout page for exactly the price its switch shows; a failed or empty catalogue is unavailable with a retry and enables no purchase; the account strip never shows a value it has not read; the membership label takes the application record over the Stripe mirror; the pack return confirms even when the catalogue fails; the dropped claims are gone.
 * @subsystem membership
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: false, user: null as null | Record<string, unknown>, isLoading: false, role: "anonymous" } }));
const search = vi.hoisted(() => ({ value: "" }));
const readOnly = vi.hoisted(() => ({ value: false }));

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth.value }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("wouter", async (orig) => ({ ...(await orig<typeof import("wouter")>()), useSearch: () => search.value }));
vi.mock("@/lib/readOnlyNotice", async (orig) => ({ ...(await orig<typeof import("@/lib/readOnlyNotice")>()), isReadOnlyNow: () => readOnly.value }));

import Pricing from "./Pricing";

// The pack confirmation refreshes the shared credits read (#1502), so the page needs a query client.
function render(ui: ReactElement) {
  return rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
}

// The launch catalogue (Phase 17, Plan 2, B8): Legendary $4.99 a month with 20 Hy, $39.99 a year with 240; a pack $2.99 for 10.
const membership = (meta: Record<string, string> = { overhype_credits_monthly: "20", overhype_credits_annual: "240" }) => ({
  id: "prod_legendary", name: "Legendary", description: null, metadata: { overhype_membership: "true", ...meta },
  prices: [
    { id: "price_m", unit_amount: 499, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
    { id: "price_y", unit_amount: 3999, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
  ],
});
const pack = { id: "prod_pack", name: "Pack", description: null, metadata: { overhype_credit_pack: "true", overhype_credits: "10" }, prices: [{ id: "price_pack", unit_amount: 299, currency: "usd", recurring: null }] };

type Reply = { status?: number; body?: unknown; pending?: boolean; reject?: boolean };
let routes: Record<string, Reply>;
let calls: Array<{ url: string; body?: unknown }>;

function json(r: Reply): Promise<Response> {
  if (r.pending) return new Promise(() => {});
  if (r.reject) return Promise.reject(new Error("offline"));
  const status = r.status ?? 200;
  return Promise.resolve({ ok: status < 400, status, json: async () => r.body ?? {} } as Response);
}

beforeEach(() => {
  auth.value = { isAuthenticated: false, user: null, isLoading: false, role: "anonymous" };
  search.value = "";
  readOnly.value = false;
  calls = [];
  routes = { "/api/stripe/plans": { body: { plans: [membership(), pack] } } };
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return json(routes[url] ?? { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const card = (id: string) => screen.getByTestId(`pricing-offer-${id}`);

function signIn(tier: "registered" | "legendary") {
  auth.value = { isAuthenticated: true, user: { membershipTier: tier }, isLoading: false, role: tier };
}

describe("Pricing — offers come from the catalogue", () => {
  it("shows the pack, monthly first and recommended, and annual on the switch, each figure and saving computed from Stripe, with no cost per picture", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$2.99"));
    expect(screen.getByTestId("pricing-offer-pack-terms").textContent).toBe("One payment, no subscription.");
    expect(card("pack").textContent).toContain("10 Hy, bought once. Hy never expire.");
    expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$4.99/mo");
    expect(screen.getByTestId("pricing-offer-legendary-terms").textContent).toBe("Billed monthly. Cancel any time.");
    expect(within(card("legendary")).getByText("Recommended")).toBeTruthy();
    // Perks first, then the Hy: 20 Hy is two packs' $5.98, so $4.99 saves 17%.
    expect(card("legendary").textContent).toContain("Every look and outfit, no watermark, no ads, private Overhypes. 20 Hy every month — twice a pack. One redo each membership month. Save 17% on included Hy versus packs. Hy never expire.");

    fireEvent.click(screen.getByTestId("pricing-interval-year"));
    expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$39.99/yr");
    expect(screen.getByTestId("pricing-offer-legendary-terms").textContent).toBe("Billed yearly. Cancel any time.");
    // Twelve monthly payments are $59.88, so $39.99 saves 33%.
    expect(within(card("legendary")).getByText("Save 33%")).toBeTruthy();
    expect(card("legendary").textContent).toContain("240 Hy up front. One redo each membership month. Save 33% versus 12 monthly payments. Hy never expire.");

    expect(document.body.textContent).not.toMatch(/per AI Image|¢/);
    const dollars = new Set(document.body.textContent!.match(/\$\d+(\.\d\d)?/g));
    expect([...dollars].sort()).toEqual(["$0", "$2.99", "$39.99"].sort());
  });

  it("shows no saving where the catalogue saves nothing", async () => {
    const flat = {
      ...membership(),
      prices: [
        { id: "price_m", unit_amount: 598, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
        { id: "price_y", unit_amount: 7176, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
      ],
    };
    routes["/api/stripe/plans"] = { body: { plans: [flat, pack] } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$5.98/mo"));
    expect(card("legendary").textContent).not.toMatch(/Save/);
    fireEvent.click(screen.getByTestId("pricing-interval-year"));
    expect(card("legendary").textContent).not.toMatch(/Save/);
  });

  it("states no Hy figure when Stripe carries no Hy count", async () => {
    routes["/api/stripe/plans"] = { body: { plans: [membership({})] } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$4.99/mo"));
    expect(card("legendary").textContent).not.toMatch(/\d+ Hy/);
  });

  /** Where a buy button took the browser: the checkout page, its price, and the attempt it minted. */
  function checkoutTarget(): { path: string; price: string | null; attempt: string | null } {
    const params = new URLSearchParams(window.location.search);
    return { path: window.location.pathname, price: params.get("price"), attempt: params.get("attempt") };
  }
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  it("the Legendary button goes to the checkout page for the price the switch shows, on a new attempt, and starts nothing itself (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2)", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    const { unmount } = render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    fireEvent.click(screen.getByTestId("pricing-join"));
    await waitFor(() => expect(checkoutTarget().path).toBe("/checkout"));
    expect(checkoutTarget().price).toBe("price_m");
    const first = checkoutTarget().attempt;
    expect(first).toMatch(UUID);
    // A double click is one press.
    fireEvent.click(screen.getByTestId("pricing-join"));
    expect(checkoutTarget().attempt).toBe(first);
    expect(calls.some((c) => c.url.includes("/checkout"))).toBe(false);
    unmount();

    window.history.replaceState(null, "", "/pricing");
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    fireEvent.click(screen.getByTestId("pricing-interval-year"));
    fireEvent.click(screen.getByTestId("pricing-join"));
    await waitFor(() => expect(checkoutTarget().price).toBe("price_y"));
    expect(checkoutTarget().attempt).not.toBe(first);
    window.history.replaceState(null, "", "/");
  });

  it("the pack button goes to the checkout page for the pack's price", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("credit-pack-buy")).toBeTruthy());
    fireEvent.click(screen.getByTestId("credit-pack-buy"));
    await waitFor(() => expect(checkoutTarget()).toMatchObject({ path: "/checkout", price: "price_pack" }));
    expect(checkoutTarget().attempt).toMatch(UUID);
    expect(calls.some((c) => c.url.includes("/checkout"))).toBe(false);
    window.history.replaceState(null, "", "/");
  });

  it("sends a signed-out buyer to sign-up (a device with no sign-in history, Issue #1541), and starts no checkout", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    fireEvent.click(screen.getByTestId("pricing-join"));
    await waitFor(() => expect(window.location.pathname).toBe("/signup"));
    expect(calls.some((c) => c.url.includes("checkout"))).toBe(false);
    window.history.replaceState(null, "", "/");
  });

  it("starts no checkout while the site is read-only", async () => {
    signIn("registered");
    readOnly.value = true;
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("credit-pack-buy")).toBeTruthy());
    const here = window.location.href;
    fireEvent.click(screen.getByTestId("credit-pack-buy"));
    fireEvent.click(screen.getByTestId("pricing-join"));
    // Buying is going to the checkout page: this page asks the server for nothing.
    expect(window.location.href).toBe(here);
  });

  it("with several packs, shows the cheapest per Hy in the comparison and every pack in the details, each buying its own price", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    const big = { ...pack, id: "prod_big", metadata: { overhype_credit_pack: "true", overhype_credits: "100" }, prices: [{ id: "price_big", unit_amount: 1199, currency: "usd", recurring: null }] };
    routes["/api/stripe/plans"] = { body: { plans: [membership(), pack, big] } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$11.99"));
    const others = screen.getByTestId("pricing-other-packs");
    expect(others.textContent).toContain("10 Hy, $2.99");
    expect(others.textContent).toContain("100 Hy, $11.99");
    fireEvent.click(within(others).getAllByTestId("credit-pack-buy-other")[0]);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("price")).toBe("price_pack"));
    expect(window.location.pathname).toBe("/checkout");
    window.history.replaceState(null, "", "/");
  });

  it("with one pack, lists no other packs", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$2.99"));
    expect(screen.queryByTestId("pricing-other-packs")).toBeNull();
  });

  it("puts the pack offer at #credits, where the out-of-credits link lands", async () => {
    render(<Pricing />);
    expect(document.getElementById("credits")).toBe(card("pack"));
  });
});

describe("Pricing — a catalogue that fails or is empty", () => {
  for (const [name, reply] of [
    ["a failed request", { status: 500 }],
    ["a request that never connects", { reject: true }],
    ["the route's own failure answer, 200 with no plans", { body: { plans: [] } }],
  ] as const) {
    it(`${name}: Free stays, the paid offers are unavailable with a retry, and nothing can be bought`, async () => {
      routes["/api/stripe/plans"] = reply;
      render(<Pricing />);
      await waitFor(() => expect(screen.getAllByTestId("pricing-retry")).toHaveLength(2));
      expect(card("free").textContent).toContain("$0");
      expect(screen.queryByTestId("credit-pack-buy")).toBeNull();
      expect(screen.queryByTestId("pricing-join")).toBeNull();
      expect(document.body.textContent).not.toMatch(/\$[1-9]/);
      routes["/api/stripe/plans"] = { body: { plans: [membership(), pack] } };
      fireEvent.click(screen.getAllByTestId("pricing-retry")[0]);
      await waitFor(() => expect(screen.getByTestId("credit-pack-buy")).toBeTruthy());
    });
  }

  it("a loaded catalogue with memberships and no pack says packs are not on sale", async () => {
    routes["/api/stripe/plans"] = { body: { plans: [membership()] } };
    render(<Pricing />);
    await waitFor(() => expect(card("pack").textContent).toContain("Not on sale right now."));
    expect(screen.getByTestId("pricing-join")).toBeTruthy();
  });
});

describe("Pricing — the signed-in account", () => {
  it("signed out: no account strip, and Free offers sign-up", async () => {
    render(<Pricing />);
    expect(screen.queryByTestId("pricing-account")).toBeNull();
    expect(screen.getByTestId("pricing-free-signup")).toBeTruthy();
  });

  it("a free account: its balance, Free, and Free marked as its current plan", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { pictures: [], credits: 3 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-account-credits").textContent).toBe("You have 3 Hy"));
    expect(screen.getByTestId("pricing-account-membership").textContent).toBe("Membership: Free");
    expect(screen.getByTestId("pricing-free-current")).toBeTruthy();
    expect(calls.some((c) => c.url === "/api/stripe/subscription")).toBe(false);
  });

  const legendaryCases: Array<[string, unknown, string]> = [
    ["monthly", { appSubscription: { plan: "monthly", cancelAtPeriodEnd: false }, subscription: null, isLifetime: false }, "Legendary · Monthly"],
    ["annual, where the lagging mirror still says monthly", { appSubscription: { plan: "annual" }, subscription: { items: { data: [{ price: { recurring: { interval: "month" } } }] } }, isLifetime: false }, "Legendary · Annual"],
    ["annual, cancelled at period end", { appSubscription: { plan: "annual", cancelAtPeriodEnd: true, currentPeriodEnd: "2027-01-01" }, subscription: null, isLifetime: false }, "Legendary · Annual"],
    ["lifetime", { appSubscription: null, subscription: null, isLifetime: true }, "Legendary"],
    ["admin-granted", { appSubscription: null, subscription: null, isLifetime: false }, "Legendary"],
  ];
  for (const [name, body, label] of legendaryCases) {
    it(`Legendary, ${name}: reads "${label}", offers Manage, and is not told Free is its plan`, async () => {
      signIn("legendary");
      routes["/api/member-pictures"] = { body: { credits: 12 } };
      routes["/api/stripe/subscription"] = { body };
      render(<Pricing />);
      await waitFor(() => expect(screen.getByTestId("pricing-account-membership").textContent).toBe(`Membership: ${label}`));
      expect(screen.getByTestId("pricing-manage-membership").textContent).toBe("Manage");
      expect(screen.queryByTestId("pricing-join")).toBeNull();
      expect(screen.queryByTestId("pricing-free-current")).toBeNull();
      // Their card says it is theirs, on either switch, and sells them nothing (W28, Issue #1566).
      for (const interval of ["month", "year"]) {
        fireEvent.click(screen.getByTestId(`pricing-interval-${interval}`));
        const legendary = screen.getByTestId("pricing-offer-legendary");
        expect(within(legendary).getByText("Your current plan")).toBeTruthy();
        expect(legendary.textContent).not.toMatch(/recommended|save \d+%/i);
      }
      expect(document.body.textContent).not.toMatch(/renew/i);
    });
  }

  it("a balance still loading is never shown as zero, and a failed read is not shown at all", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { pending: true };
    const { unmount } = render(<Pricing />);
    // Still loading: a spinner where the number goes, never a zero (async-ui-status.md).
    expect(screen.getByTestId("pricing-account-credits").textContent).toBe("You have ");
    expect(screen.getByTestId("pricing-account-credits").querySelector("svg.animate-spin")).not.toBeNull();
    unmount();
    routes["/api/member-pictures"] = { status: 500 };
    render(<Pricing />);
    await waitFor(() => expect(screen.queryByTestId("pricing-account-credits")).toBeNull());
    expect(screen.getByTestId("pricing-account-membership").textContent).toBe("Membership: Free");
  });

  it("a Legendary member whose subscription read is pending is never shown as Free", async () => {
    signIn("legendary");
    routes["/api/member-pictures"] = { body: { credits: 1 } };
    routes["/api/stripe/subscription"] = { pending: true };
    render(<Pricing />);
    expect(screen.getByTestId("pricing-account-membership").textContent).toBe("Membership: ");
    expect(screen.getByTestId("pricing-account-membership").querySelector("svg.animate-spin")).not.toBeNull();
  });
});

describe("Pricing — the return from a pack checkout", () => {
  it("confirms the purchase even when the catalogue fails, and the strip shows the confirmed balance", async () => {
    signIn("registered");
    search.value = "pack=success&session_id=cs_1";
    routes["/api/stripe/plans"] = { status: 500 };
    routes["/api/member-pictures"] = { body: { credits: 1 } };
    routes["/api/stripe/checkout/confirm"] = { body: { credits: 31, added: 30 } };
    render(<Pricing />);
    // B6: this purchase's Hy, beside an earlier balance of 1.
    await waitFor(() => expect(screen.getByTestId("credit-pack-confirmed").textContent).toBe("30 Hy added. You now have 31 Hy."));
    expect(screen.getByTestId("pricing-account-credits").textContent).toBe("You have 31 Hy");
  });

  it("a server that does not say what was added still confirms, without inventing a figure", async () => {
    signIn("registered");
    search.value = "pack=success&session_id=cs_1";
    routes["/api/member-pictures"] = { body: { credits: 1 } };
    routes["/api/stripe/checkout/confirm"] = { body: { credits: 11 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("credit-pack-confirmed").textContent).toBe("Your Hypium is in. You now have 11 Hy."));
  });

  it("a confirmed pack refreshes the shared credits read, so the header chip and the Credits card show it now (#1502)", async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    signIn("registered");
    search.value = "pack=success&session_id=cs_1";
    routes["/api/member-pictures"] = { body: { credits: 1 } };
    routes["/api/stripe/checkout/confirm"] = { body: { credits: 31 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("credit-pack-confirmed")).toBeTruthy());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["my-credits"] });
    invalidate.mockRestore();
  });
});

describe("Pricing — the copy", () => {
  it("leads with Keep Overhyping (Q3), says what an AI Image is and that the first is free, and drops the retired claims", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$2.99"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Keep Overhyping.");
    expect(screen.getByTestId("pricing-free-line").textContent).toMatch(/first one is free/);
    const text = document.body.textContent!;
    for (const retired of [/higher limits/i, /avatar/i, /AI picture/i]) expect(text).not.toMatch(retired);
    expect(text, "nobody signed in meets one, so it is no perk").not.toContain("CAPTCHA");
    // Advertised again since Q46 (Phase 17, increment 5): no ads, and the daily Overhype limit, stated from the enforced one.
    expect(text).toContain("No ads");
    expect(text).toContain("Save up to 200 Overhypes a day");
    expect(text).toContain("on your Overhypes and AI Images");
    expect(text).toContain("“Made with AI” always stays");
  });

  it("does not sell Fact of the Day as a Legendary perk: it is free to everyone who opts in (launch Phase 12, increment 2)", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$2.99"));
    expect(document.body.textContent!).not.toMatch(/Fact of the Day/i);
  });
});
