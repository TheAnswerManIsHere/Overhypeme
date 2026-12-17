/**
 * The bounded Stripe contracts the application is allowed to call (#566,
 * plan decision 10).
 *
 * Built over Stripe's own types, one method at a time — nested resources
 * included — never a whole SDK resource class. Both application-facing
 * factories return these and nothing wider:
 *
 *   - `getVerifiedStripeClient()` / `getUncachableStripeClient()` → `StripeApi`
 *   - `getStripeSync()` → `StripeSyncApi`, which omits the library's own
 *     `stripe: Stripe` field so the full SDK cannot be reached through it.
 *
 * So a new production call is a type error until it is added here, and adding
 * it here is a type error in the fake driver until the fake implements it. That
 * is the drift guard: the compiler, not a reviewer, notices when the fake falls
 * behind.
 *
 * Calls the `stripe-replit-sync` library makes internally are outside this
 * contract and outside the compiler's reach; the fake refuses any member it
 * does not implement, by name, at runtime (see `stripeFakeDriver.ts`).
 */
import type Stripe from "stripe";

/** Stripe's "no such object": `resource_missing`, or a 404 from any resource. */
export function isStripeResourceMissing(err: unknown): boolean {
  const e = err as { code?: unknown; statusCode?: unknown } | null;
  return !!e && (e.code === "resource_missing" || e.statusCode === 404);
}

/** The `StripeSync` instance type, without importing the library at module load. */
export type StripeSyncInstance = InstanceType<typeof import("stripe-replit-sync").StripeSync>;

export interface StripeApi {
  accounts: Pick<Stripe["accounts"], "retrieve">;
  /** `list`: the cost ledger's daily read of takings, refunds, disputes and fees (launch Phase 11, increment 2). */
  balanceTransactions: Pick<Stripe["balanceTransactions"], "list">;
  billingPortal: { sessions: Pick<Stripe["billingPortal"]["sessions"], "create"> };
  charges: Pick<Stripe["charges"], "list" | "retrieve">;
  /** `expire`: a hosted session still open when the checkout page replaces it is closed before a form is offered (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2). */
  checkout: { sessions: Pick<Stripe["checkout"]["sessions"], "create" | "expire" | "list" | "listLineItems" | "retrieve"> };
  /**
   * `update` and `search`: the delivery check's one dedicated canary customer,
   * whose metadata it changes each hour and which it recovers by its marker
   * when its stored id is lost (PLAN_OPS_CANARY.md). Only `lib/deliveryChecks/`
   * updates or searches a customer.
   */
  customers: Pick<Stripe["customers"], "create" | "retrieve" | "search" | "update">;
  /** `list`: a credit pack's disputes, read when it is reconciled (launch Phase 7, increment 4). */
  disputes: Pick<Stripe["disputes"], "list" | "retrieve">;
  /**
   * `list`: the payments health check (launch Phase 16), events the webhook
   * should have processed. `retrieve`: the admin replay of one of them (Issue #1244).
   */
  events: Pick<Stripe["events"], "list" | "retrieve">;
  invoicePayments: Pick<Stripe["invoicePayments"], "list">;
  /** `listLineItems`: a paid membership invoice's lines, which decide its credits (launch Phase 7, increment 5). */
  invoices: Pick<Stripe["invoices"], "createPreview" | "list" | "listLineItems" | "retrieve">;
  paymentIntents: Pick<Stripe["paymentIntents"], "retrieve">;
  /**
   * `list` and `listLineItems`: the catalogue comparison reads which payment
   * links sell an affected price (Phase 17, Plan 2, B3). Called only from
   * `lib/stripeCatalogue/` (`scripts/check-provider-seams.mjs`).
   */
  paymentLinks: Pick<Stripe["paymentLinks"], "list" | "listLineItems">;
  /**
   * `list`: the catalogue comparison's complete read (Phase 17, Plan 2, B3).
   * `create` and `update` (archive): apply (B5). Only `lib/stripeCatalogue/`
   * lists or writes (`scripts/check-provider-seams.mjs`).
   */
  prices: Pick<Stripe["prices"], "create" | "list" | "retrieve" | "update">;
  /** `list`: as `prices`. `create` and `update` (archive, move the default price): apply (B5), as `prices`. */
  products: Pick<Stripe["products"], "create" | "list" | "retrieve" | "update">;
  /** `list`: a credit pack's refunds, read when it is reconciled (launch Phase 7, increment 4). */
  refunds: Pick<Stripe["refunds"], "list">;
  subscriptionItems: Pick<Stripe["subscriptionItems"], "list">;
  /** `list`: a membership checkout's check for a subscription that can still bill (launch Phase 10, section D). */
  subscriptions: Pick<Stripe["subscriptions"], "cancel" | "list" | "retrieve" | "update">;
  /**
   * `retrieve` only: start-up READS the operator-provisioned endpoint to check
   * it (launch Phase 15, increment 4). Nothing here creates, enables or deletes
   * one — the operator owns endpoints, in Stripe's dashboard.
   */
  webhookEndpoints: Pick<Stripe["webhookEndpoints"], "list" | "retrieve">;
  /**
   * `list` only, with `webhookEndpoints.list`: the delivery check's
   * destination inventory, read before anything is created or sent, so a
   * canary event reaches no destination but this deployment's own endpoint
   * (PLAN_OPS_CANARY.md, "Isolation gate, every time").
   */
  v2: { core: { eventDestinations: Pick<Stripe["v2"]["core"]["eventDestinations"], "list"> } };
}

/**
 * What the catalogue client can reach (Phase 17, Plan 2, B2): the catalogue —
 * read, and from increment 2b written by apply (B5) — and the payment links
 * that sell it, and nothing about a customer, a payment or a subscription. Built for a named target by
 * `getCatalogueStripeClient`, never from the active mode.
 */
export type StripeCatalogueApi = Pick<StripeApi, "paymentLinks" | "prices" | "products">;

/**
 * What the application may call on a published sync. No `stripe` field, and no
 * `findOrCreateManagedWebhook`: start-up never creates, re-enables or replaces a
 * webhook endpoint (launch Phase 15, increment 4), and leaving the method out of
 * this type makes a call to it a compile error rather than a review finding.
 */
export type StripeSyncApi = Pick<
  StripeSyncInstance,
  | "getAccountId"
  | "getSupportedEventTypes"
  | "syncBackfill"
  | "processWebhook"
  | "processEvent"
  | "syncProducts"
  | "syncPrices"
  /** One price or product re-read into the mirror after apply (Phase 17, Plan 2, B5). */
  | "syncSingleEntity"
  | "syncPlans"
  | "syncCustomers"
  | "syncSubscriptions"
  | "syncInvoices"
  | "syncCharges"
>;
