export interface StripePlanPrice {
  id: string;
  unit_amount: number;
  currency: string;
  recurring: { interval: string; interval_count?: number } | null;
}

export interface StripePlan {
  id: string;
  name: string;
  description: string | null;
  metadata: Record<string, string>;
  prices: StripePlanPrice[];
}

/**
 * Product-metadata key that marks a product as conferring Legendary
 * membership. Mirrors MEMBERSHIP_PRODUCT_METADATA_KEY in
 * artifacts/api-server/src/lib/membershipPricing.ts — duplicated here
 * because the frontend can't import backend code. `/stripe/checkout` and
 * `/stripe/subscription/switch-plan` enforce this same allowlist, so any
 * frontend surface that turns `/stripe/plans` into a selectable plan must
 * apply this same filter, or it can offer a plan the grant layer will
 * reject. This is the single frontend copy — every consumer imports it from
 * here rather than re-declaring it, so the pricing page and the subscription
 * switcher can't silently disagree about which products are memberships.
 */
export const MEMBERSHIP_PRODUCT_METADATA_KEY = "overhype_membership";

export function isMembershipProduct(plan: Pick<StripePlan, "metadata">): boolean {
  return plan.metadata?.[MEMBERSHIP_PRODUCT_METADATA_KEY] === "true";
}

export function filterMembershipPlans<T extends Pick<StripePlan, "metadata">>(plans: T[]): T[] {
  return plans.filter(isMembershipProduct);
}

/**
 * Product-metadata keys carrying a membership's picture credits per paid
 * month and per paid year (launch Phase 7, increment 5). Mirror
 * MEMBERSHIP_CREDITS_KEYS in artifacts/api-server/src/lib/credits/membership.ts;
 * the grant reads them from Stripe, so this only decides what the page says.
 */
export const MEMBERSHIP_CREDITS_KEYS = { month: "overhype_credits_monthly", year: "overhype_credits_annual" } as const;

export function membershipCreditsOf(plan: Pick<StripePlan, "metadata">, period: "month" | "year"): number | undefined {
  const raw = plan.metadata?.[MEMBERSHIP_CREDITS_KEYS[period]] ?? "";
  const n = /^\d+$/.test(raw) ? Number(raw) : 0;
  return n > 0 ? n : undefined;
}

/**
 * Product-metadata keys that make a product a credit pack (launch Phase 7,
 * increment 4). Mirror CREDIT_PACK_METADATA_KEY and CREDIT_PACK_CREDITS_KEY in
 * artifacts/api-server/src/lib/credits/pack.ts; `/stripe/credit-pack/checkout`
 * enforces the same rule, so this only decides what the page offers.
 */
export const CREDIT_PACK_METADATA_KEY = "overhype_credit_pack";
export const CREDIT_PACK_CREDITS_KEY = "overhype_credits";

export interface CreditPackOffer {
  priceId: string;
  credits: number;
  unitAmount: number;
}

/** The credit packs a plan list offers, one per one-time price of a pack product, fewest credits first. */
export function creditPackOffers(plans: StripePlan[]): CreditPackOffer[] {
  return plans
    .filter((p) => !isMembershipProduct(p) && p.metadata?.[CREDIT_PACK_METADATA_KEY] === "true" && /^\d+$/.test(p.metadata?.[CREDIT_PACK_CREDITS_KEY] ?? ""))
    .flatMap((p) => p.prices
      .filter((pr) => !pr.recurring && pr.unit_amount > 0)
      .map((pr) => ({ priceId: pr.id, credits: Number(p.metadata[CREDIT_PACK_CREDITS_KEY]), unitAmount: pr.unit_amount })))
    .filter((o) => o.credits > 0)
    .sort((a, b) => a.credits - b.credits);
}

/**
 * A saving as a whole percentage — what is paid against what it would
 * otherwise cost — or 0 when nothing is saved (Phase 17, Plan 2, B7: computed
 * from the catalogue, never typed). Pricing's badges and Profile's
 * switch-to-annual line share this one rule.
 */
export function savingPct(paid: number, against: number): number {
  if (!(against > 0) || !(paid >= 0)) return 0;
  const pct = Math.round((1 - paid / against) * 100);
  return pct > 0 ? pct : 0;
}
