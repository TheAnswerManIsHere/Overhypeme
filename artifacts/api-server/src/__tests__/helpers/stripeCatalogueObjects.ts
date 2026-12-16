/**
 * Stripe catalogue objects for the catalogue's tests (Phase 17, Plan 2): a
 * product and a price as Stripe returns them, and the launch offers' product
 * metadata. One home, so a Stripe field the classification starts reading is
 * added once.
 */
import type Stripe from "stripe";

export const CATALOGUE_NOW = 1797300000;

export function product(id: string, name: string, metadata: Record<string, string>, extra: Partial<Stripe.Product> = {}): Stripe.Product {
  return {
    id, object: "product", active: true, created: CATALOGUE_NOW, default_price: null, description: null, images: [], livemode: false,
    marketing_features: [], metadata, name, package_dimensions: null, shippable: null, tax_code: null, type: "service",
    updated: CATALOGUE_NOW, url: null, unit_label: null, ...extra,
  } as unknown as Stripe.Product;
}

export function price(id: string, productId: string, amount: number, interval: "month" | "year" | null, extra: Partial<Stripe.Price> = {}): Stripe.Price {
  return {
    id, object: "price", active: true, billing_scheme: "per_unit", created: CATALOGUE_NOW, currency: "usd", custom_unit_amount: null,
    livemode: false, lookup_key: null, metadata: {}, nickname: null, product: productId,
    recurring: interval ? { interval, interval_count: 1, meter: null, trial_period_days: null, usage_type: "licensed" } : null,
    tax_behavior: "unspecified", tiers_mode: null, transform_quantity: null,
    type: interval ? "recurring" : "one_time", unit_amount: amount, unit_amount_decimal: String(amount), ...extra,
  } as unknown as Stripe.Price;
}

export const PACK_META = { overhype_credit_pack: "true", overhype_credits: "10" };
export const MEMBER_META = { overhype_membership: "true", overhype_credits_monthly: "20", overhype_credits_annual: "240" };
