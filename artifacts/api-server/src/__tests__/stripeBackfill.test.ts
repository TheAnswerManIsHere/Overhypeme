/**
 * The mirror's start-up backfill runs one type at a time (PLAN_OWN_CHECKOUT_PAGE.md,
 * Phase 2, carry-over from #1904): measured on the dev site, one stale customer made the
 * payment-method type fail with "No such customer", and the library's single `all` run
 * stopped there, so Checkout Sessions, last in its order, were never mirrored again.
 *
 * The payment-method type is no longer backfilled at all (Issue #1923): it cost one Stripe
 * call per customer on every start-up, and nothing reads what it wrote.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PartialBackfillError, backfillEachStage } from "../lib/stripeBackfill.js";

/**
 * Written out here rather than read from BACKFILL_STAGES, so a stage dropped or
 * reordered in the list under test fails this file: the library's `all` order
 * (`stripe-replit-sync` `syncBackfill`) without `payment_method`.
 */
const EXPECTED = [
  "product", "price", "plan", "customer", "subscription", "subscription_schedules",
  "invoice", "charge", "setup_intent", "payment_intent", "tax_id", "credit_note",
  "dispute", "early_fraud_warning", "refund", "checkout_sessions",
];

describe("the Stripe mirror backfill, one type at a time", () => {
  it("runs the sixteen retained types in the library's order, Checkout Sessions last, never payment methods", async () => {
    const ran: string[] = [];
    await backfillEachStage({ syncBackfill: async ({ object }) => { ran.push(object); } });
    assert.deepEqual(ran, EXPECTED);
  });

  it("a type that fails does not stop the types after it, and the failure is reported once all have run", async () => {
    const ran: string[] = [];
    const stale = Object.assign(new Error("No such customer: 'cus_gone'"), { code: "resource_missing", statusCode: 404 });
    const done = backfillEachStage({
      syncBackfill: async ({ object }) => {
        ran.push(object);
        if (object === "invoice") throw stale;
      },
    });
    await assert.rejects(done, (err: unknown) => {
      assert.ok(err instanceof PartialBackfillError);
      assert.deepEqual(err.failures.map((f) => f.stage), ["invoice"]);
      assert.equal(err.failures[0]!.error, stale);
      assert.match(err.message, new RegExp(`1 of ${EXPECTED.length} types failed \\(invoice\\)`));
      return true;
    });
    assert.deepEqual(ran, EXPECTED, "every later type still ran, through Checkout Sessions");
  });
});
