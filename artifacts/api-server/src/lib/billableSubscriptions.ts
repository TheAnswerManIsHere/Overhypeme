/**
 * @purpose What counts as a subscription that can still bill: the one status set account deletion cancels and membership checkout refuses on, and the in-request Stripe read that answers whether a customer holds one.
 * @subsystem payments
 *
 * Launch Phase 10, section D: a buyer who already holds a billable membership
 * subscription is refused a second checkout. Stripe is asked in the request,
 * because our own rows can lag a purchase by minutes, which is exactly when a
 * second checkout happens, and the membership tier cannot answer it at all (a
 * lifetime or admin-granted member has no subscription and may still
 * subscribe, Phase 7 Q6: 1).
 */
import type Stripe from "stripe";
import type { StripeApi } from "./stripeApi.js";
import { listAllPages } from "./entitlementVerification";
import { subscriptionGrantsMembership } from "./membershipPricing";

/**
 * Subscription states that still bill or can resume billing. Account deletion
 * cancels each of them (the gap `past_due` left open), and membership checkout
 * refuses a buyer holding one.
 */
export const BILLABLE_SUBSCRIPTION_STATUSES: readonly Stripe.Subscription.Status[] = ["active", "trialing", "past_due", "unpaid", "paused", "incomplete"];

/**
 * Does this Stripe customer hold a membership subscription that can still
 * bill? Read from Stripe with the client for the active mode, so a
 * subscription in the other mode is never seen and never refuses. Throws when
 * the answer cannot be read in full: a checkout never proceeds unchecked.
 */
export async function holdsBillableMembershipSubscription(stripe: StripeApi, customerId: string): Promise<boolean> {
  const listed = await listAllPages<Stripe.Subscription>((p) => stripe.subscriptions.list({ customer: customerId, status: "all", ...p }));
  if (!listed.complete) throw new Error(`the subscriptions of ${customerId} could not be fully listed (${listed.reason})`);
  for (const sub of listed.items) {
    if (!BILLABLE_SUBSCRIPTION_STATUSES.includes(sub.status)) continue;
    // Only this product's: the Stripe account is shared (decisions.md, 2026-10-28).
    if (await subscriptionGrantsMembership(sub, { retrieveProduct: (id) => stripe.products.retrieve(id) })) return true;
  }
  return false;
}
