/**
 * creditPackOffers — what the pricing page offers as a credit pack (launch
 * Phase 7, increment 4): a tagged, non-membership product's one-time prices,
 * with a whole credit count, fewest credits first. The server's checkout
 * enforces the same rule; this only decides what is shown.
 */
import { describe, it, expect } from "vitest";
import { creditPackOffers, type StripePlan } from "./stripePlans";

const plan = (id: string, metadata: Record<string, string>, prices: StripePlan["prices"]): StripePlan => ({ id, name: id, description: null, metadata, prices });
const once = (id: string, unit_amount: number) => ({ id, unit_amount, currency: "usd", recurring: null });

describe("creditPackOffers", () => {
  it("offers each tagged pack's one-time price, fewest credits first", () => {
    const offers = creditPackOffers([
      plan("big", { overhype_credit_pack: "true", overhype_credits: "100" }, [once("price_big", 1299)]),
      plan("small", { overhype_credit_pack: "true", overhype_credits: "30" }, [once("price_small", 499)]),
    ]);
    expect(offers).toEqual([
      { priceId: "price_small", credits: 30, unitAmount: 499 },
      { priceId: "price_big", credits: 100, unitAmount: 1299 },
    ]);
  });

  it("offers nothing for a membership product, an untagged one, a bad credit count, or a recurring price", () => {
    expect(creditPackOffers([
      plan("member", { overhype_membership: "true", overhype_credit_pack: "true", overhype_credits: "30" }, [once("p1", 499)]),
      plan("merch", {}, [once("p2", 499)]),
      plan("odd", { overhype_credit_pack: "true", overhype_credits: "3.5" }, [once("p3", 499)]),
      plan("sub", { overhype_credit_pack: "true", overhype_credits: "30" }, [{ id: "p4", unit_amount: 499, currency: "usd", recurring: { interval: "month" } }]),
    ])).toEqual([]);
  });
});
