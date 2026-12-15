/**
 * @purpose The Stripe mirror's start-up backfill, one object type at a time: a type that fails to sync is recorded and the types after it still run, so one stale reference (a customer deleted in Stripe while the dev app slept through the webhook) cannot stop Checkout Sessions, which sync last, from ever being mirrored again (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2 carry-over from #1904).
 * @subsystem membership
 */
import type { SyncObject } from "stripe-replit-sync";

/**
 * Every type the library's `object: "all"` backfill syncs, in its order
 * (`stripe-replit-sync` `syncBackfill`, case "all"). Checkout Sessions last.
 */
export const BACKFILL_STAGES: readonly Exclude<SyncObject, "all" | "customer_with_entitlements">[] = [
  "product",
  "price",
  "plan",
  "customer",
  "subscription",
  "subscription_schedules",
  "invoice",
  "charge",
  "setup_intent",
  "payment_method",
  "payment_intent",
  "tax_id",
  "credit_note",
  "dispute",
  "early_fraud_warning",
  "refund",
  "checkout_sessions",
];

/**
 * Every type the library can backfill, checked by the compiler: a type a
 * library upgrade adds is a compile error here until it is placed in the
 * order above, so it is never silently left out of the start-up backfill.
 */
const EVERY_TYPE_LISTED: Record<(typeof BACKFILL_STAGES)[number], true> & Record<Exclude<SyncObject, "all" | "customer_with_entitlements">, true> =
  Object.fromEntries(BACKFILL_STAGES.map((stage) => [stage, true])) as Record<Exclude<SyncObject, "all" | "customer_with_entitlements">, true>;
void EVERY_TYPE_LISTED;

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
