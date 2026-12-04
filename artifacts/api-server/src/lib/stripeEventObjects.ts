/**
 * @purpose The Stripe object ids an event is about — its object's own id and the payment, invoice, subscription, checkout and charge it names — read the same way wherever a finding or a missed event is matched to an event.
 * @subsystem payments
 *
 * A leaf module: the payments health check (missed events) and the check
 * against Stripe (events still being delivered) both match findings by these
 * ids, so they must read them identically (launch Phase 10, increment 4).
 */
import type Stripe from "stripe";

const KEYS = ["id", "payment_intent", "invoice", "subscription", "checkout_session", "charge"] as const;

export function eventObjectIds(event: Pick<Stripe.Event, "data">): string[] {
  const o = (event.data?.object ?? {}) as unknown as Record<string, unknown>;
  const ids = new Set<string>();
  for (const key of KEYS) {
    const v = o[key];
    if (typeof v === "string") ids.add(v);
    else if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") ids.add((v as { id: string }).id);
  }
  // An invoice names its subscription under `parent.subscription_details` in
  // current API versions (the top-level `subscription` is the legacy place):
  // the invoice handlers act on that subscription (`subscriptionIdForInvoice`),
  // so an invoice event is about it too. Without this, replaying a missed
  // invoice event could apply a subscription change the brake held
  // (launch Phase 10, increment 4b; PR #1589 round 1).
  const parent = o["parent"] as { subscription_details?: { subscription?: unknown } } | null | undefined;
  const nested = parent?.subscription_details?.subscription;
  if (typeof nested === "string") ids.add(nested);
  else if (nested && typeof nested === "object" && typeof (nested as { id?: unknown }).id === "string") ids.add((nested as { id: string }).id);
  return [...ids];
}
