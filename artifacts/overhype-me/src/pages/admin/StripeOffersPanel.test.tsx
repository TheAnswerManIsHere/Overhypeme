/**
 * The Offers panel (launch Phase 17, Plan 2, increment 2a, B3; Admin/User UX
 * Impact): names the account and its mode in words, compares the account
 * selling now on opening, shows matches, missing, differs and extra, says an
 * unreadable account could not be read rather than reporting a difference,
 * and reports the app's copy of the catalogue. Apply (increment 2b, B5) says
 * what it will do before it asks for the account's name, and says what it
 * did, or where it stopped.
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
    expect(screen.getByText(/sells price_life\./)).toBeTruthy();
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

describe("StripeOffersPanel: Apply (increment 2b, B5)", () => {
  const matching: Comparison = { ...drifted, offers: drifted.offers.map((o) => ({ ...o, status: "matches" as const, matched: ref(`price_${o.offer}`, 1, null), differing: [] })), extras: [], paymentLinks: [], mirror: { inStep: true, behind: [] }, matchesDefinition: true };

  /** Compare answers `drifted` until an apply lands, then `matching`; apply answers `applyAnswer`. */
  function stubApply(applyAnswer: { status: number; body: unknown }) {
    let applied = false;
    const fn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/stripe/catalogue") return new Response(JSON.stringify({ targets: TARGETS, offers: OFFERS }), { status: 200 });
      if (url === "/api/admin/stripe/catalogue/apply") {
        applied = applyAnswer.status === 200;
        return new Response(JSON.stringify(applyAnswer.body), { status: applyAnswer.status });
      }
      const target = new URL(url, "http://x").searchParams.get("target")!;
      return new Response(JSON.stringify({ target: TARGETS.find((t) => t.target === target), comparison: applied ? matching : drifted }), { status: 200 });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  it("says what Apply will do, asks for the account's name exactly, posts only the target and that name, and shows what changed", async () => {
    const fetchFn = stubApply({ status: 200, body: { target: TARGETS[0], result: {
      status: "applied",
      changes: [{ kind: "price_created", id: "price_new_year", words: "Created Legendary annual at $39.99 a year (price_new_year) on \"Legendary\"." }, { kind: "product_archived", id: "prod_life", words: "Archived the product \"Overhype.me Legendary Lifetime\" (prod_life); its metadata is kept." }],
      mirror: { refreshed: ["prod_life", "price_new_year"], failed: [], after: { inStep: true, behind: [] } },
      leftForAPerson: [],
    } } });
    render(<StripeOffersPanel />);
    const section = await screen.findByTestId("stripe-offers-apply");
    expect(section.textContent).toContain("Create Legendary monthly");
    expect(section.textContent).toContain("Legendary annual");
    expect(section.textContent).toContain("price_m_old");
    expect(section.textContent).toContain("price_life");
    expect(section.textContent).toContain("plink_1");
    expect(section.textContent).toContain("never touches a subscription");
    expect(section.textContent).toContain("Refresh the app's copy");

    const button = screen.getByTestId("stripe-offers-apply-button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/To apply, type/), { target: { value: "Live account" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/To apply, type/), { target: { value: "Production sandbox" } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);

    const outcome = await screen.findByTestId("stripe-offers-apply-outcome");
    expect(outcome.textContent).toContain("Applied to Production sandbox (test mode).");
    expect(outcome.textContent).toContain("Created Legendary annual");
    expect(outcome.textContent).toContain("It is now in step with Stripe.");
    const post = fetchFn.mock.calls.find((c) => c[0] === "/api/admin/stripe/catalogue/apply")!;
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ target: "test", confirm: "Production sandbox" });
    // The account is read afresh: it now matches, and there is nothing left to apply.
    expect(await screen.findByText(/sells exactly the approved offers/)).toBeTruthy();
    expect(screen.queryByTestId("stripe-offers-apply")).toBeNull();
  });

  it("the live account warns that real buyers are affected", async () => {
    stubApply({ status: 200, body: {} });
    render(<StripeOffersPanel />);
    await screen.findByTestId("stripe-offers-apply");
    fireEvent.click(screen.getByRole("tab", { name: "Live account (live mode)" }));
    expect((await screen.findByTestId("stripe-offers-apply-live")).textContent).toContain("real buyers");
    expect(screen.getByText(/not selling from this account now/)).toBeTruthy();
  });

  it("an apply that stopped part-way says where, what it did, and that pressing again is safe", async () => {
    stubApply({ status: 200, body: { target: TARGETS[0], result: { status: "failed", step: "archive price_m_old", reason: "Stripe did not answer.", changes: [{ kind: "price_created", id: "price_new_year", words: "Created Legendary annual." }], mirror: null, after: null } } });
    render(<StripeOffersPanel />);
    await screen.findByTestId("stripe-offers-apply");
    fireEvent.change(screen.getByLabelText(/To apply, type/), { target: { value: "Production sandbox" } });
    fireEvent.click(screen.getByTestId("stripe-offers-apply-button"));
    const outcome = await screen.findByTestId("stripe-offers-apply-outcome");
    expect(outcome.textContent).toContain("Apply stopped part-way, while trying to archive price_m_old: Stripe did not answer.");
    expect(outcome.textContent).toContain("What it did before stopping:");
    expect(outcome.textContent).toContain("It is safe to press Apply again");
  });

  it("a refused apply shows the server's reason", async () => {
    stubApply({ status: 409, body: { error: "An apply to this account is already running. Wait for it, then compare again.", code: "apply_running" } });
    render(<StripeOffersPanel />);
    await screen.findByTestId("stripe-offers-apply");
    fireEvent.change(screen.getByLabelText(/To apply, type/), { target: { value: "Production sandbox" } });
    fireEvent.click(screen.getByTestId("stripe-offers-apply-button"));
    expect((await screen.findByTestId("stripe-offers-apply-outcome")).textContent).toContain("already running");
  });

  it("an account that matches, with its copy in step, offers nothing to apply", async () => {
    stubFetch({ test: matching });
    render(<StripeOffersPanel />);
    await screen.findByText(/sells exactly the approved offers/);
    expect(screen.queryByTestId("stripe-offers-apply")).toBeNull();
  });
});
