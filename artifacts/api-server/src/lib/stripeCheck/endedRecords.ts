/**
 * @purpose The lock and the rule shared by an admin ending a membership record whose Stripe object no longer exists and the check recording its findings: both take one advisory lock per (account, mode, object), and a finding of a kind the ending supersedes is never recorded, nor left open, about an ended record's object.
 * @subsystem payments
 *
 * Issue #1820 (plan docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md,
 * *Never re-raised, and the check still completes*). A check run reads our
 * records, then reaches Stripe, then records what it found minutes later. An
 * admin can end a record in between: without a shared lock the run would
 * reopen the item the ending just closed. So:
 *
 *  - the ending takes the object's lock, sets the ending, and resolves the
 *    open items of the superseded kinds about the object;
 *  - recording takes every object's lock its findings name (in key order, so
 *    two recorders cannot deadlock), re-reads which of them are ended under
 *    the lock, and drops a superseded-kind finding about an ended object.
 *
 * Whichever commits first, no superseded-kind item about an ended record is
 * open afterwards. Findings of other kinds (two billable subscriptions, a
 * dispute, credits) are independent billing facts and are recorded as ever.
 */
import { and, inArray, isNotNull, sql } from "drizzle-orm";
import { membershipEntitlementsTable, type StripeCheckKind } from "@workspace/db/schema";
import type { db } from "@workspace/db";

/** The finding kinds an administrative ending settles: what our record says about the object itself. */
export const SUPERSEDED_BY_ENDING: ReadonlySet<StripeCheckKind> = new Set<StripeCheckKind>([
  "unverifiable",
  "unreadable",
  "access_kept",
  "access_missing",
  "record_differs",
]);

type LockExecutor = Pick<typeof db, "execute" | "select">;

const lockKey = (accountId: string, live: boolean, objectId: string) =>
  `stripe-check-object:${accountId}:${live ? "live" : "test"}:${objectId}`;

/**
 * Take the transaction-scoped lock of each object, in the order of the lock
 * keys themselves, so any two transactions taking overlapping sets take them
 * in the same order.
 */
export async function lockCheckObjects(tx: LockExecutor, accountId: string, live: boolean, objectIds: Iterable<string>): Promise<void> {
  const keys = [...new Set([...objectIds].map((id) => lockKey(accountId, live, id)))];
  if (keys.length === 0) return;
  const hashed = await tx.execute<{ k: number }>(sql`
    SELECT DISTINCT hashtext(x) AS k FROM unnest(ARRAY[${sql.join(keys.map((k) => sql`${k}`), sql`, `)}]::text[]) AS x ORDER BY 1`);
  for (const { k } of hashed.rows) await tx.execute(sql`SELECT pg_advisory_xact_lock(${k}::int)`);
}

/**
 * Which of these objects name an ended membership record of the mode. Read
 * under `lockCheckObjects`, so an ending committing meanwhile is seen.
 */
export async function endedObjectsAmong(tx: LockExecutor, live: boolean, objectIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(objectIds)];
  if (ids.length === 0) return new Set();
  const rows = await tx.select({ ref: membershipEntitlementsTable.providerRef }).from(membershipEntitlementsTable).where(and(
    inArray(membershipEntitlementsTable.providerRef, ids),
    inArray(membershipEntitlementsTable.sourceType, ["stripe_subscription", "stripe_lifetime_payment"]),
    isNotNull(membershipEntitlementsTable.adminEndedAt),
    live
      ? sql`${membershipEntitlementsTable.livemode} IS TRUE`
      : sql`${membershipEntitlementsTable.livemode} IS NOT TRUE`,
  ));
  return new Set(rows.map((r) => r.ref!));
}
