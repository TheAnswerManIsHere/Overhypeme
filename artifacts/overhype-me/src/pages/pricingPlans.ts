import { creditPackOffers, filterMembershipPlans, membershipCreditsOf, savingPct, type StripePlan } from "@/lib/stripePlans";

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

/** One purchasable offer as the pricing page shows it, every figure taken from the catalogue. */
export interface PaidOffer {
  priceId: string;
  /** The charge, in cents. */
  unitAmount: number;
  /** The credits the charge buys; absent when Stripe carries no count for it. */
  credits?: number;
}

export interface PricingOffers {
  /** The pack shown in the comparison: the cheapest per Hy. */
  pack?: PaidOffer;
  /** Every pack on sale, fewest credits first. */
  packs: PaidOffer[];
  monthly?: PaidOffer;
  annual?: PaidOffer;
  /** Annual's saving against twelve monthly payments, as a whole percentage; absent unless it saves. */
  annualSavingsPct?: number;
  /** Monthly's saving on its included Hy against the same Hy bought as packs, as a whole percentage; absent unless it saves. */
  monthlySavingsPct?: number;
  /** How many packs' Hy one monthly payment includes, when it is a whole number of packs. */
  monthlyPacks?: number;
}


function offer(priceId: string, unitAmount: number, credits: number | undefined): PaidOffer {
  return credits && credits > 0 ? { priceId, unitAmount, credits } : { priceId, unitAmount };
}

/** What one Hy costs in an offer, for choosing the cheapest pack; never shown (B7). */
const perHy = (o: PaidOffer) => (o.credits ? o.unitAmount / o.credits : Infinity);

/**
 * The three offers of the pricing page (#1447), derived from Stripe's plan list
 * and nothing else: a figure the catalogue does not carry is absent, never
 * filled in.
 */
export function pricingOffers(plans: StripePlan[]): PricingOffers {
  const { monthlyPrice, annualPrice, monthlyCredits, annualCredits } = selectPlanPrices(plans);
  const packs = creditPackOffers(plans).map((o) => offer(o.priceId, o.unitAmount, o.credits));
  const pack = packs.reduce<PaidOffer | undefined>(
    (best, o) => (!best || perHy(o) < perHy(best) ? o : best),
    undefined,
  );
  const monthly = monthlyPrice ? offer(monthlyPrice.id, monthlyPrice.unit_amount, monthlyCredits) : undefined;
  const annual = annualPrice ? offer(annualPrice.id, annualPrice.unit_amount, annualCredits) : undefined;
  // Annual against twelve monthly payments; monthly's included Hy against the same Hy bought as the shown pack.
  const annualSavings = monthly && annual ? savingPct(annual.unitAmount, monthly.unitAmount * 12) : 0;
  const monthlySavings = monthly?.credits && pack?.credits ? savingPct(monthly.unitAmount, (pack.unitAmount * monthly.credits) / pack.credits) : 0;
  const packsInMonthly = monthly?.credits && pack?.credits ? monthly.credits / pack.credits : 0;
  return {
    pack, packs, monthly, annual,
    ...(annualSavings > 0 ? { annualSavingsPct: annualSavings } : {}),
    ...(monthlySavings > 0 ? { monthlySavingsPct: monthlySavings } : {}),
    ...(Number.isInteger(packsInMonthly) && packsInMonthly >= 1 ? { monthlyPacks: packsInMonthly } : {}),
  };
}

/** Dollars and cents from cents: 499 → "$4.99". */
export function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "once a pack", "twice a pack", "3 times a pack": how much of a pack a monthly payment includes, in words. */
export function packMultipleWords(n: number): string {
  return n === 1 ? "as much as a pack" : n === 2 ? "twice a pack" : `${n} times a pack`;
}
