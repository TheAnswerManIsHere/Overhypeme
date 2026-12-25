/** The one place a Pricing or checkout address is written (docs/plans/PLAN_UPGRADE_RETURN.md). */
import { afterEach, describe, expect, it } from "vitest";
import { checkoutDestination, checkoutHref, placeToReturn, pricingHref, pricingHrefHere, pricingInsteadOf, returnFromHere, returnFromSearch } from "./pricingRoute";

const at = (address: string) => window.history.replaceState(null, "", address);
afterEach(() => at("/"));

describe("where a member comes back to", () => {
  it("keeps the path and the raw query, at every level", () => {
    const from = "/search?q=a%26b%3Dc%3F%23d";
    at(from);
    const pricing = pricingHrefHere();
    at(pricing);
    expect(returnFromHere()).toBe(from);
    const checkout = checkoutHref("price_1", "a-1", returnFromHere());
    expect(new URL(checkout, "http://x").searchParams.get("price")).toBe("price_1");
    expect(returnFromSearch(new URL(checkout, "http://x").search)).toBe(from);
    // Through a sign-in, which carries the whole checkout address as one value.
    const login = `/login?${new URLSearchParams({ from: checkout }).toString()}`;
    const carried = checkoutDestination(new URL(login, "http://x").searchParams.get("from"))!;
    expect(carried).toBe(checkout);
    expect(pricingInsteadOf(carried)).toBe(pricing);
  });

  it("from Pricing or checkout, keeps the page already carried, and lands on the pack when asked", () => {
    at("/pricing?from=%2Flibrary%3Ftab%3Doverhypes");
    expect(pricingHrefHere({ pack: true })).toBe("/pricing?from=%2Flibrary%3Ftab%3Doverhypes#credits");
    at("/pricing?pack=success&session_id=cs_1");
    expect(pricingHrefHere()).toBe("/pricing");
  });

  it.each(["/pricing", "/checkout?price=p", "/login", "/signup?from=%2F", "/sign-in/connect", "/forgot-password?continue=x", "/reset-password?token=abc", "/verify-email?token=abc", "/check-email", "/onboard"])(
    "%s is not a place to come back to", (address) => { expect(placeToReturn(address)).toBeNull(); });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "/a/..//evil.example", "javascript:alert(1)", "", null, 7])(
    "refuses %s", (value) => { expect(placeToReturn(value)).toBeNull(); });

  it("keeps a fragment that names a section, and drops any other: some carry one-use tokens", () => {
    expect(placeToReturn("/profile#membership")).toBe("/profile#membership");
    expect(placeToReturn("/help/hypium-and-membership#what-is-hypium")).toBe("/help/hypium-and-membership#what-is-hypium");
    expect(placeToReturn("/profile#t=abc")).toBe("/profile");
    expect(placeToReturn("/copyright/counter-notice#t=abc123")).toBe("/copyright/counter-notice");
    expect(placeToReturn("/invite#t=abc123")).toBe("/invite");
  });

  it("with nowhere to come back to, the address is the plain one", () => {
    expect(pricingHref(null)).toBe("/pricing");
    expect(checkoutHref("price_1", "a-1")).toBe("/checkout?price=price_1&attempt=a-1");
    expect(checkoutDestination("/library")).toBeNull();
    expect(checkoutDestination("/checkout-other")).toBeNull();
  });
});
