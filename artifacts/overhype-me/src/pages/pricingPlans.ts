import { filterMembershipPlans, membershipCreditsOf, type StripePlan } from "@/lib/stripePlans";

export type { StripePlan, StripePlanPrice } from "@/lib/stripePlans";

export interface SelectedPlanPrices {
  monthlyPrice?: StripePlan["prices"][number];
  annualPrice?: StripePlan["prices"][number];
  /** Picture credits each period grants, when the membership product defines them (launch Phase 7, plan §5). */
  monthlyCredits?: number;
  annualCredits?: number;
}

/**
 * Classify Stripe's active prices into the two plan slots the pricing page
 * shows (lifetime is no longer sold: launch Phase 7, plan §5; a one-time
 * price is never offered, and the server refuses its checkout), by each PRICE's own `recurring` field — not by guessing from the
 * parent product's name or defaulting to only its first price. A single
 * Stripe product commonly carries multiple price points (e.g. one
 * "Legendary" product with monthly, annual, and one-time prices all attached
 * — the natural dashboard setup), so grouping by product would put the whole
 * product in one bucket and silently drop its other prices.
 *
 * Only prices belonging to a membership-tagged product are considered —
 * `/api/stripe/plans` returns every active product in the catalog (render
 * credits, merch, tips, ...), not just membership ones.
 */
export function selectPlanPrices(plans: StripePlan[]): SelectedPlanPrices {
  const membership = filterMembershipPlans(plans);
  const find = (interval: "month" | "year") => {
    for (const plan of membership) {
      const price = plan.prices.find(p => p.recurring?.interval === interval && (p.recurring.interval_count ?? 1) === 1);
      if (price) return { price, credits: membershipCreditsOf(plan, interval) };
    }
    return undefined;
  };
  const monthly = find("month");
  const annual = find("year");
  return {
    monthlyPrice: monthly?.price,
    annualPrice: annual?.price,
    monthlyCredits: monthly?.credits,
    annualCredits: annual?.credits,
  };
}
