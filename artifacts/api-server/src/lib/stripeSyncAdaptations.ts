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
 *
 * A third adaptation keeps one missing customer from failing the payment-method
 * sync (2026-12-15, David's admin Billing report: "Sync failed: Payment Methods —
 * No such customer"). The library's `syncPaymentMethods` asks Stripe for the
 * payment methods of every customer in the mirror — every account's, since it
 * does not filter on `_account_id` — and the first one Stripe no longer has
 * (deleted where no webhook reached this mirror, or another account's) fails
 * the whole step. The replacement asks only for the current account's
 * customers, and skips a customer Stripe answers "no such customer" for,
 * logging it; any other error still fails the step. The rows it writes are the
 * library's own, through its own `fetchAndUpsert` and `upsertPaymentMethods`.
 *
 * A fourth adaptation keeps the library from remembering an account it failed
 * to write (Issue #2166). `getAccountId` stores the account it read from Stripe
 * BEFORE it writes that account's row. When the write failed, as it does while
 * the `stripe` schema's migrations are still running, every later call answered
 * from memory, the row was never written, and every mirror row failed its
 * foreign key to `stripe.accounts` until a restart. Now a failed read or write
 * is forgotten, so the next caller tries again, and callers that arrive during
 * one share it, so none is handed an id whose row does not exist yet.
 */
import { isStripeResourceMissing } from "./stripeApi";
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

type PaymentMethodSync = {
  getAccountId(): Promise<string>;
  postgresClient: { query(text: string, values: unknown[]): Promise<{ rows: Array<{ id: string }> }> };
  stripe: { paymentMethods: { list(params: { limit: number; customer: string }): unknown } };
  fetchAndUpsert(fetch: () => unknown, upsert: (items: unknown[], accountId: string) => Promise<unknown>, accountId: string): Promise<{ synced: number }>;
  upsertPaymentMethods(items: unknown[], accountId: string, backfill?: boolean): Promise<unknown>;
  syncPaymentMethods?: (params?: { backfillRelatedEntities?: boolean }) => Promise<{ synced: number }>;
};

/** Customers asked about at once, as the library does. */
const PAYMENT_METHOD_CHUNK = 10;

/**
 * Replace the library's payment-method sync with one scoped to the current
 * account that skips a customer Stripe no longer has. Throws when the library
 * has no such method, so a renamed library fails at start-up, not silently.
 */
function scopePaymentMethodSync(sync: unknown): void {
  const target = sync as PaymentMethodSync;
  if (typeof target.syncPaymentMethods !== "function") {
    throw new Error("Stripe mirror: syncPaymentMethods not found; the payment-method adaptation cannot apply");
  }
  target.syncPaymentMethods = async (params) => {
    const accountId = await target.getAccountId();
    const { rows } = await target.postgresClient.query(
      `select id from "stripe"."customers" where _account_id = $1 and coalesce(deleted, false) <> true`,
      [accountId],
    );
    let synced = 0;
    const missing: string[] = [];
    for (let i = 0; i < rows.length; i += PAYMENT_METHOD_CHUNK) {
      await Promise.all(rows.slice(i, i + PAYMENT_METHOD_CHUNK).map(async ({ id: customer }) => {
        try {
          const result = await target.fetchAndUpsert(
            () => target.stripe.paymentMethods.list({ limit: 100, customer }),
            (items) => target.upsertPaymentMethods(items, accountId, params?.backfillRelatedEntities),
            accountId,
          );
          synced += result.synced;
        } catch (err) {
          if (!isStripeResourceMissing(err)) throw err;
          missing.push(customer);
        }
      }));
    }
    if (missing.length > 0) {
      logger.warn(
        { accountId, missing },
        "Stripe mirror: skipped payment methods for customers Stripe no longer has",
      );
    }
    return { synced };
  };
}

type AccountRead = {
  cachedAccount: { id: string } | null;
  getAccountId?: (...args: unknown[]) => Promise<string>;
};

/**
 * Wrap the one method every caller, the library's own included, learns the
 * account id from. Throws when the library has none, as the adaptations above do.
 */
function forgetUnwrittenAccount(sync: unknown): void {
  const target = sync as AccountRead;
  const original = target.getAccountId;
  if (typeof original !== "function") {
    throw new Error("Stripe mirror: getAccountId not found; the account adaptation cannot apply");
  }
  let running: Promise<string> | null = null;
  target.getAccountId = (...args) => {
    running ??= (async () => {
      try {
        return await original.apply(sync, args);
      } catch (err) {
        target.cachedAccount = null;
        throw err;
      } finally {
        running = null;
      }
    })();
    return running;
  };
}

/**
 * Apply the adaptations to this instance: wrap the library's `invoice.upcoming`
 * handler, strip payment secrets from mirrored Checkout Sessions, scope the
 * payment-method sync to the current account's customers that still exist, and
 * forget an account whose row could not be written. Returns
 * true when the upcoming-invoice handler was present and wrapped; false when
 * the library no longer handles that event at all (then there is nothing to skip).
 */
export function adaptStripeSync(sync: unknown): boolean {
  stripCheckoutSecrets(sync);
  scopePaymentMethodSync(sync);
  forgetUnwrittenAccount(sync);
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
