/**
 * @purpose The Stripe mirror's start-up backfill, one object type at a time: a type that fails to sync is recorded and the types after it still run, so one stale reference (a customer deleted in Stripe while the dev app slept through the webhook) cannot stop Checkout Sessions, which sync last, from ever being mirrored again (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2 carry-over from #1904).
 * @subsystem membership
 */
import type { SyncObject } from "stripe-replit-sync";

/** Every type the library can backfill on its own. */
type BackfillableType = Exclude<SyncObject, "all" | "customer_with_entitlements">;

/**
 * Types the start-up backfill deliberately leaves out, each with its reason.
 *
 * `payment_method`: Stripe lists payment methods per customer only, so this
 * stage costs one Stripe call per customer on every run — 100,000 calls at
 * 100,000 customers, against the rate limit checkout and webhooks share.
 * Nothing in the product reads `stripe.payment_methods`; the library's
 * payment-method webhook handlers keep it current at no per-customer cost
 * (Issue #1923, PLAN_STRIPE_PM_SYNC.md).
 */
const SKIPPED_STAGES = ["payment_method"] as const satisfies readonly BackfillableType[];

/**
 * Every type the start-up backfill syncs, in the library's `object: "all"`
 * order (`stripe-replit-sync` `syncBackfill`, case "all") minus the skips.
 * Checkout Sessions last.
 */
export const BACKFILL_STAGES = [
  "product",
  "price",
  "plan",
  "customer",
  "subscription",
  "subscription_schedules",
  "invoice",
  "charge",
  "setup_intent",
  "payment_intent",
  "tax_id",
  "credit_note",
  "dispute",
  "early_fraud_warning",
  "refund",
  "checkout_sessions",
] as const satisfies readonly Exclude<BackfillableType, (typeof SKIPPED_STAGES)[number]>[];

/**
 * Every type the library can backfill is placed, checked by the compiler: a
 * stage dropped from the list above, or a type a library upgrade adds, is a
 * compile error here until it is listed as a stage or as a skip with its
 * reason. A skipped type put back into the stages fails the `satisfies` above.
 */
type UnplacedType = Exclude<BackfillableType, (typeof BACKFILL_STAGES)[number] | (typeof SKIPPED_STAGES)[number]>;
const EVERY_TYPE_PLACED: [UnplacedType] extends [never] ? true : UnplacedType = true;
void EVERY_TYPE_PLACED;

/** A backfill in which some types failed; every other type was synced. */
export class PartialBackfillError extends Error {
  constructor(readonly failures: Array<{ stage: string; error: unknown }>) {
    super(`Stripe backfill: ${failures.length} of ${BACKFILL_STAGES.length} types failed (${failures.map((f) => f.stage).join(", ")}); the rest were synced`);
    this.name = "PartialBackfillError";
  }
}

/**
 * Run every stage, each on its own. Resolves when all synced; rejects with a
 * PartialBackfillError naming the failed types only after every stage has run.
 */
export async function backfillEachStage(sync: { syncBackfill: (opts: { object: SyncObject }) => Promise<unknown> }): Promise<void> {
  const failures: Array<{ stage: string; error: unknown }> = [];
  for (const stage of BACKFILL_STAGES) {
    try {
      await sync.syncBackfill({ object: stage });
    } catch (error) {
      failures.push({ stage, error });
    }
  }
  if (failures.length) throw new PartialBackfillError(failures);
}
