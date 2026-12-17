import { describe, it, expect } from "vitest";
import {
  findAnnualPriceId,
  getAnnualSavingsPercent,
  type StripePlan,
  type StripePlanPrice,
} from "./subscriptionHelpers";

function price(overrides: Partial<StripePlanPrice> & { id: string; unit_amount: number }): StripePlanPrice {
  return { currency: "usd", recurring: null, ...overrides };
}

// Defaults to a membership-tagged product, since most fixtures here represent
// genuine Legendary plans; the non-membership regression tests override
// metadata explicitly.
function plan(overrides: Partial<StripePlan> & { id: string; name: string; prices: StripePlanPrice[] }): StripePlan {
  return { description: null, metadata: { overhype_membership: "true" }, ...overrides };
}

describe("findAnnualPriceId", () => {
  it("finds the annual price on the same product as the current price", () => {
    const plans = [
      plan({
        id: "prod_legendary",
        name: "Legendary",
        prices: [
          price({ id: "price_month", unit_amount: 399, recurring: { interval: "month", interval_count: 1 } }),
          price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
        ],
      }),
    ];

    expect(findAnnualPriceId(plans, "price_month")).toBe("price_year");
  });

  // Regression (Codex review, PR #258): the fallback path — used when the
  // subscriber's current price isn't in the synced plans list (stale sync) —
  // scanned every product for the first annual-recurring price with no
  // overhype_membership check, so it could offer switching to a
  // non-membership product's annual price (which switch-preview/switch-plan
  // then reject at the grant layer, but the offer itself is a broken-UX bug).
  it("ignores non-membership products in the fallback (current price not found) path", () => {
    const plans = [
      plan({
        id: "prod_render_credits",
        name: "Render Credits",
        metadata: {},
        prices: [
          price({ id: "price_credits_year", unit_amount: 1999, recurring: { interval: "year", interval_count: 1 } }),
        ],
      }),
      plan({
        id: "prod_legendary",
        name: "Legendary",
        prices: [
          price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
        ],
      }),
    ];

    // currentPriceId not present in either product's prices -> fallback path
    expect(findAnnualPriceId(plans, "price_not_in_catalog")).toBe("price_year");
  });

  it("returns null when no membership product has an annual price", () => {
    const plans = [
      plan({
        id: "prod_render_credits",
        name: "Render Credits",
        metadata: {},
        prices: [price({ id: "price_credits_year", unit_amount: 1999, recurring: { interval: "year", interval_count: 1 } })],
      }),
    ];

    expect(findAnnualPriceId(plans, "price_not_in_catalog")).toBeNull();
  });
});

describe("getAnnualSavingsPercent (Phase 17, Plan 2, B7: against what the member pays)", () => {
  const legendary = plan({
    id: "prod_legendary",
    name: "Legendary",
    prices: [
      price({ id: "price_month", unit_amount: 499, recurring: { interval: "month", interval_count: 1 } }),
      price({ id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } }),
    ],
  });
  const paying = (id: string, unit_amount: number) => ({ id, unit_amount, recurring: { interval: "month", interval_count: 1 } });

  it("twelve of the member's own monthly payments against the annual price the switch moves them to", () => {
    // $4.99 a month, $39.99 a year: 1 - 3999 / 5988 -> 33%.
    expect(getAnnualSavingsPercent([legendary], paying("price_month", 499))).toBe(33);
  });

  it("a member on an older monthly price is told their own saving, not the catalogue's", () => {
    // Paying $3.99 on a price no longer listed: 1 - 3999 / 4788 -> 16%.
    expect(getAnnualSavingsPercent([legendary], paying("price_old", 399))).toBe(16);
  });

  it("omitted when what they pay is unknown, when no annual price is on sale, or when nothing is saved", () => {
    expect(getAnnualSavingsPercent([legendary], null)).toBeNull();
    expect(getAnnualSavingsPercent([legendary], { id: "price_month" })).toBeNull();
    expect(getAnnualSavingsPercent([legendary], { id: "price_year", unit_amount: 3999, recurring: { interval: "year", interval_count: 1 } })).toBeNull();
    const monthlyOnly = plan({ id: "prod_legendary", name: "Legendary", prices: [price({ id: "price_month", unit_amount: 499, recurring: { interval: "month", interval_count: 1 } })] });
    expect(getAnnualSavingsPercent([monthlyOnly], paying("price_month", 499))).toBeNull();
    expect(getAnnualSavingsPercent([legendary], paying("price_cheap", 300))).toBeNull();
  });

  // Regression (Codex review, PR #258): a non-membership product is never the annual price.
  it("ignores non-membership products", () => {
    const credits = plan({
      id: "prod_render_credits",
      name: "Render Credits",
      metadata: {},
      prices: [price({ id: "price_credits_year", unit_amount: 600, recurring: { interval: "year", interval_count: 1 } })],
    });
    expect(getAnnualSavingsPercent([credits, legendary], paying("price_not_in_catalog", 499))).toBe(33);
  });
});
