/**
 * @purpose The pricing page's behaviour (#1447): every price, credit count and cost per Overhype comes from Stripe's catalogue; the Legendary button submits exactly the price its switch shows; a failed or empty catalogue is unavailable with a retry and enables no purchase; the account strip never shows a value it has not read; the membership label takes the application record over the Stripe mirror; the pack return confirms even when the catalogue fails; the dropped claims are gone.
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

const membership = (meta: Record<string, string> = { overhype_credits_monthly: "40", overhype_credits_annual: "400" }) => ({
  id: "prod_legendary", name: "Legendary", description: null, metadata: { overhype_membership: "true", ...meta },
  prices: [
    { id: "price_m", unit_amount: 399, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
    { id: "price_y", unit_amount: 2499, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
  ],
});
const pack = { id: "prod_pack", name: "Pack", description: null, metadata: { overhype_credit_pack: "true", overhype_credits: "30" }, prices: [{ id: "price_pack", unit_amount: 499, currency: "usd", recurring: null }] };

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
  it("shows the pack, annual by default, and monthly on the switch, each figure derived from Stripe", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$4.99"));
    expect(screen.getByTestId("pricing-offer-pack-per").textContent).toBe("17¢ per Overhype");
    expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$24.99/yr");
    expect(screen.getByTestId("pricing-offer-legendary-per").textContent).toBe("6¢ per Overhype");
    expect(within(card("legendary")).getByText("Save 48%")).toBeTruthy();
    expect(card("legendary").textContent).toContain("400 credits up front, billed yearly.");

    fireEvent.click(screen.getByTestId("pricing-interval-month"));
    expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$3.99/mo");
    expect(screen.getByTestId("pricing-offer-legendary-per").textContent).toBe("10¢ per Overhype");
    expect(card("legendary").textContent).toContain("40 credits every month.");
    expect(within(card("legendary")).queryByText(/Save/)).toBeNull();

    const dollars = new Set(document.body.textContent!.match(/\$\d+(\.\d\d)?/g));
    expect([...dollars].sort()).toEqual(["$0", "$3.99", "$4.99"].sort());
  });

  it("omits the cost per Overhype when Stripe carries no credit count", async () => {
    routes["/api/stripe/plans"] = { body: { plans: [membership({})] } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-legendary-price").textContent).toBe("$24.99/yr"));
    expect(screen.queryByTestId("pricing-offer-legendary-per")).toBeNull();
  });

  it("the Legendary button submits the price the switch shows, to the membership route; the pack goes to the pack route", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    fireEvent.click(screen.getByTestId("pricing-join"));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/stripe/checkout")?.body).toMatchObject({ priceId: "price_y" }));
    fireEvent.click(screen.getByTestId("pricing-interval-month"));
    await waitFor(() => expect(screen.getByTestId("pricing-join")).not.toHaveProperty("disabled", true));
    fireEvent.click(screen.getByTestId("pricing-join"));
    await waitFor(() => expect(calls.filter((c) => c.url === "/api/stripe/checkout").map((c) => (c.body as { priceId: string }).priceId)).toEqual(["price_y", "price_m"]));
    fireEvent.click(screen.getByTestId("credit-pack-buy"));
    await waitFor(() => expect(calls.find((c) => c.url === "/api/stripe/credit-pack/checkout")?.body).toMatchObject({ priceId: "price_pack" }));
    expect(calls.filter((c) => c.url === "/api/stripe/checkout").some((c) => (c.body as { priceId: string }).priceId === "price_pack")).toBe(false);
  });

  it("a buyer whose subscription can still bill is told they already have a membership, and Manage billing opens the portal in this tab (Phase 10, section D)", async () => {
    // The page still offers Legendary: the purchase is minutes old and our records lag; Stripe, asked by the server, refuses.
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    routes["/api/stripe/checkout"] = { status: 409, body: { error: "You already have a membership.", code: "membership_already_active" } };
    routes["/api/stripe/portal"] = { body: { url: "https://billing.stripe.test/session" } };
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, set href(v: string) { assign(v); } });
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    fireEvent.click(screen.getByTestId("pricing-join"));
    const notice = await screen.findByTestId("pricing-already-member");
    expect(notice.textContent).toContain("You already have a membership.");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByTestId("pricing-already-member-manage"));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://billing.stripe.test/session"));
    expect(calls.some((c) => c.url === "/api/stripe/portal")).toBe(true);
  });

  it("a buyer who is not an allowed tester sees the testers-only line on both purchases, and can try again (Issue #1604, Q17: 1)", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    const refusal = { status: 403, body: { error: "Buying is open to testers only right now.", code: "test_purchases_not_allowed" } };
    routes["/api/stripe/checkout"] = refusal;
    routes["/api/stripe/credit-pack/checkout"] = refusal;
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-join")).toBeTruthy());
    for (const [testId, url] of [["pricing-join", "/api/stripe/checkout"], ["credit-pack-buy", "/api/stripe/credit-pack/checkout"]] as const) {
      fireEvent.click(screen.getByTestId(testId));
      // The page's one checkout alert, above the offers.
      await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Buying is open to testers only right now."));
      await waitFor(() => expect(screen.getByTestId(testId)).not.toHaveProperty("disabled", true));
      fireEvent.click(screen.getByTestId(testId));
      await waitFor(() => expect(calls.filter((c) => c.url === url)).toHaveLength(2));
    }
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
    fireEvent.click(screen.getByTestId("credit-pack-buy"));
    fireEvent.click(screen.getByTestId("pricing-join"));
    expect(calls.some((c) => c.url.includes("checkout"))).toBe(false);
  });

  it("with several packs, shows the cheapest per Overhype in the comparison and every pack in the details, each buying its own price", async () => {
    signIn("registered");
    routes["/api/member-pictures"] = { body: { credits: 0 } };
    const big = { ...pack, id: "prod_big", metadata: { overhype_credit_pack: "true", overhype_credits: "100" }, prices: [{ id: "price_big", unit_amount: 1199, currency: "usd", recurring: null }] };
    routes["/api/stripe/plans"] = { body: { plans: [membership(), pack, big] } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$11.99"));
    const others = screen.getByTestId("pricing-other-packs");
    expect(others.textContent).toContain("30 credits, $4.99");
    expect(others.textContent).toContain("100 credits, $11.99");
    fireEvent.click(within(others).getAllByTestId("credit-pack-buy-other")[0]);
    await waitFor(() => expect(calls.find((c) => c.url === "/api/stripe/credit-pack/checkout")?.body).toMatchObject({ priceId: "price_pack" }));
  });

  it("with one pack, lists no other packs", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$4.99"));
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
    await waitFor(() => expect(screen.getByTestId("pricing-account-credits").textContent).toBe("You have 3 credits"));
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
    it(`Legendary, ${name}: reads "${label}", offers Manage membership, and is not told Free is its plan`, async () => {
      signIn("legendary");
      routes["/api/member-pictures"] = { body: { credits: 12 } };
      routes["/api/stripe/subscription"] = { body };
      render(<Pricing />);
      await waitFor(() => expect(screen.getByTestId("pricing-account-membership").textContent).toBe(`Membership: ${label}`));
      expect(screen.getByTestId("pricing-manage-membership")).toBeTruthy();
      expect(screen.queryByTestId("pricing-join")).toBeNull();
      expect(screen.queryByTestId("pricing-free-current")).toBeNull();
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
    routes["/api/stripe/checkout/confirm"] = { body: { credits: 31 } };
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("credit-pack-confirmed").textContent).toContain("You now have 31 credits."));
    expect(screen.getByTestId("pricing-account-credits").textContent).toBe("You have 31 credits");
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
  it("leads with Keep Overhyping (Q3), says what an Overhype is and that the first is free, and drops the retired claims", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$4.99"));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Keep Overhyping.");
    expect(screen.getByTestId("pricing-free-line").textContent).toMatch(/first one is free/);
    const text = document.body.textContent!;
    for (const retired of [/higher limits/i, /avatar/i, /AI picture/i]) expect(text).not.toMatch(retired);
    expect(text).toContain("No CAPTCHAs when you comment");
    // Advertised again since Q46 (Phase 17, increment 5): no ads, and the daily meme limit, stated from the enforced one.
    expect(text).toContain("No ads");
    expect(text).toContain("Save up to 200 memes a day");
    expect(text).toContain("on your memes and Overhypes");
    expect(text).toContain("“Made with AI” always stays");
  });

  it("does not sell Fact of the Day as a Legendary perk: it is free to everyone who opts in (launch Phase 12, increment 2)", async () => {
    render(<Pricing />);
    await waitFor(() => expect(screen.getByTestId("pricing-offer-pack-price").textContent).toBe("$4.99"));
    expect(document.body.textContent!).not.toMatch(/Fact of the Day/i);
  });
});
