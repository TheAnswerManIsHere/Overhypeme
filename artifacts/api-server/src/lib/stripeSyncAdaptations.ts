/**
 * @purpose Adapt the stripe-replit-sync library where its mirror cannot take an event Stripe sends (Issue #1244, increment 1).
 * @subsystem payments
 *
 * Stripe's `invoice.upcoming` carries a PREVIEW invoice with no `id`: it is not a
 * persistent object, so there is nothing to mirror. The library routes it to its
 * invoice handler anyway, which upserts into `stripe.invoices`, whose primary key
 * is generated from `_raw_data->>'id'`; the insert fails on a null key. Because
 * the library mirrors inside `processWebhook`, after it verifies the signature
 * and before the app sees the event, every renewal reminder was rejected: Stripe
 * retried for three days and gave up, no reminder was sent, and the payment alert
 * counted each one.
 *
 * The adaptation skips the mirror for exactly that shape — an `invoice.upcoming`
 * whose invoice has no id — and nothing else. Signature verification stays in the
 * library, untouched (`processWebhook` verifies, then calls `processEvent`, which
 * reads the handler map at call time). Every other handler keeps the library's
 * processing, including events whose object has no top-level id but whose
 * handler mirrors nested objects (`entitlements.active_entitlement_summary.updated`).
 *
 * Applied where every sync instance is built (`stripeClient.ts`), so live
 * delivery and admin replay share it. David approved this change to live
 * webhook processing as Q40: 1 (2026-11-24, PLAN_REPLAY_MISSED_STRIPE_EVENT.md).
 *
 * A second adaptation keeps a Checkout Session's `client_secret` out of the
 * mirror (PLAN_OWN_CHECKOUT_PAGE.md, Phase 1). An embedded-form session carries
 * one while open, and it is what lets a browser pay that session. The library
 * mirrors sessions whole into `_raw_data`, with a generated `client_secret`
 * column, from three paths: a webhook event, a re-fetch, and a backfill list.
 * All three write through the one `upsertCheckoutSessions` method, so the
 * secret is dropped there, from a copy, and nothing else about the row changes.
 * The app never needs it stored: an open session's secret is re-read from Stripe.
 */
import { logger } from "./logger";

type Handler = (event: unknown, accountId: string) => Promise<void>;
type UpsertSessions = (sessions: unknown[], ...rest: unknown[]) => Promise<unknown>;

export const UPCOMING_INVOICE_EVENT = "invoice.upcoming";

const adapted = new WeakSet<object>();

/** Whether `adaptStripeSync` wrapped this instance (the construction-boundary test reads it). */
export function isAdaptedStripeSync(sync: unknown): boolean {
  return typeof sync === "object" && sync !== null && adapted.has(sync);
}

/** True for an `invoice.upcoming` whose invoice carries no id: a preview, with nothing to mirror. */
export function isIdlessUpcomingInvoice(event: unknown): boolean {
  const e = event as { type?: unknown; data?: { object?: unknown } } | null;
  if (!e || e.type !== UPCOMING_INVOICE_EVENT) return false;
  const obj = e.data?.object as { id?: unknown } | null | undefined;
  return !!obj && typeof obj === "object" && (typeof obj.id !== "string" || obj.id.length === 0);
}

/** A Checkout Session as the mirror may keep it: a copy without its payment secret. */
export function withoutClientSecret<T>(session: T): T {
  if (!session || typeof session !== "object" || !("client_secret" in session)) return session;
  const { client_secret: _secret, ...rest } = session as T & { client_secret?: unknown };
  return rest as T;
}

/**
 * Wrap the one method every Checkout Session mirror write goes through. Throws
 * when the library has none: a mirror that might store payment secrets is
 * refused, never run silently.
 */
function stripCheckoutSecrets(sync: unknown): void {
  const target = sync as { upsertCheckoutSessions?: UpsertSessions };
  const original = target.upsertCheckoutSessions;
  if (typeof original !== "function") {
    throw new Error("Stripe mirror: upsertCheckoutSessions not found; refusing to mirror Checkout Sessions with their client secrets");
  }
  target.upsertCheckoutSessions = (sessions, ...rest) =>
    original.call(sync, sessions.map(withoutClientSecret), ...rest);
}

/**
 * Apply both adaptations to this instance: wrap the library's `invoice.upcoming`
 * handler, and strip payment secrets from mirrored Checkout Sessions. Returns
 * true when the upcoming-invoice handler was present and wrapped; false when
 * the library no longer handles that event at all (then there is nothing to skip).
 */
export function adaptStripeSync(sync: unknown): boolean {
  stripCheckoutSecrets(sync);
  const handlers = (sync as { eventHandlers?: Record<string, Handler> }).eventHandlers;
  const original = handlers?.[UPCOMING_INVOICE_EVENT];
  if (!handlers || typeof original !== "function") return false;
  handlers[UPCOMING_INVOICE_EVENT] = async (event, accountId) => {
    if (isIdlessUpcomingInvoice(event)) {
      logger.info(
        { eventId: (event as { id?: unknown }).id },
        "Stripe mirror: skipping a preview invoice with no id (invoice.upcoming); the event is still processed",
      );
      return;
    }
    return original(event, accountId);
  };
  adapted.add(sync as object);
  return true;
}
