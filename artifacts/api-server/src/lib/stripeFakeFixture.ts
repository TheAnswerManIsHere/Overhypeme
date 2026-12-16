/**
 * The fake Stripe account's catalog (#566, plan decision 11).
 *
 * Small and fixed, and since Launch Phase 17, Plan 2, increment 2b (B8) it is
 * the approved launch catalogue (`stripeCatalogue/definition.ts`), so a
 * comparison of the fake account matches and the sale gate sells from it: a
 * "Legendary" product carrying the monthly and annual offers, its default the
 * monthly price, and a "Hypium pack" product carrying the pack. Amounts, names
 * and Hy are read from `LAUNCH_OFFERS`, never retyped. It is the fake account's
 * truth, never production's, and nothing here is written anywhere but a
 * fake-owned database.
 *
 * Typed as Stripe's own `Product` and `Price`, so the fixture cannot drift from
 * the shape the sync library persists and the app reads.
 */
import type Stripe from "stripe";
import { MEMBERSHIP_PRODUCT_METADATA_KEY } from "./membershipPricing.js";
import { CREDIT_PACK_METADATA_KEY } from "./credits/pack.js";
import { offerOf } from "./stripeCatalogue/definition.js";

export const FAKE_ACCOUNT_ID = "acct_fake_double";

/** 2026-01-01T00:00:00Z — fixed, so a re-run produces identical rows. */
const CREATED = 1767225600;

const monthly = offerOf("monthly");
const annual = offerOf("annual");
const pack = offerOf("pack");

function fixtureProduct(id: string, name: string, defaultPrice: string, description: string, metadata: Record<string, string>): Stripe.Product {
  return {
    id,
    object: "product",
    active: true,
    created: CREATED,
    default_price: defaultPrice,
    description,
    images: [],
    livemode: false,
    marketing_features: [],
    metadata,
    name,
    package_dimensions: null,
    shippable: null,
    tax_code: null,
    type: "service",
    updated: CREATED,
    url: null,
  };
}

const product = fixtureProduct("prod_fake_legendary", monthly.productName, "price_fake_legendary_monthly",
  "Fake Legendary membership — fixture data from the fake Stripe driver.", {
    [MEMBERSHIP_PRODUCT_METADATA_KEY]: "true",
    [monthly.hyKey]: String(monthly.hy),
    [annual.hyKey]: String(annual.hy),
  });

const packProduct = fixtureProduct("prod_fake_hypium_pack", pack.productName, "price_fake_hypium_pack",
  "Fake Hypium pack — fixture data from the fake Stripe driver.", {
    [CREDIT_PACK_METADATA_KEY]: "true",
    [pack.hyKey]: String(pack.hy),
  });

function price(
  id: string,
  unitAmount: number,
  recurring: { interval: Stripe.Price.Recurring.Interval } | null,
  productId: string = product.id,
): Stripe.Price {
  return {
    id,
    object: "price",
    active: true,
    billing_scheme: "per_unit",
    created: CREATED,
    currency: "usd",
    custom_unit_amount: null,
    livemode: false,
    lookup_key: null,
    metadata: {},
    nickname: null,
    product: productId,
    recurring: recurring
      ? { interval: recurring.interval, interval_count: 1, meter: null, trial_period_days: null, usage_type: "licensed" }
      : null,
    tax_behavior: "unspecified",
    tiers_mode: null,
    transform_quantity: null,
    type: recurring ? "recurring" : "one_time",
    unit_amount: unitAmount,
    // The SDK (22.x) parses this field into a Stripe.Decimal; the fake keeps the
    // wire string, which is what that type serialises to. Nothing in the app reads it.
    unit_amount_decimal: String(unitAmount) as unknown as Stripe.Decimal,
  };
}

export const FAKE_PRODUCTS: readonly Stripe.Product[] = [product, packProduct];

export const FAKE_PRICES: readonly Stripe.Price[] = [
  price("price_fake_legendary_monthly", monthly.unitAmount, { interval: "month" }),
  price("price_fake_legendary_annual", annual.unitAmount, { interval: "year" }),
  price("price_fake_hypium_pack", pack.unitAmount, null, packProduct.id),
];
