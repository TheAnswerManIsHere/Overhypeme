/**
 * Operations watch, Phase 1 (plan `PLAN_OPS_CANARY.md`, Testing Plan): the
 * heartbeat end to end against the database, the Stripe fake driver and the
 * webhook's own processing. A canary event processed as Stripe's delivery
 * (`processAuthenticEvent(..., "webhook")`) passes the attempt; the same
 * event only replayed by an admin fails it; and no financial or entitlement
 * record changes on the way.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { count, eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@workspace/db";
import {
  creditLedgerTable,
  creditPurchasesTable,
  deliveryCheckResultsTable,
  membershipHistoryTable,
  stripeWebhookAuditTable,
} from "@workspace/db/schema";
import { auditCompletion, runHeartbeat, __forgetReportedForTests, type HeartbeatDeps } from "../lib/deliveryChecks/heartbeat.js";
import { readCheckRecord, writeCheckRecord } from "../lib/deliveryChecks/record.js";
import { CANARY_ATTEMPT_KEY, isDeliveryCheckEvent } from "../lib/deliveryChecks/table.js";
import { processAuthenticEvent } from "../lib/webhookHandlers.js";
import { FakeStripeAccount } from "../lib/stripeFakeAccount.js";
import {
  FAKE_SECRET_KEY,
  FAKE_WEBHOOK_ENDPOINT_ID,
  __setFakeOtherDestinationsForTests,
  __setFakeStripeAccountForTests,
  fakeStripeDriver,
} from "../lib/stripeFakeDriver.js";
import { FAKE_ACCOUNT_ID } from "../lib/stripeFakeFixture.js";
import { getSiteBaseUrl } from "../lib/siteUrl.js";

const CHECK = "stripe_heartbeat" as const;
const client = fakeStripeDriver.createClient(FAKE_SECRET_KEY);

async function financialCounts() {
  const [[ledger], [purchases], [history]] = await Promise.all([
    db.select({ n: count() }).from(creditLedgerTable),
    db.select({ n: count() }).from(creditPurchasesTable),
    db.select({ n: count() }).from(membershipHistoryTable),
  ]);
  return { ledger: ledger!.n, purchases: purchases!.n, history: history!.n };
}

function deps(now: () => Date, reports: string[]): HeartbeatDeps {
  return {
    now,
    environment: "development",
    processStartedAt: new Date(0),
    stripe: async () => ({ client, liveMode: false }),
    expectedAccountId: () => FAKE_ACCOUNT_ID,
    ownEndpoint: async () => ({ ok: true, endpointId: FAKE_WEBHOOK_ENDPOINT_ID, url: `${getSiteBaseUrl()}/api/stripe/webhook` }),
    isolationEstablished: (id) => id === FAKE_ACCOUNT_ID,
    read: () => readCheckRecord(CHECK),
    write: (patch) => writeCheckRecord(CHECK, patch),
    completion: (id) => auditCompletion(id),
    report: (source) => reports.push(source),
  };
}

describe("the heartbeat, through the fake Stripe account and the webhook's own processing", () => {
  let account: FakeStripeAccount;
  before(() => __setFakeOtherDestinationsForTests(null));
  beforeEach(async () => {
    __forgetReportedForTests();
    await db.delete(deliveryCheckResultsTable).where(eq(deliveryCheckResultsTable.checkId, CHECK));
    // The top of the current hour, so an attempt and its judgement fall in one scheduled hour.
    account = new FakeStripeAccount({ now: Math.floor(Date.now() / 3_600_000) * 3_600 });
    __setFakeStripeAccountForTests(account);
  });
  after(async () => {
    __setFakeStripeAccountForTests(null);
    __setFakeOtherDestinationsForTests(null);
    await db.delete(deliveryCheckResultsTable).where(eq(deliveryCheckResultsTable.checkId, CHECK));
  });

  const canaryEvent = (): Stripe.Event => {
    const e = account.events.filter((x) => x.type === "customer.updated").at(-1);
    assert.ok(e, "Stripe holds this hour's customer.updated");
    return e!;
  };

  it("passes when Stripe's signed delivery was processed, and changes no financial or entitlement record", async () => {
    const before = await financialCounts();
    const reports: string[] = [];
    let now = new Date(account.now * 1000);
    const d = deps(() => now, reports);

    assert.equal((await runHeartbeat(d)).outcome.kind, "pending");
    const event = canaryEvent();
    assert.match(String((event.data.object as Stripe.Customer).metadata[CANARY_ATTEMPT_KEY]), /^development:/);
    assert.equal((event.data.object as Stripe.Customer).metadata.userId, undefined, "no member id on the canary customer");
    assert.equal(isDeliveryCheckEvent(event), true, "Billing labels Stripe's real canary event as the delivery check's");

    assert.equal(await processAuthenticEvent(client, event, "webhook"), "ignored_unhandled");
    now = new Date(now.getTime() + 3 * 60_000);
    assert.equal((await runHeartbeat(d)).outcome.kind, "passed");
    const row = await readCheckRecord(CHECK);
    assert.equal(row!.status, "passing");
    assert.equal(row!.failing, false);
    assert.deepEqual(reports, []);
    assert.deepEqual(await financialCounts(), before);
  });

  it("fails when the event was only replayed by an admin, and the audit shows the replay as one", async () => {
    const reports: string[] = [];
    let now = new Date(account.now * 1000);
    const d = deps(() => now, reports);
    await runHeartbeat(d);
    const event = canaryEvent();
    await processAuthenticEvent(client, event, "replay");
    const audit = await db.select().from(stripeWebhookAuditTable).where(eq(stripeWebhookAuditTable.eventId, event.id));
    assert.ok(audit.every((r) => (r.detail ?? "").startsWith("admin replay")));
    now = new Date(now.getTime() + 15 * 60_000);
    assert.equal((await runHeartbeat(d)).outcome.kind, "failed");
    assert.deepEqual(reports, ["canary_development"]);
    assert.match((await readCheckRecord(CHECK))!.reason!, /only as an admin's replay/);
  });

  it("refuses to create or send anything while another destination can receive the account's events", async () => {
    __setFakeOtherDestinationsForTests({ webhookEndpoints: [{ url: "https://another-business.example/hook" }] });
    const reports: string[] = [];
    const r = await runHeartbeat(deps(() => new Date(account.now * 1000), reports));
    __setFakeOtherDestinationsForTests(null);
    assert.equal(r.outcome.kind, "failed");
    assert.equal(account.customers.size, 0, "no canary customer made");
    assert.equal(account.events.length, 0, "no event sent");
    assert.deepEqual(reports, ["canary_development"]);
  });
});
