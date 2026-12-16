export function eventLabel(event: string): string {
  switch (event) {
    case "subscription_activated": return "Subscription Activated";
    case "subscription_cancelled": return "Subscription Cancelled";
    case "subscription_set_to_end": return "Set to End";
    case "subscription_end_undone": return "Ending Undone";
    case "invoice_paid": return "Payment Received";
    case "lifetime_purchase": return "Legendary for Life Purchase";
    case "refund": return "Refund";
    case "dispute_opened": return "Dispute Opened";
    case "dispute_won": return "Dispute Won";
    case "dispute_lost": return "Dispute Lost";
    case "dispute_closed": return "Dispute Closed";
    default: return event.replace(/_/g, " ");
  }
}

export type EventTone = "charge" | "refund" | "dispute" | "dispute-won";

export function eventTone(event: string): EventTone {
  switch (event) {
    case "refund":
      return "refund";
    case "dispute_opened":
    case "dispute_lost":
    case "dispute_closed":
      return "dispute";
    case "dispute_won":
      return "dispute-won";
    default:
      return "charge";
  }
}

export function formatAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
}

import { filterMembershipPlans, savingPct, type StripePlan } from "@/lib/stripePlans";

export type { StripePlan, StripePlanPrice } from "@/lib/stripePlans";

export function findAnnualPriceId(plans: StripePlan[], currentPriceId: string | null | undefined): string | null {
  const candidates = filterMembershipPlans(plans);

  if (currentPriceId) {
    for (const product of candidates) {
      const hasCurrentPrice = product.prices.some(p => p.id === currentPriceId);
      if (hasCurrentPrice) {
        const annualPrice = product.prices.find(p => p.recurring?.interval === "year");
        if (annualPrice) return annualPrice.id;
      }
    }
  }

  for (const product of candidates) {
    for (const price of product.prices) {
      if (price.recurring?.interval === "year") return price.id;
    }
  }
  return null;
}

/** The price a member pays now, as the subscription reports it. */
export interface CurrentPrice {
  id?: string | null;
  unit_amount?: number | null;
  recurring?: { interval?: string | null; interval_count?: number | null } | null;
}

/**
 * What switching to annual saves this member, as a whole percentage: twelve of
 * the monthly payments they actually make against the annual price the switch
 * would move them to (Phase 17, Plan 2, B7) — never against a catalogue price
 * they do not pay. Null when either is unknown, or when nothing is saved.
 */
export function getAnnualSavingsPercent(plans: StripePlan[], current: CurrentPrice | null | undefined): number | null {
  const paid = current?.recurring?.interval === "month" && (current.recurring.interval_count ?? 1) === 1 ? current.unit_amount : null;
  if (!paid || paid <= 0) return null;
  const annualId = findAnnualPriceId(plans, current?.id);
  const annual = annualId ? filterMembershipPlans(plans).flatMap((p) => p.prices).find((p) => p.id === annualId)?.unit_amount : null;
  if (!annual || annual <= 0) return null;
  return savingPct(annual, paid * 12) || null;
}
