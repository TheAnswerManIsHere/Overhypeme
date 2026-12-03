/**
 * @purpose An account's lots (launch Phase 7, plan PLAN_PHASE7_IMAGE_OFFERING.md §1): each grant with what remains of it, the one definition spending, admin adjustments and reversals all read. Its own module so the ledger and the reversal logic can both import it without importing each other.
 * @subsystem membership
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { creditLedgerTable, CREDIT_LOT_KINDS } from "@workspace/db";
import type { Executor } from "../visualConceptOwner";
import { ledgerRowVisibleIn } from "./mode";

/**
 * Every lot of an account the Stripe mode `live` shows (`./mode.ts`), oldest
 * first, with what remains of it: its credits plus every row that names it.
 * Those rows share the lot's visibility, so a lot is never seen half. Negative
 * for a lot in deficit after a reversal (lib/credits/reversals.ts).
 */
export async function lotsWithRemaining(userId: string, live: boolean, executor: Executor): Promise<Array<{ lotId: number; remaining: number }>> {
  const drawn = sql<number>`COALESCE((SELECT SUM(d.credits) FROM credit_ledger d WHERE d.lot_id = ${creditLedgerTable.id}), 0)::int`;
  return executor
    .select({ lotId: creditLedgerTable.id, remaining: sql<number>`(${creditLedgerTable.credits} + ${drawn})::int` })
    .from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.userId, userId), isNull(creditLedgerTable.lotId), inArray(creditLedgerTable.kind, [...CREDIT_LOT_KINDS]), ledgerRowVisibleIn(live)))
    .orderBy(asc(creditLedgerTable.id));
}
