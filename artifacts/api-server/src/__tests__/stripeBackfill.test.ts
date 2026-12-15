/**
 * The mirror's start-up backfill runs one type at a time (PLAN_OWN_CHECKOUT_PAGE.md,
 * Phase 2, carry-over from #1904): measured on the dev site, one stale customer made the
 * payment-method type fail with "No such customer", and the library's single `all` run
 * stopped there, so Checkout Sessions, last in its order, were never mirrored again.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BACKFILL_STAGES, PartialBackfillError, backfillEachStage } from "../lib/stripeBackfill.js";

describe("the Stripe mirror backfill, one type at a time", () => {
  it("runs every type the library's `all` run does, Checkout Sessions last", async () => {
    const ran: string[] = [];
    await backfillEachStage({ syncBackfill: async ({ object }) => { ran.push(object); } });
    assert.deepEqual(ran, [...BACKFILL_STAGES]);
    assert.equal(ran.at(-1), "checkout_sessions");
  });

  it("a type that fails does not stop the types after it, and the failure is reported once all have run", async () => {
    const ran: string[] = [];
    const stale = Object.assign(new Error("No such customer: 'cus_gone'"), { code: "resource_missing", statusCode: 404 });
    const done = backfillEachStage({
      syncBackfill: async ({ object }) => {
        ran.push(object);
        if (object === "payment_method") throw stale;
      },
    });
    await assert.rejects(done, (err: unknown) => {
      assert.ok(err instanceof PartialBackfillError);
      assert.deepEqual(err.failures.map((f) => f.stage), ["payment_method"]);
      assert.equal(err.failures[0]!.error, stale);
      assert.match(err.message, /1 of \d+ types failed \(payment_method\)/);
      return true;
    });
    assert.deepEqual(ran, [...BACKFILL_STAGES], "every later type still ran");
  });
});
