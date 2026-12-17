/**
 * @purpose The fake Stripe account's payment state and its event channel (launch Phase 10, increment 1; Issue #695; plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`, section A): what a payment, renewal, cancellation, refund or dispute leaves in Stripe, the events Stripe would create for it, and signed deliveries of those events, credential-free.
 * @subsystem membership
 *
 * Two things are kept apart on purpose, because the tests that matter need
 * them apart:
 *
 *   - **Provider state** — customers, checkout sessions, subscriptions,
 *     invoices, payments, charges, refunds, disputes. A scenario method changes
 *     it at once, and every retrieve and list the application makes answers
 *     from it, as Stripe answers from its own records.
 *   - **Events** — each scenario method also records the events Stripe would
 *     create, in the account's event list (what `events.list` reads, so the
 *     payments health check sees them), and returns them. **Whether, when and
 *     in what order one is delivered is the caller's to decide**: nothing is
 *     delivered by a scenario method. That is what lets a missed event, a late
 *     one, a duplicate and an out-of-order pair be staged.
 *
 * An event carries a snapshot of its object as it stood when the event was
 * created, as Stripe's does; the object itself keeps changing afterwards.
 *
 * It grows only what the adverse-event journeys and the reconciliation's
 * reads call. It is not a general Stripe emulator: anything it does not model
 * is answered by the fake driver as before (empty lists, `resource_missing`,
 * or a refusal by name).
 *
 * No credential, no network, no import of the real driver or the SDK's
 * construction (the fake driver's import-closure test covers this module).
 * Signatures use Stripe's documented scheme (`t=…,v1=` HMAC-SHA256 over
 * `${t}.${payload}`) with the fake's placeholder signing secret.
 */
import type Stripe from "stripe";
import { signFakeStripePayload } from "./stripeFakeSignature.js";
import { STRIPE_APP_TAG } from "./stripeAppTag.js";
import { membershipSnapshotFor } from "./credits/membership.js";
import { PACK_SESSION_KEYS } from "./credits/pack.js";
import { offerOf } from "./stripeCatalogue/definition.js";
import { FAKE_PRICES, FAKE_PRODUCTS } from "./stripeFakeFixture.js";

/**
 * Products and prices the payment journeys sell: the read-path fixture's own
 * catalogue (Phase 17, Plan 2, B8), so the mirror the sync backfills from the
 * fixture and the account a test installs are one catalogue, in step.
 */
export const FAKE_MEMBER_PRODUCT_ID = "prod_fake_legendary";
export const FAKE_MEMBER_MONTHLY_PRICE_ID = "price_fake_legendary_monthly";
export const FAKE_MEMBER_ANNUAL_PRICE_ID = "price_fake_legendary_annual";
const FAKE_LIFETIME_PRICE_ID = "price_fake_legendary_lifetime";
export const FAKE_PACK_PRODUCT_ID = "prod_fake_hypium_pack";
export const FAKE_PACK_PRICE_ID = "price_fake_hypium_pack";
/**
 * The launch catalogue's Hy (Phase 17, Plan 2, B8): the fake account sells the
 * approved offers, read from `LAUNCH_OFFERS`, so the sale gate passes them and
 * the daily check's catalogue comparison finds the account in step.
 */
export const FAKE_MONTHLY_CREDITS = offerOf("monthly").hy;
export const FAKE_ANNUAL_CREDITS = offerOf("annual").hy;
export const FAKE_PACK_CREDITS = offerOf("pack").hy;
/** One pack's price in cents, at the launch value. */
export const FAKE_PACK_AMOUNT = offerOf("pack").unitAmount;

const DAY = 86_400;

type Obj = { id: string };

/** A signed delivery of one event: the raw body and the `Stripe-Signature` header the webhook route reads. */
export interface FakeDelivery {
  payload: string;
  signature: string;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * One fake Stripe account's payment state. Every id is unique per account
 * instance and per process, so tests sharing a database do not collide.
 */
export class FakeStripeAccount {
  readonly livemode: boolean;
  private readonly run: string;
  private n = 0;
  /** The account's clock, in Stripe's seconds. Scenario methods stamp objects and events with it. */
  now: number;

  readonly products = new Map<string, Stripe.Product>();
  readonly prices = new Map<string, Stripe.Price>();
  /** Payment links, and the prices each sells (the catalogue comparison reads both). */
  readonly paymentLinks = new Map<string, Stripe.PaymentLink>();
  readonly paymentLinkLines = new Map<string, Stripe.LineItem[]>();
  readonly customers = new Map<string, Stripe.Customer>();
  readonly sessions = new Map<string, Stripe.Checkout.Session>();
  readonly sessionLines = new Map<string, Stripe.LineItem[]>();
  readonly subscriptions = new Map<string, Stripe.Subscription>();
  readonly invoices = new Map<string, Stripe.Invoice>();
  readonly invoicePayments = new Map<string, Stripe.InvoicePayment[]>();
  readonly paymentIntents = new Map<string, Stripe.PaymentIntent>();
  readonly charges = new Map<string, Stripe.Charge>();
  readonly refunds = new Map<string, Stripe.Refund>();
  readonly disputes = new Map<string, Stripe.Dispute>();
  /** Every event the account has created, oldest first. */
  readonly events: Stripe.Event[] = [];
  /** Idempotency keys of customer writes (the delivery check), to the customer they wrote. */
  private readonly customerIdempotent = new Map<string, string>();
  /** Reads due to fail, by kind (`failNextReads`). */
  private readonly faults = new Map<string, number>();

  constructor(opts: { livemode?: boolean; now?: number; run?: string } = {}) {
    this.livemode = opts.livemode ?? false;
    this.now = opts.now ?? Math.floor(Date.now() / 1000);
    this.run = opts.run ?? Math.random().toString(36).slice(2, 8);
    this.addCatalog();
  }

  private id(prefix: string): string {
    return `${prefix}_fk${this.run}${(++this.n).toString().padStart(4, "0")}`;
  }

  /** Move the account's clock forward, as time passing in Stripe. */
  advance(seconds: number): void {
    this.now += seconds;
  }

  // ── Catalog ────────────────────────────────────────────────────────────────

  private addCatalog(): void {
    // The fixture's objects, in this account's mode.
    for (const p of FAKE_PRODUCTS) this.products.set(p.id, { ...structuredClone(p), livemode: this.livemode });
    for (const p of FAKE_PRICES) this.prices.set(p.id, { ...structuredClone(p), livemode: this.livemode });
    // Deliberately older terms (B8's exception): the legacy lifetime price, kept so
    // `buyOnce("lifetime")` can prove a lifetime already sold still grants. It is
    // archived, as apply leaves it, so nothing can buy it and it is no extra.
    const monthly = this.prices.get(FAKE_MEMBER_MONTHLY_PRICE_ID)!;
    this.prices.set(FAKE_LIFETIME_PRICE_ID, {
      ...structuredClone(monthly), id: FAKE_LIFETIME_PRICE_ID, active: false, recurring: null, type: "one_time",
      unit_amount: 9900, unit_amount_decimal: "9900" as unknown as Stripe.Decimal,
    });
  }


  /** A price with its product expanded, as `expand: ["data.price.product"]` returns it. */
  private expandedPrice(priceId: string): Stripe.Price {
    const price = this.prices.get(priceId);
    if (!price) throw new Error(`fake account has no price ${priceId}`);
    const product = this.products.get(price.product as string)!;
    return { ...clone(price), product: clone(product) };
  }

  /** The metadata the membership checkout route writes on a subscription: app tag, user, and the price's credit snapshot. */
  private membershipMetadata(userId: string, price: Stripe.Price): Record<string, string> {
    return { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId, ...membershipSnapshotFor(price) };
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  private emit(type: string, object: Obj, previous?: Record<string, unknown>): Stripe.Event {
    const event = {
      id: this.id("evt"),
      object: "event",
      api_version: "2025-08-27.basil",
      created: this.now,
      data: { object: clone(object), ...(previous ? { previous_attributes: previous } : {}) },
      livemode: this.livemode,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type,
    } as unknown as Stripe.Event;
    this.events.push(event);
    return event;
  }

  /** A signed delivery of `event`, as Stripe sends it, signed with `secret` at the account's clock. */
  deliver(event: Stripe.Event, secret: string, at: number = Math.floor(Date.now() / 1000)): FakeDelivery {
    const payload = JSON.stringify(event);
    return { payload, signature: signFakeStripePayload(payload, secret, at) };
  }

  // ── Money ──────────────────────────────────────────────────────────────────

  /** A charge on a PaymentIntent, recorded, and made the intent's latest. */
  private makeCharge(piId: string, customer: string, amount: number, paid: boolean): Stripe.Charge {
    const charge = {
      id: this.id("ch"), object: "charge", amount, amount_captured: paid ? amount : 0, amount_refunded: 0,
      captured: paid, created: this.now, currency: "usd", customer, disputed: false, livemode: this.livemode,
      metadata: {}, paid, payment_intent: piId, refunded: false, status: paid ? "succeeded" : "failed",
    } as unknown as Stripe.Charge;
    this.charges.set(charge.id, charge);
    const pi = this.paymentIntents.get(piId);
    if (pi) pi.latest_charge = charge.id;
    return charge;
  }

  /** A new PaymentIntent and its first charge, paid or failed. */
  private charge(customer: string, amount: number, paid: boolean): { pi: Stripe.PaymentIntent; charge: Stripe.Charge } {
    const pi = {
      id: this.id("pi"), object: "payment_intent", amount, amount_received: paid ? amount : 0, created: this.now,
      currency: "usd", customer, latest_charge: null, livemode: this.livemode, metadata: {},
      status: paid ? "succeeded" : "requires_payment_method",
    } as unknown as Stripe.PaymentIntent;
    this.paymentIntents.set(pi.id, pi);
    return { pi, charge: this.makeCharge(pi.id, customer, amount, paid) };
  }

  // ── Scenarios ──────────────────────────────────────────────────────────────

  /** A Stripe customer for one of our accounts, created as the checkout route creates one. */
  createCustomer(userId: string): Stripe.Customer {
    const customer = {
      id: this.id("cus"), object: "customer", created: this.now, email: null, livemode: this.livemode,
      metadata: { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId },
    } as unknown as Stripe.Customer;
    this.customers.set(customer.id, customer);
    return customer;
  }

  /**
   * A customer made with the metadata given, as Stripe makes one: the
   * delivery check's canary customer, which carries no member id
   * (PLAN_OPS_CANARY.md). Idempotent by key, as Stripe is within a day.
   */
  createTaggedCustomer(metadata: Record<string, string>, idempotencyKey?: string): Stripe.Customer {
    const replay = idempotencyKey ? this.customerIdempotent.get(idempotencyKey) : undefined;
    if (replay) return this.customers.get(replay)!;
    const customer = {
      id: this.id("cus"), object: "customer", created: this.now, email: null, livemode: this.livemode, metadata: { ...metadata },
    } as unknown as Stripe.Customer;
    this.customers.set(customer.id, customer);
    if (idempotencyKey) this.customerIdempotent.set(idempotencyKey, customer.id);
    this.emit("customer.created", customer as unknown as Obj);
    return customer;
  }

  /** Merge metadata into a customer and emit `customer.updated`; a repeated idempotency key changes nothing and emits nothing. */
  updateCustomerMetadata(id: string, metadata: Record<string, string>, idempotencyKey?: string): Stripe.Customer {
    const customer = this.customers.get(id);
    if (!customer) throw Object.assign(this.invalid(`No such customer: '${id}'`), { statusCode: 404, code: "resource_missing" });
    if (idempotencyKey && this.customerIdempotent.has(idempotencyKey)) return customer;
    const previous = { metadata: { ...customer.metadata } };
    customer.metadata = { ...customer.metadata, ...metadata };
    if (idempotencyKey) this.customerIdempotent.set(idempotencyKey, id);
    this.emit("customer.updated", customer as unknown as Obj, previous);
    return customer;
  }

  /** Customers whose metadata holds `key: value`, as `metadata['key']:'value'` searches them. */
  searchCustomersByMetadata(key: string, value: string): Stripe.Customer[] {
    return [...this.customers.values()].filter((c) => c.metadata?.[key] === value);
  }

  /**
   * A membership subscription bought at checkout and its first invoice paid.
   * Events, in Stripe's order: `customer.subscription.created`,
   * `invoice.paid`, `checkout.session.completed`.
   */
  subscribe(customerId: string, userId: string, priceId: string = FAKE_MEMBER_MONTHLY_PRICE_ID, into?: string): {
    subscription: Stripe.Subscription; session: Stripe.Checkout.Session; invoice: Stripe.Invoice; events: Stripe.Event[];
  } {
    const price = this.expandedPrice(priceId);
    const period = price.recurring?.interval === "year" ? 365 * DAY : 30 * DAY;
    const subId = this.id("sub");
    const item = {
      id: this.id("si"), object: "subscription_item", created: this.now, current_period_start: this.now,
      current_period_end: this.now + period, metadata: {}, price, quantity: 1,
      subscription: subId,
    } as unknown as Stripe.SubscriptionItem;
    const subscription = {
      id: subId, object: "subscription", cancel_at: null, cancel_at_period_end: false, canceled_at: null,
      created: this.now, customer: customerId, ended_at: null, latest_invoice: null, livemode: this.livemode,
      metadata: this.membershipMetadata(userId, price), status: "active",
      items: { object: "list", data: [item], has_more: false, url: `/v1/subscription_items?subscription=${subId}` },
    } as unknown as Stripe.Subscription;
    this.subscriptions.set(subId, subscription);
    const created = this.emit("customer.subscription.created", subscription);

    const { invoice, events: invoiceEvents } = this.invoiceFor(subscription, { paid: true, reason: "subscription_create" });

    const session = this.completeInto(into, {
      id: this.id("cs"), object: "checkout.session", amount_total: price.unit_amount, created: this.now,
      currency: "usd", customer: customerId, livemode: this.livemode,
      metadata: this.membershipMetadata(userId, price), mode: "subscription", payment_intent: null,
      payment_status: "paid", status: "complete", subscription: subId, invoice: invoice.id,
    } as unknown as Stripe.Checkout.Session);
    if (!into) this.sessionLines.set(session.id, [this.lineItem(price)]);
    const completed = this.emit("checkout.session.completed", session);
    return { subscription, session, invoice, events: [created, ...invoiceEvents, completed] };
  }

  private lineItem(price: Stripe.Price, quantity = 1): Stripe.LineItem {
    const amount = (price.unit_amount ?? 0) * quantity;
    return {
      id: this.id("li"), object: "item", amount_subtotal: amount, amount_total: amount,
      currency: "usd", description: (price.product as Stripe.Product).name, price, quantity,
    } as unknown as Stripe.LineItem;
  }

  /** An invoice for the subscription's current period, paid or failed, with its payment. */
  private invoiceFor(subscription: Stripe.Subscription, opts: { paid: boolean; reason: string }): {
    invoice: Stripe.Invoice; events: Stripe.Event[];
  } {
    const item = subscription.items.data[0]!;
    const price = item.price;
    const amount = price.unit_amount ?? 0;
    const customer = subscription.customer as string;
    const { pi } = this.charge(customer, amount, opts.paid);
    const invoiceId = this.id("in");
    const line = {
      id: this.id("il"), object: "line_item", amount, currency: "usd", livemode: this.livemode, quantity: 1,
      period: { start: item.current_period_start, end: item.current_period_end },
      parent: {
        type: "subscription_item_details",
        subscription_item_details: { subscription: subscription.id, subscription_item: item.id, proration: false, invoice_item: null, proration_details: null },
        invoice_item_details: null,
      },
      pricing: { type: "price_details", price_details: { price: price.id, product: (price.product as Stripe.Product).id }, unit_amount_decimal: String(amount) },
    } as unknown as Stripe.InvoiceLineItem;
    const invoice = {
      id: invoiceId, object: "invoice", amount_due: amount, amount_paid: opts.paid ? amount : 0,
      amount_remaining: opts.paid ? 0 : amount, attempt_count: 1, attempted: true, billing_reason: opts.reason,
      created: this.now, currency: "usd", customer, livemode: this.livemode,
      lines: { object: "list", data: [line], has_more: false, url: `/v1/invoices/${invoiceId}/lines` },
      metadata: {},
      parent: { type: "subscription_details", subscription_details: { subscription: subscription.id, metadata: subscription.metadata }, quote_details: null },
      period_start: item.current_period_start, period_end: item.current_period_end,
      status: opts.paid ? "paid" : "open",
      status_transitions: { paid_at: opts.paid ? this.now : null, finalized_at: this.now, marked_uncollectible_at: null, voided_at: null },
    } as unknown as Stripe.Invoice;
    this.invoices.set(invoiceId, invoice);
    this.invoicePayments.set(invoiceId, [{
      id: this.id("inpay"), object: "invoice_payment", amount_paid: opts.paid ? amount : 0, amount_requested: amount,
      created: this.now, currency: "usd", invoice: invoiceId, is_default: true, livemode: this.livemode,
      payment: { type: "payment_intent", payment_intent: pi.id }, status: opts.paid ? "paid" : "open",
    } as unknown as Stripe.InvoicePayment]);
    (subscription as { latest_invoice: string | null }).latest_invoice = invoiceId;
    const events: Stripe.Event[] = [];
    if (opts.paid) {
      events.push(this.emit("payment_intent.succeeded", pi));
      events.push(this.emit("invoice.paid", invoice));
    } else {
      events.push(this.emit("invoice.payment_failed", invoice));
    }
    return { invoice, events };
  }

  /**
   * The next period of a subscription: renewed and paid, or its payment failed
   * (the subscription goes `past_due`).
   */
  renew(subscriptionId: string, opts: { paid: boolean }): { invoice: Stripe.Invoice; events: Stripe.Event[] } {
    const sub = this.subscriptions.get(subscriptionId)!;
    const item = sub.items.data[0]!;
    const length = item.current_period_end - item.current_period_start;
    this.now = Math.max(this.now, item.current_period_end);
    item.current_period_start = item.current_period_end;
    item.current_period_end = item.current_period_start + length;
    const { invoice, events } = this.invoiceFor(sub, { paid: opts.paid, reason: "subscription_cycle" });
    const before = sub.status;
    sub.status = opts.paid ? "active" : "past_due";
    if (sub.status !== before) events.push(this.emit("customer.subscription.updated", sub, { status: before }));
    return { invoice, events };
  }

  /** A further failed attempt on an open invoice (Stripe's dunning retry). */
  retryFails(invoiceId: string): Stripe.Event[] {
    const invoice = this.invoices.get(invoiceId)!;
    const piId = this.paymentIntentOfInvoice(invoiceId);
    const pi = this.paymentIntents.get(piId)!;
    this.makeCharge(piId, pi.customer as string, pi.amount, false);
    (invoice as { attempt_count: number }).attempt_count += 1;
    return [this.emit("invoice.payment_failed", invoice)];
  }

  /** An open invoice finally paid: the subscription is active again. */
  payOpenInvoice(invoiceId: string): Stripe.Event[] {
    const invoice = this.invoices.get(invoiceId)!;
    const payment = this.invoicePayments.get(invoiceId)![0]!;
    const piId = payment.payment.payment_intent as string;
    const pi = this.paymentIntents.get(piId)!;
    this.makeCharge(piId, pi.customer as string, pi.amount, true);
    Object.assign(pi, { status: "succeeded", amount_received: pi.amount });
    Object.assign(invoice, { status: "paid", amount_paid: invoice.amount_due, amount_remaining: 0 });
    Object.assign(payment, { status: "paid", amount_paid: invoice.amount_due });
    const subId = (invoice.parent as { subscription_details: { subscription: string } }).subscription_details.subscription;
    const sub = this.subscriptions.get(subId)!;
    const before = sub.status;
    sub.status = "active";
    const events = [this.emit("payment_intent.succeeded", pi), this.emit("invoice.paid", invoice)];
    if (before !== "active") events.push(this.emit("customer.subscription.updated", sub, { status: before }));
    return events;
  }

  /** Cancel now (`customer.subscription.deleted`) or at period end (`customer.subscription.updated`). */
  cancel(subscriptionId: string, opts: { atPeriodEnd?: boolean } = {}): Stripe.Event[] {
    const sub = this.subscriptions.get(subscriptionId)!;
    if (opts.atPeriodEnd) {
      Object.assign(sub, { cancel_at_period_end: true, cancel_at: sub.items.data[0]!.current_period_end, canceled_at: this.now });
      return [this.emit("customer.subscription.updated", sub, { cancel_at_period_end: false })];
    }
    Object.assign(sub, { status: "canceled", canceled_at: this.now, ended_at: this.now });
    return [this.emit("customer.subscription.deleted", sub)];
  }

  /**
   * A one-time purchase at checkout: a credit pack (`kind: "pack"`) or a legacy
   * lifetime membership. Event: `checkout.session.completed`.
   */
  buyOnce(customerId: string, userId: string, kind: "pack" | "lifetime", into?: string): {
    session: Stripe.Checkout.Session; paymentIntent: Stripe.PaymentIntent; charge: Stripe.Charge; events: Stripe.Event[];
  } {
    const priceId = kind === "pack" ? FAKE_PACK_PRICE_ID : FAKE_LIFETIME_PRICE_ID;
    const price = this.prices.get(priceId)!;
    // An open session being paid charges for the quantity its one line holds (B6).
    const quantity = (into ? this.sessionLines.get(into)?.[0]?.quantity : undefined) ?? 1;
    const amount = (price.unit_amount ?? 0) * quantity;
    const { pi, charge } = this.charge(customerId, amount, true);
    const metadata: Record<string, string> = kind === "pack"
      ? {
          [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId, [PACK_SESSION_KEYS.pack]: "true",
          [PACK_SESSION_KEYS.credits]: String(FAKE_PACK_CREDITS), [PACK_SESSION_KEYS.price]: priceId,
          [PACK_SESSION_KEYS.amount]: String(price.unit_amount ?? 0),
        }
      : { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId };
    pi.metadata = { ...metadata };
    const session = this.completeInto(into, {
      id: this.id("cs"), object: "checkout.session", amount_total: amount, created: this.now, currency: "usd",
      customer: customerId, livemode: this.livemode, metadata, mode: "payment", payment_intent: pi.id,
      payment_status: "paid", status: "complete", subscription: null,
    } as unknown as Stripe.Checkout.Session);
    if (!into) this.sessionLines.set(session.id, [this.lineItem(this.expandedPrice(priceId))]);
    const events = [this.emit("payment_intent.succeeded", pi), this.emit("checkout.session.completed", session)];
    return { session, paymentIntent: pi, charge, events };
  }

  // ── Form-mode checkout sessions (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2) ─────

  /** The create parameters each form session was made with, for tests to read. */
  readonly sessionParams = new Map<string, Stripe.Checkout.SessionCreateParams>();
  /** Idempotency keys already answered, as Stripe replays a create with the same key. */
  private readonly idempotent = new Map<string, string>();

  /**
   * A Checkout Session as `checkout.sessions.create` makes one: open, unpaid,
   * with a client secret for a form session and a URL for a hosted one. A
   * repeated idempotency key answers the session it first made.
   */
  createSession(params: Stripe.Checkout.SessionCreateParams, idempotencyKey?: string): Stripe.Checkout.Session {
    const replay = idempotencyKey ? this.idempotent.get(idempotencyKey) : undefined;
    if (replay) return this.sessions.get(replay)!;
    const line = params.line_items?.[0];
    const price = line?.price ? this.expandedPrice(line.price) : null;
    const id = this.id("cs");
    const form = params.ui_mode === "form";
    const session = {
      id, object: "checkout.session", amount_total: price?.unit_amount ?? 0, created: this.now, currency: "usd",
      customer: params.customer ?? null, livemode: this.livemode, metadata: { ...(params.metadata ?? {}) },
      mode: params.mode, payment_intent: null, payment_status: "unpaid", status: "open", subscription: null,
      ui_mode: form ? "form" : "hosted_page",
      client_secret: form ? `${id}_secret_fake${this.run}` : null,
      url: form ? null : `https://checkout.stripe.com/c/pay/${id}`,
      return_url: params.return_url ?? null,
      payment_method_types: params.payment_method_types ?? ["card"],
      expires_at: this.now + DAY,
    } as unknown as Stripe.Checkout.Session;
    this.sessions.set(id, session);
    if (price) this.sessionLines.set(id, [this.lineItem(price)]);
    this.sessionParams.set(id, clone(params));
    if (idempotencyKey) this.idempotent.set(idempotencyKey, id);
    return session;
  }

  /**
   * The buyer changes the quantity of an open form session's one line, as
   * Stripe.js `updateLineItemQuantity` does: refused outside the line's
   * adjustable range (a line that is not adjustable keeps its quantity), and
   * the session's total follows.
   */
  setSessionQuantity(sessionId: string, quantity: number): Stripe.Checkout.Session {
    const open = this.openSession(sessionId);
    const line = this.sessionParams.get(sessionId)?.line_items?.[0];
    const range = line?.adjustable_quantity;
    if (!range?.enabled || !Number.isInteger(quantity) || quantity < (range.minimum ?? 0) || quantity > (range.maximum ?? 99)) {
      throw new Error(`fake account: quantity ${quantity} is not allowed on ${sessionId}`);
    }
    const price = this.expandedPrice(line!.price!);
    this.sessionLines.set(sessionId, [this.lineItem(price, quantity)]);
    return Object.assign(open, { amount_total: (price.unit_amount ?? 0) * quantity });
  }

  /** The buyer pays an open form session: the purchase it was opened for, completed on that session. */
  paySession(sessionId: string): { session: Stripe.Checkout.Session; events: Stripe.Event[] } {
    const open = this.openSession(sessionId);
    const userId = open.metadata?.userId ?? "";
    const customer = open.customer as string;
    const priceId = this.sessionParams.get(sessionId)?.line_items?.[0]?.price ?? "";
    if (open.mode === "subscription") {
      const { session, events } = this.subscribe(customer, userId, priceId, sessionId);
      return { session, events };
    }
    const { session, events } = this.buyOnce(customer, userId, "pack", sessionId);
    return { session, events };
  }

  /** A form session the buyer submitted whose payment Stripe has not settled: complete, unpaid. */
  processSession(sessionId: string): Stripe.Checkout.Session {
    return Object.assign(this.openSession(sessionId), { status: "complete", payment_status: "unpaid" });
  }

  /** An open session past its expiry, as `checkout.sessions.expire` or the clock leaves it. */
  expireSession(sessionId: string): Stripe.Checkout.Session {
    const session = this.openSession(sessionId);
    Object.assign(session, { status: "expired" });
    this.emit("checkout.session.expired", session);
    return session;
  }

  private openSession(sessionId: string): Stripe.Checkout.Session {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== "open") throw new Error(`fake account: no open session ${sessionId}`);
    return session;
  }

  /** A completed session: a new one, or `into`, the open one being paid, keeping its id, secret and terms. */
  private completeInto(into: string | undefined, fresh: Stripe.Checkout.Session): Stripe.Checkout.Session {
    if (!into) {
      this.sessions.set(fresh.id, fresh);
      return fresh;
    }
    const open = this.openSession(into);
    const { id: _id, metadata: _metadata, created: _created, ...outcome } = fresh;
    return Object.assign(open, outcome);
  }

  /** The charge that paid a PaymentIntent: the latest succeeded one. */
  paidChargeOf(paymentIntentId: string): Stripe.Charge {
    const found = [...this.charges.values()].filter((c) => c.payment_intent === paymentIntentId && c.status === "succeeded");
    const charge = found[found.length - 1];
    if (!charge) throw new Error(`fake account: no paid charge for ${paymentIntentId}`);
    return charge;
  }

  /** The PaymentIntent that paid an invoice. */
  paymentIntentOfInvoice(invoiceId: string): string {
    return this.invoicePayments.get(invoiceId)![0]!.payment.payment_intent as string;
  }

  /** A refund of `amount` (default: what remains) on the charge that paid `paymentIntentId`. Events: `charge.refunded`, `refund.created`. */
  refund(paymentIntentId: string, amount?: number): { refund: Stripe.Refund; events: Stripe.Event[] } {
    const charge = this.paidChargeOf(paymentIntentId);
    const value = amount ?? charge.amount - charge.amount_refunded;
    const refund = {
      id: this.id("re"), object: "refund", amount: value, charge: charge.id, created: this.now, currency: "usd",
      metadata: {}, payment_intent: paymentIntentId, status: "succeeded",
    } as unknown as Stripe.Refund;
    this.refunds.set(refund.id, refund);
    charge.amount_refunded += value;
    charge.refunded = charge.amount_refunded >= charge.amount;
    return { refund, events: [this.emit("charge.refunded", charge), this.emit("refund.created", refund)] };
  }

  /** A dispute opened on the charge that paid `paymentIntentId`. Event: `charge.dispute.created`. */
  openDispute(paymentIntentId: string): { dispute: Stripe.Dispute; events: Stripe.Event[] } {
    const charge = this.paidChargeOf(paymentIntentId);
    const dispute = {
      id: this.id("dp"), object: "dispute", amount: charge.amount, charge: charge.id, created: this.now,
      currency: "usd", is_charge_refundable: false, livemode: this.livemode, metadata: {},
      payment_intent: paymentIntentId, reason: "fraudulent", status: "needs_response",
    } as unknown as Stripe.Dispute;
    this.disputes.set(dispute.id, dispute);
    charge.disputed = true;
    return { dispute, events: [this.emit("charge.dispute.created", dispute)] };
  }

  /** A dispute decided: `won` or `lost`. Event: `charge.dispute.closed`. */
  closeDispute(disputeId: string, status: "won" | "lost"): Stripe.Event[] {
    const dispute = this.disputes.get(disputeId)!;
    const before = dispute.status;
    dispute.status = status;
    return [this.emit("charge.dispute.closed", dispute, { status: before })];
  }

  // ── The catalogue's writes (Phase 17, Plan 2, B5: apply) ─────────────────

  /** Creates already answered, by idempotency key, as Stripe replays a create with the same key. */
  private readonly catalogueIdempotent = new Map<string, string>();
  /** Every catalogue write made, in order, for tests to read. */
  readonly catalogueWrites: Array<{ op: string; id: string; params: Record<string, unknown> }> = [];

  private invalid(message: string): Error {
    return Object.assign(new Error(message), { type: "StripeInvalidRequestError", rawType: "invalid_request_error", statusCode: 400 });
  }

  createProduct(params: Stripe.ProductCreateParams, idempotencyKey?: string): Stripe.Product {
    const replay = idempotencyKey ? this.catalogueIdempotent.get(idempotencyKey) : undefined;
    if (replay) return this.products.get(replay)!;
    const id = this.id("prod");
    const product = {
      id, object: "product", active: params.active ?? true, created: this.now, default_price: null,
      description: params.description ?? null, images: [], livemode: this.livemode, marketing_features: [],
      metadata: { ...(params.metadata as Record<string, string> | undefined) }, name: params.name,
      package_dimensions: null, shippable: null, tax_code: null, type: "service", unit_label: null, updated: this.now, url: null,
    } as unknown as Stripe.Product;
    this.products.set(id, product);
    if (idempotencyKey) this.catalogueIdempotent.set(idempotencyKey, id);
    this.catalogueWrites.push({ op: "products.create", id, params: params as unknown as Record<string, unknown> });
    return product;
  }

  createPrice(params: Stripe.PriceCreateParams, idempotencyKey?: string): Stripe.Price {
    const replay = idempotencyKey ? this.catalogueIdempotent.get(idempotencyKey) : undefined;
    if (replay) return this.prices.get(replay)!;
    const productId = params.product as string;
    if (!this.products.has(productId)) throw this.invalid(`No such product: '${productId}'`);
    const id = this.id("price");
    const r = params.recurring;
    const amount = params.unit_amount ?? 0;
    const price = {
      id, object: "price", active: params.active ?? true, billing_scheme: "per_unit", created: this.now,
      currency: params.currency, custom_unit_amount: null, livemode: this.livemode, lookup_key: null, metadata: {},
      nickname: null, product: productId,
      recurring: r ? { interval: r.interval, interval_count: r.interval_count ?? 1, meter: null, trial_period_days: null, usage_type: r.usage_type ?? "licensed" } : null,
      tax_behavior: "unspecified", tiers_mode: null, transform_quantity: null,
      type: r ? "recurring" : "one_time", unit_amount: amount, unit_amount_decimal: String(amount),
    } as unknown as Stripe.Price;
    this.prices.set(id, price);
    if (idempotencyKey) this.catalogueIdempotent.set(idempotencyKey, id);
    this.catalogueWrites.push({ op: "prices.create", id, params: params as unknown as Record<string, unknown> });
    return price;
  }

  /** Archive or restore a price; Stripe refuses to archive a product's default price. */
  updatePrice(id: string, params: Stripe.PriceUpdateParams): Stripe.Price {
    const price = this.prices.get(id);
    if (!price) throw Object.assign(this.invalid(`No such price: '${id}'`), { statusCode: 404, code: "resource_missing" });
    if (params.active === false) {
      const product = this.products.get(price.product as string);
      if (product?.default_price === id) throw this.invalid("This price cannot be archived because it is the default price of its product.");
    }
    if (typeof params.active === "boolean") price.active = params.active;
    this.catalogueWrites.push({ op: "prices.update", id, params: params as unknown as Record<string, unknown> });
    return price;
  }

  /** Archive a product, or move its default price, which must be an active price of the product. */
  updateProduct(id: string, params: Stripe.ProductUpdateParams): Stripe.Product {
    const product = this.products.get(id);
    if (!product) throw Object.assign(this.invalid(`No such product: '${id}'`), { statusCode: 404, code: "resource_missing" });
    if (typeof params.default_price === "string") {
      const price = this.prices.get(params.default_price);
      if (!price || price.product !== id || !price.active) throw this.invalid(`The default price must be an active price of product '${id}'.`);
      product.default_price = params.default_price;
    }
    if (typeof params.active === "boolean") product.active = params.active;
    product.updated = this.now;
    this.catalogueWrites.push({ op: "products.update", id, params: params as unknown as Record<string, unknown> });
    return product;
  }

  // ── Reads, as the application's Stripe client answers them ─────────────────

  /**
   * Fail the next `times` reads of one kind (`"subscription"`, `"invoice"`,
   * `"payment_intent"`, …) with a Stripe API error, as a Stripe outage
   * mid-processing would. The fake driver consults it on every retrieve.
   */
  failNextReads(kind: string, times = 1): void {
    this.faults.set(kind, (this.faults.get(kind) ?? 0) + times);
  }
  /** Whether the next read of `kind` fails; consumes one fault. */
  takeFault(kind: string): boolean {
    const left = this.faults.get(kind) ?? 0;
    if (left <= 0) return false;
    this.faults.set(kind, left - 1);
    return true;
  }

  /** Stripe's newest-first order, by creation then by insertion. */
  private newestFirst<T extends { created: number }>(items: T[]): T[] {
    return items.map((item, i) => ({ item, i })).sort((a, b) => b.item.created - a.item.created || b.i - a.i).map((x) => x.item);
  }

  listEvents(created: { gte?: number; lte?: number } = {}): Stripe.Event[] {
    return this.newestFirst(this.events.filter((e) =>
      (created.gte === undefined || e.created >= created.gte) && (created.lte === undefined || e.created <= created.lte)));
  }

  listInvoices(params: { subscription?: string; customer?: string; status?: string }): Stripe.Invoice[] {
    return this.newestFirst([...this.invoices.values()].filter((inv) =>
      (!params.subscription || (inv.parent as { subscription_details?: { subscription?: string } } | null)?.subscription_details?.subscription === params.subscription)
      && (!params.customer || inv.customer === params.customer)
      && (!params.status || inv.status === params.status)));
  }

  listCharges(params: { payment_intent?: string; customer?: string }): Stripe.Charge[] {
    return this.newestFirst([...this.charges.values()].filter((c) =>
      (!params.payment_intent || c.payment_intent === params.payment_intent) && (!params.customer || c.customer === params.customer)));
  }

  listRefunds(params: { payment_intent?: string; charge?: string }): Stripe.Refund[] {
    return this.newestFirst([...this.refunds.values()].filter((r) =>
      (!params.payment_intent || r.payment_intent === params.payment_intent) && (!params.charge || r.charge === params.charge)));
  }

  listDisputes(params: { payment_intent?: string; charge?: string }): Stripe.Dispute[] {
    return this.newestFirst([...this.disputes.values()].filter((d) =>
      (!params.payment_intent || d.payment_intent === params.payment_intent) && (!params.charge || d.charge === params.charge)));
  }

  listSubscriptions(params: { customer?: string; status?: string }): Stripe.Subscription[] {
    const all = [...this.subscriptions.values()].filter((s) => !params.customer || s.customer === params.customer);
    // Stripe's default excludes cancelled subscriptions; `status: "all"` includes them.
    const filtered = params.status === "all" ? all
      : params.status ? all.filter((s) => s.status === params.status)
      : all.filter((s) => s.status !== "canceled");
    return this.newestFirst(filtered);
  }

  listSessions(params: { customer?: string; payment_intent?: string; subscription?: string; status?: string; created?: { gte?: number; lte?: number } }): Stripe.Checkout.Session[] {
    return this.newestFirst([...this.sessions.values()].filter((s) =>
      (!params.customer || s.customer === params.customer)
      && (!params.payment_intent || s.payment_intent === params.payment_intent)
      && (!params.subscription || s.subscription === params.subscription)
      && (!params.status || s.status === params.status)
      && (params.created?.gte === undefined || s.created >= params.created.gte)
      && (params.created?.lte === undefined || s.created <= params.created.lte)));
  }

  subscriptionItems(subscriptionId: string): Stripe.SubscriptionItem[] {
    return this.subscriptions.get(subscriptionId)?.items.data ?? [];
  }
}
