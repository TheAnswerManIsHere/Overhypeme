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
  return [...ids];
}
