/**
 * @purpose What a UTC day's AI work cost that no purchase paid for, for the whole site and for one account: the one definition of uncovered spending
 * @subsystem cost-ledger
 *
 * Plan docs/plans/PLAN_AI_SPEND_ALERT.md (Issue #2071). Uncovered is work on
 * free or given credits, every check, Max it, the writing helpers, and a
 * picture that failed and returned its credit, a purchased one included: the
 * purchase still stands, so the same credit can be spent, and fail, again.
 *
 * Worked out when read, from the credit ledger, so nothing has to be corrected
 * when a picture fails and a cost landing after the return counts too. Only
 * `picture_return` makes a cost uncovered: a delivered picture an admin
 * removed, or one a member returned as their redo, was paid for.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { aiAccountCostsTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { fundingOfPicture, pictureHasLedgerRow } from "../credits/pictures";
import type { Executor } from "../visualConceptOwner";

const costs = aiAccountCostsTable;
type Reader = Pick<typeof db, "select">;

/** A paid account row whose picture failed and gave its credit back. */
export const returnedPaidCost = (): SQL => sql`(${costs.funding} = 'paid' AND ${pictureHasLedgerRow("picture_return", costs.attemptId)})`;

/** An account row nothing purchased paid for. */
export const uncoveredCost = (): SQL => sql`(${costs.funding} = 'unpaid' OR ${returnedPaidCost()})`;

/**
 * The site's uncovered spending on `day`: the ledger's unpaid rows, the paid
 * ones whose picture failed, and those of accounts deleted since. The sets
 * cannot overlap: a submission's ledger row and its account row carry the same
 * funding.
 */
export async function siteUncoveredOn(day: string, executor: Reader = db): Promise<number> {
  // One statement, so one snapshot: an account purge moving a cost from the
  // second sum to the third is never missed or counted twice.
  const [row] = await executor.select({ usd: sql<string>`
    (SELECT coalesce(sum(recorded_cost_usd), 0) FROM ai_cost_records WHERE day = ${day} AND funding = 'unpaid')
    + (SELECT coalesce(sum(${costs.costUsd}), 0) FROM ${costs} WHERE ${costs.day} = ${day} AND ${returnedPaidCost()})
    + (SELECT coalesce(sum(cost_usd), 0) FROM ai_deleted_account_returns WHERE day = ${day})` }).from(sql`(SELECT 1) one`);
  return Number(row?.usd ?? 0);
}

/** One account's uncovered spending on `day`. */
export async function accountUncoveredOn(userId: string, day: string, executor: Reader = db): Promise<number> {
  const [row] = await executor
    .select({ usd: sql<string>`coalesce(sum(${costs.costUsd}), 0)` })
    .from(costs)
    .where(and(eq(costs.userId, userId), eq(costs.day, day), uncoveredCost()));
  return Number(row?.usd ?? 0);
}

/** Add to what deleted accounts' failed pictures on bought credits cost on `day`, naming nobody. */
export async function addDeletedReturn(tx: Pick<typeof db, "execute">, day: string, costUsd: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ai_deleted_account_returns (day, cost_usd) VALUES (${day}, ${costUsd})
    ON CONFLICT (day) DO UPDATE SET cost_usd = ai_deleted_account_returns.cost_usd + excluded.cost_usd`);
}

/**
 * For the account purge, inside its transaction and after it holds the user
 * row FOR UPDATE: keep what the site's figure needs before the records that
 * show it go. A cost write racing the purge holds the row FOR SHARE, so it is
 * either already counted here or finds no account.
 *  - What this account's failed pictures on bought credits have cost, per day
 *    and naming nobody.
 *  - For a bought picture whose cost is still to come, whether it was
 *    returned, on the attempt, which outlives the account and names nobody:
 *    the late write counts a returned one and leaves a delivered one covered.
 */
export async function keepReturnedSpendAtPurge(tx: Executor & Pick<typeof db, "execute">, userId: string): Promise<void> {
  const kept = await tx.select({ day: costs.day, usd: sql<string>`sum(${costs.costUsd})` }).from(costs)
    .where(and(eq(costs.userId, userId), returnedPaidCost())).groupBy(costs.day);
  for (const k of kept) await addDeletedReturn(tx, k.day, k.usd);

  const a = imagePromptAttemptsTable;
  const owed = await tx.select({ id: a.id, returned: sql<boolean>`${pictureHasLedgerRow("picture_return", a.id)}` }).from(a)
    .where(and(eq(a.userId, userId), sql`EXISTS (SELECT 1 FROM image_generation_requests r WHERE r.attempt_id = ${a.id} AND r.cost_recorded_at IS NULL)`));
  for (const { id, returned } of owed) {
    if ((await fundingOfPicture(id, tx)) === "paid") await tx.update(a).set({ purgedSpend: returned ? "returned" : "paid" }).where(eq(a.id, id));
  }
}
