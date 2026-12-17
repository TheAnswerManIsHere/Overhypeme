/**
 * @purpose The launch catalogue's values, in one place for the server and the site: the three offers Overhype.me sells (a Hypium pack, Legendary monthly, Legendary annual), each with its price and the Hy it grants.
 * @subsystem payments
 *
 * Launch Phase 17, Plan 2, B1 (`docs/plans/PLAN_PHASE17_HYPIUM_PRICES.md`): the
 * server's `stripeCatalogue/definition.ts` builds `LAUNCH_OFFERS`, the one test
 * of whether a Stripe price may be sold, from these values, and Pricing lists
 * only prices that test calls a match. Help's derived regions `legendary-hypium`
 * and `hypium-pack` (Issue #1943, `artifacts/overhype-me/scripts/doc-regions.ts`) read the same
 * values, so help's Hy amounts cannot drift from what Pricing sells.
 *
 * Values only: no Stripe, no database, so a build script can import it.
 */

export type LaunchOfferKey = "pack" | "monthly" | "annual";

export interface LaunchOfferValues {
  key: LaunchOfferKey;
  /** The offer in an admin's words. */
  label: string;
  /** The Stripe product's name a buyer sees. */
  productName: string;
  /** Minor units of `LAUNCH_CATALOGUE_CURRENCY`. */
  unitAmount: number;
  /** null: bought once. */
  interval: "month" | "year" | null;
  /** The Hy one unit of the offer grants: per pack, per paid month, or up front for the year. */
  hy: number;
}

/** Every offer is sold in this currency. */
export const LAUNCH_CATALOGUE_CURRENCY = "usd";

/** The approved launch catalogue (David, Q48: 1, 2026-12-12). */
export const LAUNCH_OFFER_VALUES: readonly LaunchOfferValues[] = Object.freeze([
  { key: "pack", label: "Hypium pack", productName: "Hypium pack", unitAmount: 299, interval: null, hy: 10 },
  { key: "monthly", label: "Legendary monthly", productName: "Legendary", unitAmount: 499, interval: "month", hy: 20 },
  { key: "annual", label: "Legendary annual", productName: "Legendary", unitAmount: 3999, interval: "year", hy: 240 },
] satisfies LaunchOfferValues[]);

export function launchOfferValues(key: LaunchOfferKey): LaunchOfferValues {
  return LAUNCH_OFFER_VALUES.find((o) => o.key === key)!;
}
