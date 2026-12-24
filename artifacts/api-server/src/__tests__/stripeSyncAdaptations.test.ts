/**
 * The preview-invoice mirror adaptation (Issue #1244, increment 1; Q40: 1).
 *
 * Stripe's `invoice.upcoming` carries an invoice with no id. The library's
 * mirror upserts it into `stripe.invoices`, whose primary key is generated from
 * `_raw_data->>'id'`, so the insert fails — and since the library mirrors inside
 * `processWebhook`, every live renewal reminder was rejected. These tests run
 * the real library against the test database: the unadapted instance fails on
 * the real table (the bug), the adapted one skips only that shape, the
 * signature check is untouched, and other handlers keep their mirror.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { StripeSync, runMigrations } from "stripe-replit-sync";
import { adaptStripeSync, isIdlessUpcomingInvoice } from "../lib/stripeSyncAdaptations.js";

const WEBHOOK_SECRET = "whsec_adaptation_test";
const ACCOUNT = "acct_adaptation_test";
const built: StripeSync[] = [];

function newSync(): StripeSync {
  const sync = new StripeSync({
    poolConfig: { connectionString: process.env.DATABASE_URL!, max: 1 },
    stripeSecretKey: "sk_test_adaptation_never_sent",
    stripeWebhookSecret: WEBHOOK_SECRET,
  });
  // The account the mirror writes under, without an API round-trip.
  (sync as unknown as { cachedAccount: { id: string } }).cachedAccount = { id: ACCOUNT };
  built.push(sync);
  return sync;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("stripeSyncAdaptations", () => {
// The `stripe` schema is the library's, not ours: a per-worker test database is
// cloned from `public` only, so build the mirror's tables here, as
// stripeFakeDriver.test.ts does.
before(async () => {
  await runMigrations({ databaseUrl: process.env.DATABASE_URL! });
});

after(async () => {
  for (const s of built) {
    await (s as unknown as { postgresClient: { pool: { end: () => Promise<void> } } }).postgresClient.pool.end();
  }
});

/** The shape of the stuck production event (evt_1UejZR…): the invoice object has no `id`. */
function upcomingEvent(invoiceId?: string): Stripe.Event {
  return {
    id: `evt_test_${randomUUID().slice(0, 8)}`,
    object: "event",
    type: "invoice.upcoming",
    livemode: false,
    created: 1795387757,
    api_version: "2026-03-25.dahlia",
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        object: "invoice",
        ...(invoiceId ? { id: invoiceId } : {}),
        billing_reason: "upcoming",
        customer: "cus_adaptation_test",
        amount_due: 399,
        currency: "usd",
        status: "draft",
        lines: { object: "list", data: [], has_more: false, total_count: 0, url: "/v1/invoices/upcoming/lines" },
      },
    },
  } as unknown as Stripe.Event;
}

function signed(event: Stripe.Event, secret = WEBHOOK_SECRET): { payload: Buffer; signature: string } {
  const payload = JSON.stringify(event);
  const signature = new Stripe("sk_test_unused").webhooks.generateTestHeaderString({ payload, secret });
  return { payload: Buffer.from(payload), signature };
}

describe("preview-invoice mirror adaptation", () => {
  it("recognises only an invoice.upcoming whose invoice has no id", () => {
    assert.equal(isIdlessUpcomingInvoice(upcomingEvent()), true);
    assert.equal(isIdlessUpcomingInvoice(upcomingEvent("in_123")), false);
    assert.equal(isIdlessUpcomingInvoice({ type: "invoice.paid", data: { object: { object: "invoice" } } }), false);
    assert.equal(isIdlessUpcomingInvoice(null), false);
  });

  it("without the adaptation the library cannot mirror the event (the bug, on the real table)", async () => {
    const sync = newSync();
    // Measured: `null value in column "id" of relation "invoices" violates not-null constraint`.
    await assert.rejects(sync.processEvent(upcomingEvent()), (err: unknown) => (err as { code?: string }).code === "23502");
  });

  it("with the adaptation the id-less preview is skipped, and no invoice row is written", async () => {
    const sync = newSync();
    assert.equal(adaptStripeSync(sync), true);
    let upserts = 0;
    (sync as unknown as { upsertInvoices: () => Promise<unknown[]> }).upsertInvoices = async () => {
      upserts++;
      return [];
    };
    await sync.processEvent(upcomingEvent());
    assert.equal(upserts, 0);
  });

  it("an invoice.upcoming that does carry an id still reaches the library's invoice mirror", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    const seen: unknown[] = [];
    (sync as unknown as { upsertInvoices: (inv: unknown[]) => Promise<unknown[]> }).upsertInvoices = async (inv) => {
      seen.push(...inv);
      return [];
    };
    await sync.processEvent(upcomingEvent("in_has_an_id"));
    assert.equal(seen.length, 1);
    assert.equal((seen[0] as { id: string }).id, "in_has_an_id");
  });

  it("an entitlement summary (no top-level id) still reaches its mirror handler", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    const calls: string[] = [];
    const s = sync as unknown as Record<string, unknown>;
    s.deleteRemovedActiveEntitlements = async () => { calls.push("delete"); };
    s.upsertActiveEntitlements = async () => { calls.push("upsert"); return []; };
    await sync.processEvent({
      id: "evt_test_entitlements",
      object: "event",
      type: "entitlements.active_entitlement_summary.updated",
      livemode: false,
      created: 1795387757,
      data: {
        object: {
          object: "entitlements.active_entitlement_summary",
          customer: "cus_adaptation_test",
          livemode: false,
          entitlements: { object: "list", data: [{ id: "ent_1", object: "entitlements.active_entitlement" }], has_more: false, url: "" },
        },
      },
    } as unknown as Stripe.Event);
    assert.deepEqual(calls, ["delete", "upsert"]);
  });

  it("a correctly signed delivery of the id-less preview is accepted by processWebhook", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    const { payload, signature } = signed(upcomingEvent());
    await sync.processWebhook(payload, signature);
  });

  it("a forged signature on the same payload is still refused before any handler runs", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    let reached = false;
    const handlers = (sync as unknown as { eventHandlers: Record<string, unknown> }).eventHandlers;
    const wrapped = handlers["invoice.upcoming"] as (...a: unknown[]) => Promise<void>;
    handlers["invoice.upcoming"] = async (...a: unknown[]) => { reached = true; return wrapped(...a); };
    const { payload, signature } = signed(upcomingEvent(), "whsec_somebody_else");
    await assert.rejects(sync.processWebhook(payload, signature), /signature/i);
    assert.equal(reached, false);
  });
});

/** A checkout.session event whose session carries a form's payment secret, as an open embedded-form session does. */
function sessionEvent(sessionId: string): Stripe.Event {
  return {
    id: `evt_test_${randomUUID().slice(0, 8)}`,
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    created: 1797312605,
    api_version: "2026-08-26.dahlia",
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        mode: "subscription",
        ui_mode: "form",
        status: "complete",
        payment_status: "paid",
        client_secret: `${sessionId}_secret_never_mirrored`,
        customer: "cus_adaptation_test",
        metadata: { userId: "user_adaptation_test" },
        created: 1797312605,
        livemode: false,
      },
    },
  } as unknown as Stripe.Event;
}

describe("form-session secret is kept out of the mirror (PLAN_OWN_CHECKOUT_PAGE.md, Phase 1)", () => {
  before(async () => {
    // Mirrored rows reference their account; the library writes it on a real sync.
    const sync = newSync();
    await (sync as unknown as { postgresClient: { upsertAccount: (a: { raw_data: { id: string } }, h: string) => Promise<unknown> } })
      .postgresClient.upsertAccount({ raw_data: { id: ACCOUNT } }, "hash_adaptation_test");
  });

  it("refuses to adapt a library with no session upsert, rather than mirror secrets silently", () => {
    assert.throws(() => adaptStripeSync({ eventHandlers: {} }), /upsertCheckoutSessions not found/);
  });

  async function mirroredRow(sync: StripeSync, sessionId: string) {
    const pool = (sync as unknown as { postgresClient: { pool: { query: (q: string, v: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> } } }).postgresClient.pool;
    const { rows } = await pool.query(
      `SELECT id, client_secret, _raw_data FROM stripe.checkout_sessions WHERE id = $1`,
      [sessionId],
    );
    return rows[0];
  }

  function quiet(sync: StripeSync): void {
    // Line items are fetched from Stripe after the session row is written; no network here.
    (sync as unknown as { fillCheckoutSessionsLineItems: () => Promise<void> }).fillCheckoutSessionsLineItems = async () => {};
  }

  it("without the adaptation the library stores the secret (the gap, on the real table)", async () => {
    const sync = newSync();
    quiet(sync);
    const id = `cs_test_unadapted_${randomUUID().slice(0, 8)}`;
    await sync.processEvent(sessionEvent(id));
    const row = await mirroredRow(sync, id);
    assert.equal(row.client_secret, `${id}_secret_never_mirrored`);
  });

  it("with the adaptation a delivered session is mirrored whole except its secret", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    quiet(sync);
    const id = `cs_test_adapted_${randomUUID().slice(0, 8)}`;
    await sync.processEvent(sessionEvent(id));
    const row = await mirroredRow(sync, id);
    assert.ok(row, "the session was mirrored");
    assert.equal(row.client_secret, null);
    const raw = row._raw_data as Record<string, unknown>;
    assert.equal("client_secret" in raw, false);
    assert.equal(raw.mode, "subscription");
    assert.equal(raw.payment_status, "paid");
    assert.deepEqual(raw.metadata, { userId: "user_adaptation_test" });
  });

  it("a backfill write (the list path) drops the secret too, and the caller's object is untouched", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    quiet(sync);
    const id = `cs_test_backfill_${randomUUID().slice(0, 8)}`;
    const session = (sessionEvent(id).data.object as unknown) as Record<string, unknown>;
    await (sync as unknown as { upsertCheckoutSessions: (s: unknown[], a: string, b: boolean) => Promise<unknown> })
      .upsertCheckoutSessions([session], ACCOUNT, false);
    const row = await mirroredRow(sync, id);
    assert.equal(row.client_secret, null);
    assert.equal(session.client_secret, `${id}_secret_never_mirrored`);
  });
});

/**
 * The payment-method sync (2026-12-15, David's admin Billing report: "Sync
 * failed: Payment Methods — No such customer"). The library asks Stripe about
 * every mirrored customer, every account's, and the first one Stripe no longer
 * has fails the whole step. Runs the real library against the test database,
 * with Stripe's list call stubbed.
 */
describe("payment-method sync adaptation", () => {
  const OTHER_ACCOUNT = "acct_adaptation_other";
  const tag = randomUUID().slice(0, 8);
  const live = `cus_live_${tag}`;
  const gone = `cus_gone_${tag}`;
  const elsewhere = `cus_elsewhere_${tag}`;
  const pm = `pm_${tag}`;

  function noSuchCustomer(customer: string): Error {
    return Object.assign(new Error(`No such customer: '${customer}'`), { type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 });
  }

  /** Stripe's list, stubbed: one card for `live`, "no such customer" for `gone`, an empty list otherwise. */
  function stubList(sync: StripeSync, asked: string[], fail: (customer: string) => Error | null = (c) => (c === gone ? noSuchCustomer(c) : null)) {
    (sync as unknown as { stripe: unknown }).stripe = {
      paymentMethods: {
        list: ({ customer }: { customer: string }) => {
          asked.push(customer);
          return (async function* () {
            const err = fail(customer);
            if (err) throw err;
            if (customer === live) yield { id: pm, object: "payment_method", customer: live, type: "card", created: 1795387757 };
          })();
        },
      },
    };
  }

  before(async () => {
    const sync = newSync();
    const pg = (sync as unknown as { postgresClient: { upsertAccount: (a: { raw_data: unknown }, hash: string) => Promise<void> } }).postgresClient;
    for (const id of [ACCOUNT, OTHER_ACCOUNT]) await pg.upsertAccount({ raw_data: { id, object: "account" } }, `hash_${id}`);
    const customer = (id: string) => ({ id, object: "customer", created: 1795387757 });
    await sync.upsertCustomers([customer(live), customer(gone)] as Stripe.Customer[], ACCOUNT);
    await sync.upsertCustomers([customer(elsewhere)] as Stripe.Customer[], OTHER_ACCOUNT);
  });

  it("without the adaptation one missing customer fails the whole step (the bug)", async () => {
    const sync = newSync();
    stubList(sync, []);
    await assert.rejects(sync.syncPaymentMethods(), (err: unknown) => (err as { code?: string }).code === "resource_missing");
  });

  it("with the adaptation the missing customer is skipped, the others sync, and only this account's customers are asked about", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    const asked: string[] = [];
    stubList(sync, asked);
    const result = await sync.syncPaymentMethods();
    assert.ok(asked.includes(live) && asked.includes(gone), "this account's customers are asked about");
    assert.ok(!asked.includes(elsewhere), "another account's customer is not");
    assert.ok(result.synced >= 1);
    const pg = (sync as unknown as { postgresClient: { query: (t: string, v: unknown[]) => Promise<{ rows: Array<{ customer: string }> }> } }).postgresClient;
    const { rows } = await pg.query(`select customer from "stripe"."payment_methods" where id = $1`, [pm]);
    assert.deepEqual(rows, [{ customer: live }]);
  });

  it("any other Stripe error still fails the step", async () => {
    const sync = newSync();
    adaptStripeSync(sync);
    const outage = Object.assign(new Error("Stripe is down"), { type: "StripeAPIError", statusCode: 500 });
    stubList(sync, [], (c) => (c === live ? outage : null));
    await assert.rejects(sync.syncPaymentMethods(), /Stripe is down/);
  });
});
});
