/**
 * @purpose The checkout page's states (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2; Testing Plan, "Phase 2, page"): a visitor signs in first; an address without an attempt gets one; a new or open attempt hands out the form with our summary, the credit-loss line and Back to pricing; a paid attempt is confirmed and moves on to Profile or Pricing, never offered a second form; an outcome not yet known is checked again and offers nothing to pay; an expired one starts again on a new attempt; each refusal shows its own words. Stripe's form is stubbed.
 * @subsystem membership
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

const auth = vi.hoisted(() => ({ value: { isAuthenticated: true, user: { membershipTier: "registered" } as Record<string, unknown> | null, isLoading: false, role: "registered" } }));
type Line = { quantity: number; setQuantity: (q: number) => Promise<boolean> } | null;
const form = vi.hoisted(() => ({ props: null as null | { clientSecret: string; onTotal: (a: string | null) => void; onPaid: () => void; onLoadError: () => void; onLine?: (line: Line) => void } }));

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth.value }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/checkout/StripeCheckoutForm", () => ({
  preloadStripe: () => Promise.resolve(null),
  StripeCheckoutForm: (props: NonNullable<typeof form.props>) => {
    form.props = props;
    return <div data-testid="checkout-stripe-form">{props.clientSecret}</div>;
  },
}));

import Checkout, { RECHECK_MS } from "./Checkout";
import { READ_ONLY_CODE, READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyCopy";

type Reply = { status?: number; body?: unknown };
let routes: Record<string, Reply | Reply[]>;
let calls: Array<{ url: string; method: string; body?: unknown }>;

function reply(url: string): Reply {
  const r = routes[url];
  if (Array.isArray(r)) return r.length > 1 ? r.shift()! : r[0]!;
  return r ?? { status: 404 };
}

const ATTEMPT = "11111111-2222-4333-8444-555555555555";
const attemptUrl = (price: string, attempt = ATTEMPT) => `/api/stripe/checkout/attempt?price=${price}&attempt=${attempt}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function at(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  auth.value = { isAuthenticated: true, user: { membershipTier: "registered" }, isLoading: false, role: "registered" };
  form.props = null;
  calls = [];
  routes = { "/api/stripe/config": { body: { publishableKey: "pk_test_x" } } };
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const r = reply(url);
    const status = r.status ?? 200;
    return Promise.resolve({ ok: status < 400, status, json: async () => r.body ?? {} } as Response);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  at("/");
});

const MEMBERSHIP_SUMMARY = { kind: "membership", name: "Legendary", interval: "year", credits: 240 };
const PACK_SUMMARY = { kind: "pack", name: "Hypium pack", credits: 10, maxQuantity: 99 };
const starts = () => calls.filter((c) => c.method === "POST" && /\/(checkout|credit-pack\/checkout)$/.test(c.url));

describe("the checkout page", () => {
  it("sends a visitor to sign in, and back here afterwards", async () => {
    auth.value = { isAuthenticated: false, user: null, isLoading: false, role: "anonymous" };
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    render(<Checkout />);
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
    expect(decodeURIComponent(window.location.search)).toContain(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    expect(calls.some((c) => c.url.includes("/api/stripe/checkout"))).toBe(false);
  });

  it("sends a visitor at an address without an attempt to sign in, and writes no attempt over that (round 1, finding 4926034701)", async () => {
    auth.value = { isAuthenticated: false, user: null, isLoading: false, role: "anonymous" };
    at("/checkout?price=price_y");
    render(<Checkout />);
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
    // It stays at sign-in, and the return address is the purchase as it was asked for.
    await new Promise((r) => setTimeout(r, 50));
    expect(window.location.pathname).toBe("/login");
    expect(decodeURIComponent(window.location.search)).toContain("/checkout?price=price_y");
    expect(decodeURIComponent(window.location.search)).not.toContain("attempt=");
  });

  it("a visitor whose sign-in check finishes after the page opens is still sent to sign in", async () => {
    auth.value = { isAuthenticated: false, user: null, isLoading: true, role: "anonymous" };
    at("/checkout?price=price_y");
    const { rerender } = render(<Checkout />);
    auth.value = { isAuthenticated: false, user: null, isLoading: false, role: "anonymous" };
    rerender(<Checkout />);
    await waitFor(() => expect(window.location.pathname).toBe("/login"));
    expect(decodeURIComponent(window.location.search)).not.toContain("attempt=");
  });

  it("writes an attempt into an address opened without one", async () => {
    at("/checkout?price=price_y");
    routes[attemptUrl("price_y")] = { body: { state: "none", kind: "membership" } };
    render(<Checkout />);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("attempt")).toMatch(UUID));
    expect(new URLSearchParams(window.location.search).get("price")).toBe("price_y");
  });

  it("asks for something to buy when the address names no price", async () => {
    at("/checkout");
    render(<Checkout />);
    expect((await screen.findByTestId("checkout-no-price")).textContent).toContain("Pricing");
  });

  it("a new membership attempt: reads it, starts it on the membership route, and shows our summary beside Stripe's form", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "none", kind: "membership" } };
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    expect((await screen.findByTestId("checkout-stripe-form")).textContent).toBe("cs_1_secret_a");
    expect(starts()).toEqual([{ url: "/api/stripe/checkout", method: "POST", body: { priceId: "price_y", clientRequestId: ATTEMPT } }]);
    expect(screen.getByTestId("checkout-summary-name").textContent).toBe("Legendary");
    expect(screen.getByTestId("checkout-summary-detail").textContent).toBe("240 Hy up front, billed yearly.");
    expect(screen.getByTestId("checkout-credits-note").textContent).toBe("Hypium is not refunded if you delete your account.");
    expect(screen.getByTestId("checkout-back").getAttribute("href")).toBe("/pricing");
    // The amount is Stripe's, read live from the form's session.
    act(() => form.props!.onTotal("$39.99"));
    expect(screen.getByTestId("checkout-summary-amount").textContent).toBe("$39.99 / year");
  });

  it("a pack attempt starts on the pack route and summarises the pack", async () => {
    at(`/checkout?price=price_pack&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_pack")] = { body: { state: "none", kind: "pack" } };
    routes["/api/stripe/credit-pack/checkout"] = { body: { state: "open", clientSecret: "cs_2_secret_b", sessionId: "cs_2", summary: PACK_SUMMARY } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    expect(starts().map((c) => c.url)).toEqual(["/api/stripe/credit-pack/checkout"]);
    expect(screen.getByTestId("checkout-summary-detail").textContent).toBe("10 Hy a pack, bought once. Hy never expire.");
    act(() => form.props!.onTotal("€2.79"));
    expect(screen.getByTestId("checkout-summary-amount").textContent).toBe("€2.79");
  });

  it("a pack's quantity: − and + ask Stripe, the line and total shown are Stripe's answer, held to the session's range (Phase 17, Plan 2, B6)", async () => {
    at(`/checkout?price=price_pack&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_pack")] = { body: { state: "none", kind: "pack" } };
    routes["/api/stripe/credit-pack/checkout"] = { body: { state: "open", clientSecret: "cs_2_secret_b", sessionId: "cs_2", summary: { ...PACK_SUMMARY, maxQuantity: 3 } } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    const less = () => screen.getByTestId("checkout-quantity-less") as HTMLButtonElement;
    const more = () => screen.getByTestId("checkout-quantity-more") as HTMLButtonElement;
    // Until Stripe's form has loaded, nothing can be asked for.
    expect([less().disabled, more().disabled]).toEqual([true, true]);
    const asked: number[] = [];
    let accept = true;
    const line = (quantity: number): Line => ({
      quantity,
      setQuantity: async (q) => {
        asked.push(q);
        if (accept) act(() => form.props!.onLine!(line(q)));
        return accept;
      },
    });
    act(() => form.props!.onLine!(line(1)));
    expect(screen.getByTestId("checkout-quantity-value").textContent).toBe("1");
    expect([less().disabled, more().disabled]).toEqual([true, false]);
    fireEvent.click(more());
    await waitFor(() => expect(screen.getByTestId("checkout-quantity-value").textContent).toBe("2"));
    fireEvent.click(more());
    await waitFor(() => expect(screen.getByTestId("checkout-quantity-value").textContent).toBe("3"));
    expect(screen.getByTestId("checkout-quantity-total").textContent).toBe("30 Hy (3 packs of 10). Up to 3 packs in one payment.");
    expect(more().disabled).toBe(true);
    act(() => form.props!.onTotal("$8.97"));
    expect(screen.getByTestId("checkout-summary-amount").textContent).toBe("$8.97");
    // Stripe refuses: the order stays as Stripe holds it, and says so.
    accept = false;
    fireEvent.click(less());
    await screen.findByTestId("checkout-quantity-failed");
    expect(screen.getByTestId("checkout-quantity-value").textContent).toBe("3");
    expect(asked).toEqual([2, 3, 2]);
  });

  it("a pack session opened before quantity existed shows no quantity control", async () => {
    at(`/checkout?price=price_pack&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_pack")] = { body: { state: "none", kind: "pack" } };
    routes["/api/stripe/credit-pack/checkout"] = { body: { state: "open", clientSecret: "cs_2_secret_b", sessionId: "cs_2", summary: { ...PACK_SUMMARY, maxQuantity: 1 } } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    expect(screen.queryByTestId("checkout-quantity")).toBeNull();
  });

  it("after paying in the form, confirms the purchase and moves on to Profile with today's return", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = [{ body: { state: "open", kind: "membership" } }, { body: { state: "completed", kind: "membership", sessionId: "cs_1" } }];
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    routes["/api/stripe/checkout/confirm"] = { body: { result: "granted" } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    act(() => form.props!.onPaid());
    await waitFor(() => expect(window.location.pathname).toBe("/profile"));
    expect(window.location.search).toBe("?checkout=success&session_id=cs_1");
    expect(calls.find((c) => c.url === "/api/stripe/checkout/confirm")?.body).toEqual({ sessionId: "cs_1" });
    expect(starts()).toHaveLength(1);
  });

  it("a paid attempt reopened is confirmed and never offered a second form; a pack moves on to Pricing", async () => {
    at(`/checkout?price=price_pack&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_pack")] = { body: { state: "completed", kind: "pack", sessionId: "cs_9" } };
    routes["/api/stripe/checkout/confirm"] = { body: { result: "already_recorded", credits: 12 } };
    render(<Checkout />);
    await waitFor(() => expect(window.location.pathname).toBe("/pricing"));
    expect(window.location.search).toBe("?pack=success&session_id=cs_9");
    expect(starts()).toHaveLength(0);
    expect(screen.queryByTestId("checkout-stripe-form")).toBeNull();
  });

  it("an outcome not yet known says so, offers nothing to pay, and checks again until it is known", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = [{ body: { state: "unknown", kind: "membership" } }, { body: { state: "unknown" } }, { body: { state: "completed", kind: "membership", sessionId: "cs_1" } }];
    routes["/api/stripe/checkout/confirm"] = { body: { result: "granted" } };
    render(<Checkout />);
    const notice = await screen.findByTestId("checkout-unknown");
    expect(notice.textContent).toContain("checking whether your payment went through");
    expect(notice.textContent).not.toMatch(/no charge|not charged/i);
    expect(screen.queryByTestId("checkout-stripe-form")).toBeNull();
    const reads = () => calls.filter((c) => c.url === attemptUrl("price_y")).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_MS + 10); });
    expect(reads()).toBe(2);
    expect(screen.getByTestId("checkout-unknown")).toBeTruthy();
    // Less often the longer it takes: the next check waits twice as long.
    await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_MS + 10); });
    expect(reads()).toBe(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_MS + 10); });
    await waitFor(() => expect(window.location.pathname).toBe("/profile"));
    expect(starts()).toHaveLength(0);
  });

  it("an unpaid attempt Stripe could not read comes back to its form, through the purchase start, once Stripe answers (round 1, finding 4926034684)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    // First read: Stripe unreachable. Then a re-check that also fails. Then the session reads open and unpaid.
    routes[attemptUrl("price_y")] = [{ body: { state: "unknown" } }, { status: 503, body: {} }, { body: { state: "open", kind: "membership" } }];
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    await screen.findByTestId("checkout-unknown");
    await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_MS + 10); });
    // A re-check that cannot read Stripe stays on checking: no failure, no "no charge" line.
    expect(screen.getByTestId("checkout-unknown")).toBeTruthy();
    expect(screen.queryByTestId("checkout-failed")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * RECHECK_MS + 10); });
    expect(await screen.findByTestId("checkout-stripe-form")).toBeTruthy();
    expect(starts()).toEqual([{ url: "/api/stripe/checkout", method: "POST", body: { priceId: "price_y", clientRequestId: ATTEMPT } }]);
  });

  it("after a payment is submitted, an attempt that still reads open is never offered a second form, however many re-checks", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = [{ body: { state: "open", kind: "membership" } }, { body: { state: "open", kind: "membership" } }];
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    act(() => form.props!.onPaid());
    await screen.findByTestId("checkout-unknown");
    await act(async () => { await vi.advanceTimersByTimeAsync(RECHECK_MS + 10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * RECHECK_MS + 10); });
    expect(screen.getByTestId("checkout-unknown")).toBeTruthy();
    expect(screen.queryByTestId("checkout-stripe-form")).toBeNull();
    expect(starts()).toHaveLength(1);
  });

  it("a payment Stripe has not settled when the buyer returns stays unknown rather than failing", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "completed", kind: "membership", sessionId: "cs_1" } };
    routes["/api/stripe/checkout/confirm"] = { status: 400, body: { error: "Checkout could not be confirmed yet" } };
    render(<Checkout />);
    expect(await screen.findByTestId("checkout-unknown")).toBeTruthy();
  });

  it("an expired attempt starts again on a new attempt", async () => {
    at(`/checkout?price=price_pack&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_pack")] = { body: { state: "expired", kind: "pack" } };
    render(<Checkout />);
    const expired = await screen.findByTestId("checkout-expired");
    expect(expired.textContent).toContain("nothing was charged");
    fireEvent.click(screen.getByTestId("checkout-start-again"));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("attempt")).not.toBe(ATTEMPT));
    expect(new URLSearchParams(window.location.search).get("attempt")).toMatch(UUID);
    expect(new URLSearchParams(window.location.search).get("price")).toBe("price_pack");
  });

  it("a buyer whose subscription can still bill is told they already have a membership, with Manage billing", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "none", kind: "membership" } };
    routes["/api/stripe/checkout"] = { status: 409, body: { error: "You already have a membership.", code: "membership_already_active" } };
    render(<Checkout />);
    expect((await screen.findByTestId("pricing-already-member")).textContent).toContain("You already have a membership.");
    expect(screen.getByTestId("pricing-already-member-manage")).toBeTruthy();
    expect(screen.queryByTestId("checkout-stripe-form")).toBeNull();
  });

  it.each([
    ["the tester gate", { status: 403, body: { error: "Buying is open to testers only right now.", code: "test_purchases_not_allowed" } }, "Buying is open to testers only right now."],
    ["the unverified-account refusal", { status: 403, body: { error: "Verify your email first.", code: "email_not_verified", memberMessage: "Verify your email address before buying." } }, "Verify your email address before buying."],
    ["a price not on sale", { status: 400, body: { error: "Invalid price: not a membership plan" } }, "Couldn't start the checkout. Try again."],
  ])("shows %s in its own words, and no form", async (_label, refusal, words) => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "none", kind: "membership" } };
    routes["/api/stripe/checkout"] = refusal;
    render(<Checkout />);
    expect((await screen.findByTestId("checkout-refused")).textContent).toBe(words);
    expect(screen.queryByTestId("checkout-stripe-form")).toBeNull();
  });

  it("shows the read-only pause in its own words", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "none", kind: "membership" } };
    routes["/api/stripe/checkout"] = { status: 503, body: { error: "read only", code: READ_ONLY_CODE } };
    render(<Checkout />);
    expect((await screen.findByTestId("checkout-refused")).textContent).toBe(READ_ONLY_REFUSED_FULL);
  });

  it("failing to load offers a retry, which reads the attempt again", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = [{ status: 500, body: {} }, { body: { state: "none", kind: "membership" } }];
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    // Walk item W29, Issue #1566: the sentence and the link never both say "Try again".
    expect((await screen.findByTestId("checkout-failed")).textContent).toBe("Checkout couldn't load. Reload checkout");
    fireEvent.click(screen.getByTestId("checkout-retry"));
    expect(await screen.findByTestId("checkout-stripe-form")).toBeTruthy();
  });

  it("Try again asks for the publishable key again after it failed, and the form loads (round 1, finding 4926034692)", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes["/api/stripe/config"] = [{ status: 200, body: { publishableKey: null } }, { body: { publishableKey: "pk_test_x" } }];
    routes[attemptUrl("price_y")] = { body: { state: "open", kind: "membership" } };
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    await screen.findByTestId("checkout-form-failed");
    fireEvent.click(screen.getByTestId("checkout-retry"));
    expect(await screen.findByTestId("checkout-stripe-form")).toBeTruthy();
    expect(calls.filter((c) => c.url === "/api/stripe/config")).toHaveLength(2);
    expect(new URLSearchParams(window.location.search).get("attempt")).toBe(ATTEMPT);
  });

  it("a form that cannot load says so and offers a retry", async () => {
    at(`/checkout?price=price_y&attempt=${ATTEMPT}`);
    routes[attemptUrl("price_y")] = { body: { state: "open", kind: "membership" } };
    routes["/api/stripe/checkout"] = { body: { state: "open", clientSecret: "cs_1_secret_a", sessionId: "cs_1", summary: MEMBERSHIP_SUMMARY } };
    render(<Checkout />);
    await screen.findByTestId("checkout-stripe-form");
    act(() => form.props!.onLoadError());
    expect((await screen.findByTestId("checkout-form-failed")).textContent).toContain("couldn't load");
  });
});
