/**
 * @purpose The launch catalogue as code: the three offers Overhype.me may sell (a Hypium pack, Legendary monthly, Legendary annual), and the one classification every reader uses to decide whether a Stripe price is one of them, differs from it, or is not an offer at all.
 * @subsystem payments
 *
 * Launch Phase 17, Plan 2, section B1 (`docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md`).
 * Stripe stays the source of the actual objects and of the terms frozen at a
 * sale; this file is the test of whether an offer **may be sold**. Nothing
 * that fulfils a purchase already made reads it.
 *
 * The definition is code, so no request can name a price, an amount or a
 * product: the admin comparison, the daily check and (from increment 2b) the
 * sale gate and the apply step all read `LAUNCH_OFFERS` and `classifyPrice`,
 * and nothing else decides what an offer is.
 */
import type Stripe from "stripe";
import { productGrantsMembership } from "../membershipPricing";
import { CREDIT_PACK_CREDITS_KEY, CREDIT_PACK_METADATA_KEY } from "../credits/pack";
import { MEMBERSHIP_CREDITS_KEYS } from "../credits/membership";

/** Every offer is sold in this currency; a price in another is never a match (B4). */
export const CATALOGUE_CURRENCY = "usd";

export type OfferKey = "pack" | "monthly" | "annual";
/** Which tag puts a product in the catalogue's reach. */
export type OfferTag = "pack" | "membership";

export interface OfferDefinition {
  key: OfferKey;
  /** The offer in an admin's words. */
  label: string;
  tag: OfferTag;
  /** The Stripe product's name a buyer sees. */
  productName: string;
  /** Minor units of `CATALOGUE_CURRENCY`. */
  unitAmount: number;
  /** null: bought once. */
  interval: "month" | "year" | null;
  /** The product metadata key carrying the Hy this offer grants, and its value. */
  hyKey: string;
  hy: number;
}

/** The approved launch catalogue (David, Q48: 1, 2026-12-12). */
export const LAUNCH_OFFERS: readonly OfferDefinition[] = Object.freeze([
  { key: "pack", label: "Hypium pack", tag: "pack", productName: "Hypium pack", unitAmount: 299, interval: null, hyKey: CREDIT_PACK_CREDITS_KEY, hy: 10 },
  { key: "monthly", label: "Legendary monthly", tag: "membership", productName: "Legendary", unitAmount: 499, interval: "month", hyKey: MEMBERSHIP_CREDITS_KEYS.month, hy: 20 },
  { key: "annual", label: "Legendary annual", tag: "membership", productName: "Legendary", unitAmount: 3999, interval: "year", hyKey: MEMBERSHIP_CREDITS_KEYS.year, hy: 240 },
] satisfies OfferDefinition[]);

export function offerOf(key: OfferKey): OfferDefinition {
  return LAUNCH_OFFERS.find((o) => o.key === key)!;
}

/** A field of a Stripe price or its product that an offer fixes. */
export type OfferField =
  | "amount"
  | "currency"
  | "billing"
  | "product_name"
  | "hy"
  | "price_archived"
  | "product_archived";

/** The fields in an admin's words, for the comparison and the daily check. */
export const OFFER_FIELD_WORDS: Record<OfferField, string> = {
  amount: "the amount",
  currency: "the currency",
  billing: "how it is billed (a quantity transform, tiers, a customer-chosen amount, or metered use)",
  product_name: "the product's name",
  hy: "the Hypium it grants",
  price_archived: "the price is archived",
  product_archived: "the product is archived",
};

export type Classification =
  /** Every field the offer fixes is as defined. */
  | { kind: "match"; offer: OfferKey }
  /** Tagged and shaped like this offer, but at least one fixed field is not as defined. */
  | { kind: "differs"; offer: OfferKey; fields: OfferField[] }
  /** Carries a catalogue tag but has no offer's shape (a one-time membership, a recurring pack, a weekly plan). */
  | { kind: "tagged_not_offer"; tag: OfferTag }
  /** No catalogue tag: not the catalogue's business, and never touched. */
  | { kind: "not_offer" };

/** The tag a product carries; membership wins, as it does at every grant (`packCreditsOf`). */
export function tagOf(product: Pick<Stripe.Product, "metadata"> | null | undefined): OfferTag | null {
  if (!product) return null;
  if (productGrantsMembership(product as Stripe.Product)) return "membership";
  return product.metadata?.[CREDIT_PACK_METADATA_KEY] === "true" ? "pack" : null;
}

/** Which offer's slot a tagged price falls in, by its shape alone. */
function slotOf(tag: OfferTag, price: Pick<Stripe.Price, "type" | "recurring">): OfferKey | null {
  if (tag === "pack") return price.type === "one_time" && !price.recurring ? "pack" : null;
  const r = price.recurring;
  if (price.type !== "recurring" || !r || r.interval_count !== 1) return null;
  return r.interval === "month" ? "monthly" : r.interval === "year" ? "annual" : null;
}

/** The parts of a price the classification reads; a mirror row must carry every one (B4). */
export type ClassifiablePrice = Pick<Stripe.Price,
  "active" | "currency" | "unit_amount" | "type" | "recurring" | "billing_scheme" | "transform_quantity" | "tiers_mode" | "custom_unit_amount"
>;
export type ClassifiableProduct = Pick<Stripe.Product, "active" | "name" | "metadata">;

/**
 * The one classification (B1): matches, differs (which fields), or not an
 * offer. Fails closed: a price must be ordinary per-unit billing with nothing
 * transformed to be a match, so a right nominal amount on a transformed
 * quantity is never one (B4).
 */
export function classifyPrice(price: ClassifiablePrice, product: ClassifiableProduct | null | undefined): Classification {
  const tag = tagOf(product);
  if (!tag || !product) return { kind: "not_offer" };
  const slot = slotOf(tag, price);
  if (!slot) return { kind: "tagged_not_offer", tag };
  const offer = offerOf(slot);
  const fields: OfferField[] = [];
  if (price.unit_amount !== offer.unitAmount) fields.push("amount");
  if ((price.currency ?? "").toLowerCase() !== CATALOGUE_CURRENCY) fields.push("currency");
  const usage = price.recurring?.usage_type;
  if (
    price.billing_scheme !== "per_unit" || price.transform_quantity != null || price.tiers_mode != null ||
    price.custom_unit_amount != null || (offer.interval !== null && usage !== "licensed")
  ) fields.push("billing");
  if (product.name !== offer.productName) fields.push("product_name");
  if ((product.metadata?.[offer.hyKey] ?? "") !== String(offer.hy)) fields.push("hy");
  if (!price.active) fields.push("price_archived");
  if (!product.active) fields.push("product_archived");
  return fields.length === 0 ? { kind: "match", offer: slot } : { kind: "differs", offer: slot, fields };
}

/** "$2.99", "$4.99 a month", "$39.99 a year": an offer's price in words. */
export function priceWords(o: Pick<OfferDefinition, "unitAmount" | "interval">): string {
  const amount = `$${(o.unitAmount / 100).toFixed(2)}`;
  return o.interval === "month" ? `${amount} a month` : o.interval === "year" ? `${amount} a year` : amount;
}
