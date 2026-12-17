/**
 * @purpose The sale gate (Phase 17, Plan 2, B4): before a new sale, the Stripe price about to be used — and its product — must classify as one of the approved launch offers, through the one classification; anything else is refused with "this offer is being updated", never sold at terms the definition does not name.
 * @subsystem payments
 *
 * Display and purchase are gated separately. Pricing lists only mirrored
 * prices that match (`stripeStorage.listProductsWithPrices`); the pack
 * checkout, the membership checkout, and the annual switch's preview and
 * commitment each run `offerOnSale` on the Stripe objects they already
 * retrieve. A stale page can briefly show an offer the checkout then refuses;
 * that is the intended failure. Fulfilment of anything already sold — a
 * renewal, an open checkout's payment, a refund — never reads this.
 */
import type Stripe from "stripe";
import { classifyPrice, type OfferKey } from "./definition";

/** The refusal every gated entry point answers: the code the client's failure copy names. */
export const OFFER_UPDATING = {
  error: "This offer is being updated. Refresh the page to see what's on sale. No charge was made.",
  code: "offer_updating",
} as const;

/** The product a retrieved price carries, when it was expanded and still exists. */
function productOf(price: Stripe.Price, product?: Stripe.Product | Stripe.DeletedProduct | null): Stripe.Product | null {
  const p = product ?? (typeof price.product === "object" ? price.product : null);
  if (!p || ("deleted" in p && p.deleted)) return null;
  return p as Stripe.Product;
}

/**
 * Which launch offer this price is, when it is one exactly as defined, among
 * the offers the caller sells; null refuses the sale. The product is the
 * price's expanded one unless given.
 */
export function offerOnSale(
  price: Stripe.Price,
  allowed: readonly OfferKey[],
  product?: Stripe.Product | Stripe.DeletedProduct | null,
): OfferKey | null {
  const c = classifyPrice(price, productOf(price, product));
  return c.kind === "match" && allowed.includes(c.offer) ? c.offer : null;
}
