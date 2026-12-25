import { describe, it, expect } from "vitest";
import { packMultipleWords, pricingOffers, selectPlanPrices, type StripePlan, type StripePlanPrice } from "./pricingPlans";

function price(overrides: Partial<StripePlanPrice> & { id: string; unit_amount: number }): StripePlanPrice {
  return { currency: "usd", recurring: null, ...overrides };
}

// Defaults to a membership-tagged product, since most fixtures in this file
// represent genuine Legendary plans; the non-membership regression test
// overrides metadata explicitly.
function plan(overrides: Partial<StripePlan> & { id: string; name: string; prices: StripePlanPrice[] }): StripePlan {
  return { description: null, metadata: { overhype_membership: "true" }, ...overrides };
}

describe("selectPlanPrices", () => {
  it("finds monthly and annual prices when each is its own Stripe product, and never offers lifetime (Phase 7)", () => {
    const plans = [
      plan({ id: "prod_month", name: "Legendary Monthly", prices: [price({ id: "price_month", unit_amount: 399, recurring: { interval: "month", interval_count: 1 } })] }),
      plan({ id: "prod_year", name: "Legendary Annual", prices: [price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } })] }),
      plan({ id: "prod_life", name: "Legendary for Life", prices: [price({ id: "price_life", unit_amount: 9900 })] }),
    ];

    const result = selectPlanPrices(plans);

    expect(result.monthlyPrice?.id).toBe("price_month");
    expect(result.annualPrice?.id).toBe("price_year");
    expect(result).not.toHaveProperty("lifetimePrice");
  });

  // Regression: David saw only the "Forever" one-time option on the pricing
  // page even though monthly and annual prices existed in Stripe. Root cause
  // was classifying by the parent PRODUCT's name/first-price rather than by
  // each PRICE's own `recurring` field — so a single Stripe product carrying
  // all three price points (the natural "one product, several price options"
  // dashboard setup) collapsed onto a single plan slot and silently dropped
  // its siblings.
  it("finds both recurring prices when one Stripe product also carries a one-time price", () => {
    const plans = [
      plan({
        id: "prod_legendary",
        name: "Legendary",
        prices: [
          price({ id: "price_month", unit_amount: 399, recurring: { interval: "month", interval_count: 1 } }),
          price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
          price({ id: "price_life", unit_amount: 9900 }),
        ],
      }),
    ];

    const result = selectPlanPrices(plans);

    expect(result.monthlyPrice?.id).toBe("price_month");
    expect(result.annualPrice?.id).toBe("price_year");
    expect(result).not.toHaveProperty("lifetimePrice");
  });

  it("does not let a product name containing 'forever' swallow its own recurring prices", () => {
    const plans = [
      plan({
        id: "prod_legendary",
        name: "Legendary Forever",
        prices: [
          price({ id: "price_month", unit_amount: 399, recurring: { interval: "month", interval_count: 1 } }),
          price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
          price({ id: "price_life", unit_amount: 9900 }),
        ],
      }),
    ];

    const result = selectPlanPrices(plans);

    expect(result.monthlyPrice?.id).toBe("price_month");
    expect(result.annualPrice?.id).toBe("price_year");
    expect(result).not.toHaveProperty("lifetimePrice");
  });

  // Regression (Codex review, PR #255): /api/stripe/plans returns every
  // active Stripe product, not just membership ones — checkout enforces the
  // `overhype_membership` metadata allowlist (see membershipPricing.ts) but
  // this page didn't, so a non-membership product (render credits, merch,
  // tips) with a recurring or one-time price could get advertised here as a
  // Legendary plan and then get rejected at checkout with "Invalid price:
  // not a membership plan".
  it("ignores prices from products not tagged as membership products", () => {
    const plans = [
      plan({
        id: "prod_legendary",
        name: "Legendary",
        metadata: { overhype_membership: "true" },
        prices: [price({ id: "price_life", unit_amount: 9900 })],
      }),
      plan({
        id: "prod_render_credits",
        name: "Render Credits",
        metadata: {},
        prices: [
          price({ id: "price_credits_month", unit_amount: 199, recurring: { interval: "month", interval_count: 1 } }),
          price({ id: "price_credits_year", unit_amount: 1999, recurring: { interval: "year", interval_count: 1 } }),
        ],
      }),
    ];

    const result = selectPlanPrices(plans);

    expect(result).not.toHaveProperty("lifetimePrice");
    expect(result.monthlyPrice).toBeUndefined();
    expect(result.annualPrice).toBeUndefined();
  });

  it("reads each plan's picture credits from its membership product, and none when undefined or not a whole number (Phase 7, increment 5)", () => {
    const recurring = [
      price({ id: "price_month", unit_amount: 499, recurring: { interval: "month", interval_count: 1 } }),
      price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
    ];
    const withCredits = selectPlanPrices([plan({
      id: "prod_legendary", name: "Legendary", prices: recurring,
      metadata: { overhype_membership: "true", overhype_credits_monthly: "20", overhype_credits_annual: "240" },
    })]);
    expect([withCredits.monthlyCredits, withCredits.annualCredits]).toEqual([20, 240]);
    const without = selectPlanPrices([plan({
      id: "prod_legendary", name: "Legendary", prices: recurring,
      metadata: { overhype_membership: "true", overhype_credits_monthly: "4.5" },
    })]);
    expect([without.monthlyCredits, without.annualCredits]).toEqual([undefined, undefined]);
  });
});

describe("pricingOffers (#1447)", () => {
  const packPlan = (id: string, credits: string, cents: number): StripePlan =>
    plan({ id, name: id, metadata: { overhype_credit_pack: "true", overhype_credits: credits }, prices: [price({ id: `price_${id}`, unit_amount: cents })] });

  it("shows the pack cheapest per AI Image, and keeps every pack", () => {
    const offers = pricingOffers([packPlan("small", "10", 299), packPlan("big", "100", 1999)]);
    expect(offers.pack?.priceId).toBe("price_big");
    expect(offers.packs.map((p) => p.priceId)).toEqual(["price_small", "price_big"]);
  });

  it("claims an annual saving only when annual costs less than twelve months", () => {
    const both = (m: number, y: number) => pricingOffers([plan({ id: "p", name: "L", prices: [
      price({ id: "m", unit_amount: m, recurring: { interval: "month", interval_count: 1 } }),
      price({ id: "y", unit_amount: y, recurring: { interval: "year", interval_count: 1 } }),
    ] })]);
    expect(both(500, 3500).annualSavingsPct).toBe(42);
    expect(both(500, 6000)).not.toHaveProperty("annualSavingsPct");
    expect(both(500, 7000)).not.toHaveProperty("annualSavingsPct");
  });

  it("carries no cost per AI Image for an offer without a credit count, and invents no offer", () => {
    const offers = pricingOffers([plan({ id: "p", name: "L", prices: [price({ id: "m", unit_amount: 399, recurring: { interval: "month", interval_count: 1 } })] })]);
    expect(offers.monthly).toEqual({ priceId: "m", unitAmount: 399 });
    expect(offers.annual).toBeUndefined();
    expect(offers.pack).toBeUndefined();
    expect(pricingOffers([])).toEqual({ packs: [] });
  });

  // Phase 17, Plan 2, B7: savings computed from the catalogue, whole percent, none when nothing is saved.
  const launch = (monthly: number, annual: number, packCents = 299) => pricingOffers([
    plan({ id: "l", name: "L", metadata: { overhype_membership: "true", overhype_credits_monthly: "20", overhype_credits_annual: "240" }, prices: [
      price({ id: "m", unit_amount: monthly, recurring: { interval: "month", interval_count: 1 } }),
      price({ id: "y", unit_amount: annual, recurring: { interval: "year", interval_count: 1 } }),
    ] }),
    packPlan("pack", "10", packCents),
  ]);

  it("at the launch values: monthly saves 17% on its Hy versus two packs, annual 33% versus twelve monthly payments", () => {
    const offers = launch(499, 3999);
    expect([offers.monthlySavingsPct, offers.annualSavingsPct, offers.monthlyPacks]).toEqual([17, 33, 2]);
  });

  it("claims no monthly saving where packs cost the same or less", () => {
    expect(launch(598, 3999)).not.toHaveProperty("monthlySavingsPct");
    expect(launch(700, 3999)).not.toHaveProperty("monthlySavingsPct");
  });

  it("names the pack multiple in words", () => {
    expect([packMultipleWords(1), packMultipleWords(2), packMultipleWords(3)]).toEqual(["as much as a pack", "twice a pack", "3 times a pack"]);
  });
});
