/**
 * The fake Stripe driver (#566, plan `docs/plans/PLAN_STRIPE_FAKE.md`).
 *
 * A credential-free Stripe for CI and local runs: the read path — account
 * verification, managed-webhook registration, backfill into the `stripe.*`
 * mirror, the catalog — works against a small fixed catalog, and nothing here
 * can reach a real Stripe account.
 *
 * Why it is safe by construction rather than by configuration:
 *
 *   - It holds no credential. Its "keys" are fixed placeholders, and selecting
 *     it with any real Stripe key in the environment refuses to boot
 *     (`doubleSelection.ts`, the `STRIPE_BACKEND` row).
 *   - It never imports the real driver or `stripeRawClient.ts`, so there is no
 *     code path from here to an environment credential or the live SDK client.
 *     (Checked by a test of this module's import closure.)
 *   - The sync library's own SDK client is built with the placeholder key and
 *     replaced by this fake before the build is returned. Were the swap ever
 *     missed, the placeholder reaches no account.
 *   - It runs only on a database created for it (`stripeDatabasePartition.ts`).
 *
 * What it does, by kind of call (plan decision 11):
 *
 *   - catalog reads → the fixture in `stripeFakeFixture.ts`;
 *   - list reads of resources it does not model → empty, which is true of an
 *     account with no customers;
 *   - webhook endpoints → held in memory. Retrieving one it does not hold answers
 *     `resource_missing` (404), as Stripe does — the response the sync library
 *     treats as "recreate", so a restart re-registers instead of failing setup;
 *   - payment state → a `FakeStripeAccount` a test installs
 *     (`stripeFakeAccount.ts`, launch Phase 10 increment 1): its customers,
 *     sessions, subscriptions, invoices, payments, charges, refunds, disputes
 *     and events answer every retrieve and list, and its signed deliveries
 *     pass the webhook's signature check. With none installed, those reads
 *     answer as an account with no customers, as before;
 *   - payment mutations the application makes → `StripeFakeUnsupportedError`,
 *     never a fabricated success: money moves only through the account's
 *     scenario methods;
 *   - any member it does not implement at all → `StripeFakeUnsupportedError`
 *     naming the member, which is how a library upgrade that calls something new
 *     fails loudly instead of quietly.
 *
 * Test mode only by default: live mode is "unconfigured", so the existing
 * toggle refusal applies (plan decision 8). A test can have it answer as a
 * live-mode account too (`__setFakeLiveModeForTests`; launch Phase 10,
 * increment 2, plan section C), with live placeholders of its own, so a switch
 * between the modes is proven in CI with no credential.
 */
import type Stripe from "stripe";
import type { StripeApi } from "./stripeApi.js";
import type { StripeDriver } from "./stripeDriverTypes.js";
import { STRIPE_API_VERSION } from "./stripeApiVersion.js";
import { StripeFakeUnsupportedError } from "./stripeFakeErrors.js";
import { FAKE_ACCOUNT_ID, FAKE_PRICES, FAKE_PRODUCTS } from "./stripeFakeFixture.js";
import { getSiteBaseUrl } from "./siteUrl.js";
import type { FakeStripeAccount } from "./stripeFakeAccount.js";
import { constructFakeEvent } from "./stripeFakeSignature.js";

/** A placeholder, not a credential: it identifies the fake and reaches no account. */
export const FAKE_SECRET_KEY = "sk_test_fake_double_reaches_no_account";
const FAKE_PUBLISHABLE_KEY = "pk_test_fake_double";
/** The fake's configured webhook signing secret: a placeholder, like the key. */
export const FAKE_WEBHOOK_SECRET = "whsec_fake_double_placeholder";
/** The endpoint the fake account's "operator" provisioned, named as an operator names theirs. */
export const FAKE_WEBHOOK_ENDPOINT_ID = "we_fake_operator_provisioned";
/** Live mode's placeholders, answered only while a test has the fake answer as a live-mode account. */
export const FAKE_LIVE_SECRET_KEY = "sk_fake_live_double_reaches_no_account";
const FAKE_LIVE_PUBLISHABLE_KEY = "pk_fake_live_double";
export const FAKE_LIVE_WEBHOOK_SECRET = "whsec_fake_double_live_placeholder";
export const FAKE_LIVE_WEBHOOK_ENDPOINT_ID = "we_fake_operator_provisioned_live";

/**
 * Whether the fake also answers as a live-mode account. Off unless a test turns
 * it on: the dev app and CI otherwise see a test-mode-only fake, as before.
 */
let answersLive = false;
export function __setFakeLiveModeForTests(on: boolean): () => void {
  const previous = answersLive;
  answersLive = on;
  return () => { answersLive = previous; };
}

const NEXT_INCREMENT = "payment flows on the fake arrive with the event-channel increment (#566 next)";

// ── Response shapes ─────────────────────────────────────────────────────────

function respond<T>(value: T): Promise<Stripe.Response<T>> {
  return Promise.resolve(value as Stripe.Response<T>);
}

/** Stripe's `resource_missing`, with the fields the sync library inspects. */
function resourceMissing(kind: string, id: string): Error {
  return Object.assign(new Error(`No such ${kind}: '${id}'`), {
    type: "StripeInvalidRequestError",
    rawType: "invalid_request_error",
    statusCode: 404,
    code: "resource_missing",
  });
}

function refuse(member: string): Promise<never> {
  return Promise.reject(new StripeFakeUnsupportedError(member, NEXT_INCREMENT));
}

/**
 * Stripe's list result: awaitable for one page, and async-iterable over every
 * item (the sync library consumes lists with `for await`).
 */
function list<T extends { id: string }>(items: readonly T[], params?: unknown): Stripe.ApiListPromise<T> {
  // `params` is whatever the caller passed first — list params or, in the
  // SDK's other overload, request options — so only pagination is read from it.
  const p = (params ?? {}) as { limit?: unknown; starting_after?: unknown };
  const after = typeof p.starting_after === "string" ? p.starting_after : undefined;
  const from = after ? items.findIndex((i) => i.id === after) + 1 : 0;
  const limit = typeof p.limit === "number" ? p.limit : 10;
  const page = items.slice(from, from + limit);
  const result = { object: "list", data: page, has_more: from + limit < items.length, url: "/v1/fake" };
  const rest = items.slice(from)[Symbol.iterator]();
  const iterator = {
    next: async () => rest.next(),
    [Symbol.asyncIterator]() {
      return this;
    },
    autoPagingEach: async (onItem: (item: T) => unknown) => {
      for (const item of items.slice(from)) if ((await onItem(item)) === false) break;
    },
    autoPagingToArray: async (opts: { limit: number }) => items.slice(from, from + opts.limit),
  };
  return Object.assign(Promise.resolve(result), iterator) as unknown as Stripe.ApiListPromise<T>;
}

/** An empty list of `T` — true of an account with no customers, invoices or charges. */
const empty = <T extends { id: string }>(params?: unknown) => list<T>([], params);

// ── State ───────────────────────────────────────────────────────────────────

/**
 * The endpoint an operator provisioned on the fake account, as one is on a real
 * account: enabled, at this server's own webhook URL, subscribed to every event.
 * The fake holds no other endpoint and implements only `retrieve`: nothing in
 * this application creates, replaces or deletes one, so any attempt reaches the
 * fake's refusal by name. A test reshapes it (disabled, elsewhere, gone)
 * through `__setFakeOperatorWebhookEndpointForTests`, and `null` restores it.
 */
type OperatorEndpointOverride = Partial<Pick<Stripe.WebhookEndpoint, "status" | "url" | "enabled_events">> | "missing" | null;
let operatorEndpointOverride: OperatorEndpointOverride = null;
export function __setFakeOperatorWebhookEndpointForTests(next: OperatorEndpointOverride): void {
  operatorEndpointOverride = next;
}

/**
 * Other destinations on the fake account: none unless a test adds some, to
 * show the delivery check refusing an account another destination can read
 * (PLAN_OPS_CANARY.md, "Isolation gate"). `null` restores none.
 */
let extraWebhookEndpoints: Stripe.WebhookEndpoint[] = [];
let extraEventDestinations: Array<Record<string, unknown>> = [];
export function __setFakeOtherDestinationsForTests(next: { webhookEndpoints?: Partial<Stripe.WebhookEndpoint>[]; eventDestinations?: Array<Record<string, unknown>> } | null): void {
  extraWebhookEndpoints = (next?.webhookEndpoints ?? []).map((e, i) => ({
    id: `we_fake_other_${i}`, object: "webhook_endpoint", enabled_events: ["*"], livemode: false, metadata: {},
    status: "enabled", url: "https://elsewhere.example/webhook", ...e,
  }) as Stripe.WebhookEndpoint);
  extraEventDestinations = next?.eventDestinations ?? [];
}

function operatorEndpoint(): Stripe.WebhookEndpoint | null {
  if (operatorEndpointOverride === "missing") return null;
  return {
    id: FAKE_WEBHOOK_ENDPOINT_ID,
    object: "webhook_endpoint",
    api_version: null,
    application: null,
    created: 0,
    description: "Provisioned by the operator",
    enabled_events: ["*"],
    livemode: false,
    metadata: {},
    status: "enabled",
    url: `${getSiteBaseUrl()}/api/stripe/webhook`,
    ...(operatorEndpointOverride ?? {}),
  } as Stripe.WebhookEndpoint;
}

function retrieveWebhookEndpoint(id: string): Promise<Stripe.Response<Stripe.WebhookEndpoint>> {
  const live = answersLive && id === FAKE_LIVE_WEBHOOK_ENDPOINT_ID;
  const endpoint = id === FAKE_WEBHOOK_ENDPOINT_ID || live ? operatorEndpoint() : null;
  const found = endpoint && live ? { ...endpoint, id, livemode: true } : endpoint;
  return found ? respond(found) : Promise.reject(resourceMissing("webhook_endpoint", id));
}

/**
 * Events the fake account holds, newest first, as Stripe lists them. Empty
 * unless a test seeds some: the event channel itself is a later increment.
 */
let fakeEvents: Stripe.Event[] = [];
export function __setFakeStripeEventsForTests(events: readonly Stripe.Event[]): void {
  fakeEvents = [...events].sort((a, b) => b.created - a.created);
}

/**
 * The payment state the fake answers from (launch Phase 10, increment 1). A
 * test installs one and removes it with `null`; with none, the account has no
 * customers and no payments, as before.
 */
let account_: FakeStripeAccount | null = null;
export function __setFakeStripeAccountForTests(next: FakeStripeAccount | null): void {
  account_ = next;
}

const asParams = (p?: unknown): Record<string, unknown> => ((p ?? {}) as Record<string, unknown>);

function listEvents(params?: unknown): Stripe.ApiListPromise<Stripe.Event> {
  const created = (asParams(params).created ?? {}) as { gte?: number; lte?: number };
  if (account_) return list(account_.listEvents(created), params);
  const inRange = fakeEvents.filter((e) =>
    (created.gte === undefined || e.created >= created.gte) && (created.lte === undefined || e.created <= created.lte));
  return list(inRange, params);
}

function retrieveEvent(id: string): Promise<Stripe.Response<Stripe.Event>> {
  return findById(account_ ? account_.events : fakeEvents, "event", id);
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Stripe's 500, when the installed account has a read of `kind` due to fail (`failNextReads`). */
function fault(kind: string, id: string): Error | null {
  return account_?.takeFault(kind)
    ? Object.assign(new Error(`Fake Stripe outage reading ${kind} '${id}'`), { type: "StripeAPIError", rawType: "api_error", statusCode: 500 })
    : null;
}

/** A retrieve answered from the installed account's map, else Stripe's 404. */
function fromAccount<T extends { id: string }>(kind: string, pick: (a: FakeStripeAccount) => Map<string, T>) {
  return (id: string): Promise<Stripe.Response<T>> => {
    const failed = fault(kind, id);
    if (failed) return Promise.reject(failed);
    const found = account_ ? pick(account_).get(id) : undefined;
    return found ? respond(clone(found)) : Promise.reject(resourceMissing(kind, id));
  };
}

/** A list answered from the installed account, else empty. */
function listFrom<T extends { id: string }>(read: (a: FakeStripeAccount, p: Record<string, unknown>) => T[]) {
  return (params?: unknown): Stripe.ApiListPromise<T> =>
    list(account_ ? read(account_, asParams(params)).map(clone) : [], params);
}

/**
 * A list filtered by a parent object answers Stripe's 404 when the installed
 * account has no such parent — measured on a Stripe test account 2026-12-04:
 * invoices by `subscription`, refunds and disputes by `payment_intent` each
 * answer "No such …", while charges by `payment_intent` answer an empty list.
 */
function listUnderParent<T extends { id: string }>(
  param: string, kind: string, parents: (a: FakeStripeAccount) => Map<string, unknown>,
  read: (a: FakeStripeAccount, p: Record<string, unknown>) => T[],
) {
  const answer = listFrom(read);
  return (params?: unknown): Stripe.ApiListPromise<T> => {
    const parent = asParams(params)[param];
    if (account_ && typeof parent === "string" && !parents(account_).has(parent)) {
      return Promise.reject(resourceMissing(kind, parent)) as Stripe.ApiListPromise<T>;
    }
    return answer(params);
  };
}

// Stripe's default omits cancelled subscriptions; `status: "all"` includes them.
const listSubscriptions = listFrom((a, p) => a.listSubscriptions(p as { customer?: string; status?: string }));

/** A list Stripe fails: awaiting it or paging through it rejects, as the SDK's does. */
function failingList<T>(err: Error): Stripe.ApiListPromise<T> {
  const rejected = Promise.reject(err);
  rejected.catch(() => undefined); // a caller that only iterates must not leave it unhandled
  return Object.assign(rejected, {
    [Symbol.asyncIterator]() { return { next: async () => { throw err; } }; },
    autoPagingEach: async () => { throw err; },
    autoPagingToArray: async () => { throw err; },
  }) as unknown as Stripe.ApiListPromise<T>;
}

/** A catalogue list, filtered by `active` as Stripe filters it. */
function catalogueList<T extends { id: string; active: boolean }>(
  kind: string, params: unknown, own: (a: FakeStripeAccount) => T[], fixture: readonly T[],
): Stripe.ApiListPromise<T> {
  const failed = fault("catalogue_list", kind);
  if (failed) return failingList<T>(failed);
  const active = asParams(params).active;
  const items = (account_ ? own(account_) : [...fixture]).map(clone);
  return list(typeof active === "boolean" ? items.filter((i) => i.active === active) : items, params);
}

const idempotencyKeyOf = (options: unknown): string | undefined => (options as { idempotencyKey?: string } | undefined)?.idempotencyKey;

/** A catalogue write on the installed account (apply, B5); a due `catalogue_write` fault is Stripe's 500. */
function catalogueWrite<T>(member: string, write: (a: FakeStripeAccount) => T): Promise<Stripe.Response<T>> {
  if (!account_) return refuse(member);
  const failed = fault("catalogue_write", member);
  if (failed) return Promise.reject(failed);
  try {
    return respond(clone(write(account_)));
  } catch (err) {
    return Promise.reject(err);
  }
}

/** A price, with its product expanded when the caller asks for `expand: ["product"]`, as Stripe does. */
async function retrievePrice(id: string, params?: unknown): Promise<Stripe.Response<Stripe.Price>> {
  const failed = fault("price", id);
  if (failed) throw failed;
  const own = account_?.prices.get(id);
  const price = own ? clone(own) : await findById(FAKE_PRICES, "price", id);
  const expand = (asParams(params).expand ?? []) as string[];
  if (expand.includes("product") && typeof price.product === "string") {
    return respond({ ...price, product: await retrieveProduct(price.product) } as Stripe.Price);
  }
  return respond(price);
}

function retrieveProduct(id: string): Promise<Stripe.Response<Stripe.Product>> {
  const failed = fault("product", id);
  if (failed) return Promise.reject(failed);
  const own = account_?.products.get(id);
  return own ? respond(clone(own)) : findById(FAKE_PRODUCTS, "product", id);
}

function findById<T extends { id: string }>(items: readonly T[], kind: string, id: string): Promise<Stripe.Response<T>> {
  const found = items.find((i) => i.id === id);
  return found ? respond(found) : Promise.reject(resourceMissing(kind, id));
}

const account = {
  id: FAKE_ACCOUNT_ID,
  object: "account",
  business_profile: { name: "Fake Stripe account (fixture)" },
  charges_enabled: false,
  country: "US",
  created: 1767225600,
  default_currency: "usd",
  details_submitted: true,
  email: null,
  metadata: {},
  payouts_enabled: false,
  type: "standard",
} as unknown as Stripe.Account;

// ── The application contract ────────────────────────────────────────────────

/**
 * Typed as `StripeApi`, so adding a member to that contract is a type error
 * here until the fake implements it — the drift guard's second half.
 */
const appSurface: StripeApi = {
  accounts: { retrieve: () => respond(account) },
  balanceTransactions: { list: empty<Stripe.BalanceTransaction> },
  billingPortal: { sessions: { create: () => refuse("billingPortal.sessions.create") } },
  charges: {
    list: listFrom((a, p) => a.listCharges(p as { payment_intent?: string; customer?: string })),
    retrieve: fromAccount("charge", (a) => a.charges),
  },
  checkout: {
    sessions: {
      // Form sessions and their replay by idempotency key (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2).
      create: (params?: unknown, options?: unknown) => account_
        ? respond(clone(account_.createSession(params as Stripe.Checkout.SessionCreateParams, (options as { idempotencyKey?: string } | undefined)?.idempotencyKey)))
        : refuse("checkout.sessions.create"),
      expire: (id: string) => {
        if (!account_?.sessions.has(id)) return Promise.reject(resourceMissing("checkout.session", id));
        return respond(clone(account_.expireSession(id)));
      },
      list: listFrom((a, p) => a.listSessions(p as Parameters<FakeStripeAccount["listSessions"]>[0])),
      listLineItems: (id: string, params?: unknown) => listFrom((a) => a.sessionLines.get(id) ?? [])(params),
      retrieve: fromAccount("checkout.session", (a) => a.sessions),
    },
  },
  customers: {
    // A buyer's first checkout makes their customer (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2: the purchase starts run for real).
    // A customer with no member id (the delivery check's canary, PLAN_OPS_CANARY.md) is made with exactly the metadata given.
    create: (params?: unknown, options?: unknown) => {
      if (!account_) return refuse("customers.create");
      const metadata = (asParams(params).metadata ?? {}) as Record<string, string>;
      return respond(clone(metadata.userId === undefined
        ? account_.createTaggedCustomer(metadata, idempotencyKeyOf(options))
        : account_.createCustomer(String(metadata.userId))));
    },
    retrieve: fromAccount("customer", (a) => a.customers),
    // Only `metadata['key']:'value'` queries, the one form the delivery check sends.
    search: ((params?: unknown) => {
      if (!account_) return refuse("customers.search");
      const m = /^metadata\['([^']+)'\]:'([^']*)'$/.exec(String(asParams(params).query ?? ""));
      if (!m) return refuse("customers.search (only a metadata query)");
      const data = clone(account_.searchCustomersByMetadata(m[1]!, m[2]!));
      return Promise.resolve({ object: "search_result", data, has_more: false, next_page: null, url: "/v1/customers/search" });
    }) as unknown as StripeApi["customers"]["search"],
    update: (id: string, params?: unknown, options?: unknown) => {
      if (!account_) return refuse("customers.update");
      try {
        const metadata = (asParams(params).metadata ?? {}) as Record<string, string>;
        return respond(clone(account_.updateCustomerMetadata(id, metadata, idempotencyKeyOf(options))));
      } catch (err) {
        return Promise.reject(err);
      }
    },
  },
  disputes: {
    // A due `dispute_list` fault answers Stripe's 500, as a payment's dispute list can meet.
    list: (params?: unknown): Stripe.ApiListPromise<Stripe.Dispute> => {
      const failed = fault("dispute_list", String(asParams(params).payment_intent ?? ""));
      if (failed) return Promise.reject(failed) as Stripe.ApiListPromise<Stripe.Dispute>;
      return listUnderParent("payment_intent", "paymentintent", (a) => a.paymentIntents, (a, p) => a.listDisputes(p as { payment_intent?: string; charge?: string }))(params);
    },
    retrieve: fromAccount("dispute", (a) => a.disputes),
  },
  events: { list: listEvents, retrieve: retrieveEvent },
  invoicePayments: {
    // By invoice, or by the payment that paid it (`payment: { payment_intent }`), as Stripe filters.
    list: listFrom((a, p) => {
      if (p.invoice) return a.invoicePayments.get(String(p.invoice)) ?? [];
      const pi = (p.payment as { payment_intent?: string } | undefined)?.payment_intent;
      return pi ? [...a.invoicePayments.values()].flat().filter((x) => x.payment.payment_intent === pi) : [];
    }),
  },
  invoices: {
    createPreview: () => refuse("invoices.createPreview"),
    list: listUnderParent("subscription", "subscription", (a) => a.subscriptions, (a, p) => a.listInvoices(p as Parameters<FakeStripeAccount["listInvoices"]>[0])),
    listLineItems: (id: string, params?: unknown) =>
      listFrom((a) => (a.invoices.get(id)?.lines.data ?? []) as Stripe.InvoiceLineItem[])(params),
    retrieve: fromAccount("invoice", (a) => a.invoices),
  },
  paymentIntents: { retrieve: fromAccount("payment_intent", (a) => a.paymentIntents) },
  // The catalogue comparison's reads (Phase 17, Plan 2, B3): the installed
  // account's catalogue, else the read-path fixture's; a due `catalogue_list`
  // fault answers Stripe's 500. A fake account sells through no payment link.
  paymentLinks: {
    list: (params?: unknown) => account_ ? list([...account_.paymentLinks.values()].map(clone), params) : empty<Stripe.PaymentLink>(params),
    listLineItems: (id: string, params?: unknown) => list((account_?.paymentLinkLines.get(id) ?? []).map(clone), params),
  },
  // Apply's writes (B5): on the installed account, a due `catalogue_write` fault answering Stripe's 500;
  // with no account installed they refuse, as every other mutation does.
  prices: {
    create: (params?: unknown, options?: unknown) => catalogueWrite("prices.create", (a) => a.createPrice(params as Stripe.PriceCreateParams, idempotencyKeyOf(options))),
    list: (params?: unknown) => catalogueList("price", params, (a) => [...a.prices.values()], FAKE_PRICES),
    retrieve: retrievePrice,
    update: (id: string, params?: unknown) => catalogueWrite("prices.update", (a) => a.updatePrice(id, (params ?? {}) as Stripe.PriceUpdateParams)),
  },
  products: {
    create: (params?: unknown, options?: unknown) => catalogueWrite("products.create", (a) => a.createProduct(params as Stripe.ProductCreateParams, idempotencyKeyOf(options))),
    list: (params?: unknown) => catalogueList("product", params, (a) => [...a.products.values()], FAKE_PRODUCTS),
    retrieve: retrieveProduct,
    update: (id: string, params?: unknown) => catalogueWrite("products.update", (a) => a.updateProduct(id, (params ?? {}) as Stripe.ProductUpdateParams)),
  },
  refunds: { list: listUnderParent("payment_intent", "payment_intent", (a) => a.paymentIntents, (a, p) => a.listRefunds(p as { payment_intent?: string; charge?: string })) },
  subscriptionItems: {
    list: listFrom((a, p) => a.subscriptionItems(String(p.subscription))),
  },
  subscriptions: {
    cancel: () => refuse("subscriptions.cancel"),
    // A due `subscription_list` fault answers Stripe's 500, as a membership checkout's check can meet.
    list: (params?: unknown): Stripe.ApiListPromise<Stripe.Subscription> => {
      const failed = fault("subscription_list", String(asParams(params).customer ?? ""));
      if (failed) return Promise.reject(failed) as Stripe.ApiListPromise<Stripe.Subscription>;
      return listSubscriptions(params);
    },
    retrieve: fromAccount("subscription", (a) => a.subscriptions),
    update: () => refuse("subscriptions.update"),
  },
  webhookEndpoints: {
    retrieve: retrieveWebhookEndpoint,
    list: (params?: unknown) => {
      const endpoint = operatorEndpoint();
      return list([...(endpoint ? [endpoint] : []), ...extraWebhookEndpoints], params);
    },
  },
  // The same destinations as Stripe's newer list shows them: the operator's endpoint, and any a test adds.
  v2: {
    core: {
      eventDestinations: {
        list: (() => {
          const endpoint = operatorEndpoint();
          const all = [...(endpoint ? [endpoint] : []), ...extraWebhookEndpoints].map((e) => ({
            id: e.id, object: "v2.core.event_destination", type: "webhook_endpoint", status: e.status === "enabled" ? "enabled" : "disabled",
            enabled_events: e.enabled_events, livemode: e.livemode, metadata: {},
          }));
          return Promise.resolve({ data: [...all, ...extraEventDestinations], next_page_url: null, previous_page_url: null });
        }) as unknown as StripeApi["v2"]["core"]["eventDestinations"]["list"],
      },
    },
  },
};

// ── What the sync library calls on its read path ────────────────────────────

/**
 * Outside the compiler's reach (the library is compiled JS), so held only to
 * what the boot sequence and backfill exercise; anything else refuses by name.
 */
const librarySurface = {
  // Signature verification of a delivery, as the SDK does it: pure crypto with
  // the configured signing secret (`stripeFakeAccount.ts`), never a network call.
  webhooks: { constructEventAsync: constructFakeEvent },
  products: { list: (params?: unknown) => list(FAKE_PRODUCTS, params), retrieve: (id: string) => retrieveProduct(id) },
  // `retrieve`: the mirror's refresh of one price or product after apply (`syncSingleEntity`, B5).
  prices: { list: (params?: unknown) => list(FAKE_PRICES, params), retrieve: (id: string) => retrievePrice(id) },
  plans: { list: empty },
  customers: { list: listFrom((a) => [...a.customers.values()]) },
  subscriptions: { list: listSubscriptions },
  subscriptionSchedules: { list: empty },
  setupIntents: { list: empty },
  paymentMethods: { list: empty },
  paymentIntents: { list: listFrom((a) => [...a.paymentIntents.values()]) },
  taxIds: { list: empty },
  creditNotes: { list: empty },
  radar: { earlyFraudWarnings: { list: empty } },
};

// ── Assembly ────────────────────────────────────────────────────────────────

type Surface = { [key: string]: unknown };

function merge(a: Surface, b: Surface): Surface {
  const out: Surface = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const existing = out[key];
    out[key] =
      existing && typeof existing === "object" && value && typeof value === "object"
        ? merge(existing as Surface, value as Surface)
        : value;
  }
  return out;
}

/** Properties a runtime probes without meaning to call Stripe; answering them `undefined` is not a refusal. */
const INTROSPECTION = new Set(["then", "toJSON", "constructor", "inspect", "asymmetricMatch", "$$typeof"]);

/**
 * A member the fake does not have: calling it refuses by name, and so does
 * anything reached through it — `webhooks.constructEventAsync` refuses as that,
 * not as a TypeError about `undefined`.
 */
function missing(name: string): unknown {
  return new Proxy(() => {}, {
    apply: () => refuse(name),
    get: (_fn, prop) =>
      typeof prop === "symbol" || INTROSPECTION.has(prop) ? undefined : missing(`${name}.${prop}`),
  });
}

/** Refuse, by dotted name, any member the fake does not implement — at any depth. */
function guarded(target: Surface, path: string): Surface {
  return new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === "symbol" || INTROSPECTION.has(prop)) return Reflect.get(obj, prop);
      const name = path ? `${path}.${prop}` : prop;
      if (!(prop in obj)) return missing(name);
      const value = obj[prop];
      return value && typeof value === "object" ? guarded(value as Surface, name) : value;
    },
  });
}

// The application surface is laid over the library's, so where both name a
// member the application's (account-backed) one answers.
const fakeClient = guarded(merge(librarySurface, appSurface as unknown as Surface), "") as unknown as StripeApi;

// ── The driver ──────────────────────────────────────────────────────────────

function testModeOnly(liveMode: boolean): void {
  if (liveMode && !answersLive) {
    throw new Error(
      "Stripe credentials not configured — the fake Stripe driver is test-mode only (active mode: live).",
    );
  }
}

/** One of the fake's own placeholders: the live one only while the fake answers as a live-mode account. */
function isFakeKey(secretKey: string): boolean {
  return secretKey === FAKE_SECRET_KEY || (answersLive && secretKey === FAKE_LIVE_SECRET_KEY);
}

export const fakeStripeDriver: StripeDriver = {
  kind: "fake",

  settingNames() {
    return {
      secret: "the fake Stripe driver's placeholder key",
      publishable: "the fake Stripe driver's placeholder key",
      account: "the fake Stripe account",
      webhookSecret: "the fake Stripe driver's placeholder webhook secret",
      webhookEndpoint: "the fake account's operator-provisioned endpoint",
    };
  },

  configuredSecretKey(liveMode) {
    if (!liveMode) return FAKE_SECRET_KEY;
    return answersLive ? FAKE_LIVE_SECRET_KEY : undefined;
  },

  credentials(liveMode) {
    testModeOnly(liveMode);
    return liveMode
      ? { secretKey: FAKE_LIVE_SECRET_KEY, publishableKey: FAKE_LIVE_PUBLISHABLE_KEY }
      : { secretKey: FAKE_SECRET_KEY, publishableKey: FAKE_PUBLISHABLE_KEY };
  },

  webhookSecret(liveMode) {
    if (!liveMode) return FAKE_WEBHOOK_SECRET;
    return answersLive ? FAKE_LIVE_WEBHOOK_SECRET : null;
  },

  webhookEndpointId(liveMode) {
    if (!liveMode) return FAKE_WEBHOOK_ENDPOINT_ID;
    return answersLive ? FAKE_LIVE_WEBHOOK_ENDPOINT_ID : null;
  },

  expectedAccountId(liveMode) {
    return !liveMode || answersLive ? FAKE_ACCOUNT_ID : undefined;
  },

  createClient(secretKey) {
    // Only ever its own placeholders: a fake that was somehow handed a real key
    // refuses rather than pretending that key belongs to the fake account.
    if (!isFakeKey(secretKey)) {
      throw new StripeFakeUnsupportedError("createClient", "the fake driver accepts only its own placeholder key");
    }
    return fakeClient;
  },

  async buildSync({ secretKey, webhookSecret }) {
    if (!isFakeKey(secretKey)) {
      throw new StripeFakeUnsupportedError("buildSync", "the fake driver accepts only its own placeholder key");
    }
    const { StripeSync } = await import("stripe-replit-sync");
    const sync = new StripeSync({
      poolConfig: { connectionString: process.env.DATABASE_URL!, max: 2 },
      stripeSecretKey: secretKey,
      stripeApiVersion: STRIPE_API_VERSION,
      ...(webhookSecret ? { stripeWebhookSecret: webhookSecret } : {}),
    });
    // The library builds its own SDK client in its constructor, with no way to
    // inject one; it keeps it in a public `stripe` field that every later call
    // reads. Replacing it here, before the build is returned, means no call the
    // library makes can reach the network (plan decision 9).
    (sync as unknown as { stripe: unknown }).stripe = fakeClient;
    return sync;
  },

  credentialPresence() {
    return {
      secretKeyTest: true,
      secretKeyLive: answersLive,
      publishableKeyTest: true,
      publishableKeyLive: answersLive,
      webhookSecretTest: true,
      webhookSecretLive: answersLive,
      webhookEndpointTest: true,
      webhookEndpointLive: answersLive,
    };
  },
};
