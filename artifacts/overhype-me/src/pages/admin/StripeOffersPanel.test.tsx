/**
 * The Offers panel (launch Phase 17, Plan 2, increment 2a, B3; Admin/User UX
 * Impact): names the account and its mode in words, compares the account
 * selling now on opening, shows matches, missing, differs and extra, says an
 * unreadable account could not be read rather than reporting a difference,
 * and reports the app's copy of the catalogue.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StripeOffersPanel, type Comparison, type Target } from "./StripeOffersPanel";

afterEach(() => vi.unstubAllGlobals());

const OFFERS = [
  { key: "pack", label: "Hypium pack", unitAmount: 299, interval: null, hy: 10 },
  { key: "monthly", label: "Legendary monthly", unitAmount: 499, interval: "month", hy: 20 },
  { key: "annual", label: "Legendary annual", unitAmount: 3999, interval: "year", hy: 240 },
];
const TARGETS: Target[] = [
  { target: "test", label: "Production sandbox", mode: "test", active: true, accountId: "acct_sandbox" },
  { target: "live", label: "Live account", mode: "live", active: false, accountId: "acct_live" },
];
const ref = (priceId: string, unitAmount: number, interval: string | null, productName = "Legendary") => ({ priceId, productId: "prod_x", productName, unitAmount, currency: "usd", interval });

const drifted: Comparison = {
  readable: true,
  readAt: "2026-12-15T22:00:00Z",
  offers: [
    { offer: "pack", status: "matches", matched: ref("price_pack", 299, null, "Hypium pack"), differing: [] },
    { offer: "monthly", status: "differs", matched: null, differing: [{ ...ref("price_m_old", 399, "month"), fields: ["amount", "hy"] }] },
    { offer: "annual", status: "missing", matched: null, differing: [] },
  ],
  extras: [{ ...ref("price_life", 9900, null, "Overhype.me Legendary Lifetime"), reason: "not_an_offer" }],
  products: [],
  paymentLinks: [{ id: "plink_1", url: "https://buy.stripe.com/x", priceIds: ["price_life"] }],
  wording: [],
  mirror: { inStep: false, behind: [{ priceId: "price_m_old", stripe: "not sellable", mirror: "differs from monthly (amount)" }] },
  matchesDefinition: false,
};

let targetsNow: Target[] | null = null;
afterEach(() => { targetsNow = null; });

function stubFetch(compare: Record<string, Comparison | "fail">) {
  const fn = vi.fn(async (url: string) => {
    if (url === "/api/admin/stripe/catalogue") return new Response(JSON.stringify({ targets: TARGETS, offers: OFFERS }), { status: 200 });
    const target = new URL(url, "http://x").searchParams.get("target")!;
    const answer = compare[target];
    if (answer === "fail") return new Response(JSON.stringify({ error: "The comparison could not be made" }), { status: 500 });
    const info = (targetsNow ?? TARGETS).find((t) => t.target === target);
    return new Response(JSON.stringify({ target: info, comparison: answer }), { status: 200 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("StripeOffersPanel", () => {
  it("compares the account selling now on opening, naming it and its mode, and shows each offer's standing", async () => {
    const fetchFn = stubFetch({ test: drifted });
    const onActive = vi.fn();
    render(<StripeOffersPanel onActiveComparison={onActive} />);
    expect(await screen.findByText("Production sandbox (test mode) does not match the approved offers yet.", { exact: false })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Production sandbox (test mode) · selling now" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Live account (live mode)" })).toBeTruthy();
    expect(within(screen.getByTestId("stripe-offer-pack")).getByText(/Hypium pack: matches/)).toBeTruthy();
    expect(within(screen.getByTestId("stripe-offer-monthly")).getByText(/differs in: amount, Hypium granted/)).toBeTruthy();
    expect(within(screen.getByTestId("stripe-offer-annual")).getByText(/Legendary annual: missing/)).toBeTruthy();
    expect(screen.getByText(/not one of the launch offers/)).toBeTruthy();
    expect(screen.getByText(/plink_1/)).toBeTruthy();
    expect(within(screen.getByTestId("stripe-offers-mirror")).getByText(/the app's copy says differs from monthly/)).toBeTruthy();
    expect(onActive).toHaveBeenCalledWith(false);
    // Only the account selling now is read on opening.
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual(["/api/admin/stripe/catalogue", "/api/admin/stripe/catalogue/compare?target=test"]);
  });

  it("an account Stripe could not read says so, and is never reported as a difference", async () => {
    stubFetch({ test: drifted, live: { readable: false, readAt: "2026-12-15T22:00:00Z", reason: "Stripe did not answer." } });
    render(<StripeOffersPanel />);
    await screen.findByTestId("stripe-offers-verdict");
    fireEvent.click(screen.getByRole("tab", { name: "Live account (live mode)" }));
    const unreadable = await screen.findByTestId("stripe-offers-unreadable");
    expect(unreadable.textContent).toContain("Stripe could not be read for Live account (live mode).");
    expect(unreadable.textContent).toContain("This is not a difference");
    expect(screen.queryByTestId("stripe-offers-verdict")).toBeNull();
  });

  it("an account that matches says so; a comparison that failed shows its error", async () => {
    const matching: Comparison = { ...drifted, offers: drifted.offers.map((o) => ({ ...o, status: "matches" as const, differing: [] })), extras: [], paymentLinks: [], mirror: { inStep: true, behind: [] }, matchesDefinition: true };
    stubFetch({ test: matching, live: "fail" });
    const onActive = vi.fn();
    render(<StripeOffersPanel onActiveComparison={onActive} />);
    expect(await screen.findByText(/sells exactly the approved offers/)).toBeTruthy();
    expect(within(screen.getByTestId("stripe-offers-mirror")).getByText("In step with Stripe.")).toBeTruthy();
    expect(onActive).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("tab", { name: "Live account (live mode)" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The comparison could not be made"));
  });

  it("the active verdict ticks only when the mirror was read and agrees, and 'selling now' follows the server's answer", async () => {
    const matchingNoMirror: Comparison = { ...drifted, offers: drifted.offers.map((o) => ({ ...o, status: "matches" as const, differing: [] })), extras: [], paymentLinks: [], mirror: null, matchesDefinition: true };
    // The app switched to live since the accounts were listed: the compare route says so.
    targetsNow = [{ ...TARGETS[0]!, active: false }, { ...TARGETS[1]!, active: true }];
    stubFetch({ test: matchingNoMirror, live: { ...matchingNoMirror, mirror: { inStep: true, behind: [] } } });
    const onActive = vi.fn();
    render(<StripeOffersPanel onActiveComparison={onActive} />);
    await screen.findByTestId("stripe-offers-verdict");
    // Sandbox is no longer selling: its answer neither ticks nor un-ticks the row, and it loses the label.
    expect(onActive).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: "Production sandbox (test mode)" })).toBeTruthy();
    // Nothing says live is selling until live itself is read.
    fireEvent.click(screen.getByRole("tab", { name: "Live account (live mode)" }));
    await waitFor(() => expect(onActive).toHaveBeenCalledWith(true));
    expect(screen.getByRole("tab", { name: "Live account (live mode) · selling now" })).toBeTruthy();
  });

  it("an answer that lands after the panel is gone (the mode changed) is dropped", async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/admin/stripe/catalogue") return new Response(JSON.stringify({ targets: TARGETS, offers: OFFERS }), { status: 200 });
      return new Promise<Response>((r) => { release = r; });
    }));
    const onActive = vi.fn();
    const { unmount } = render(<StripeOffersPanel onActiveComparison={onActive} />);
    await waitFor(() => expect(release).toBeTypeOf("function"));
    unmount();
    release(new Response(JSON.stringify({ target: TARGETS[0], comparison: { ...drifted, matchesDefinition: true, mirror: { inStep: true, behind: [] } } }), { status: 200 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(onActive).not.toHaveBeenCalled();
  });
});
