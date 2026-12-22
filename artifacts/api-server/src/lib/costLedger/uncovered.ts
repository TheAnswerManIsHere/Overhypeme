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
import { aiAccountCostsTable, aiCostRecordsTable, aiDeletedAccountReturnsTable } from "@workspace/db/schema";

const costs = aiAccountCostsTable;
type Reader = Pick<typeof db, "select">;

/** A paid account row whose picture failed and gave its credit back. */
export const returnedPaidCost = (): SQL => sql`(${costs.funding} = 'paid' AND EXISTS (
  SELECT 1 FROM credit_ledger c WHERE c.kind = 'picture_return' AND c.ref = 'picture:' || ${costs.attemptId}::text))`;

/** An account row nothing purchased paid for. */
export const uncoveredCost = (): SQL => sql`(${costs.funding} = 'unpaid' OR ${returnedPaidCost()})`;

/**
 * The site's uncovered spending on `day`: the ledger's unpaid rows, the paid
 * ones whose picture failed, and those of accounts deleted since. The sets
 * cannot overlap: a submission's ledger row and its account row carry the same
 * funding.
 */
export async function siteUncoveredOn(day: string, executor: Reader = db): Promise<number> {
  const [unpaid] = await executor
    .select({ usd: sql<string>`coalesce(sum(${aiCostRecordsTable.recordedCostUsd}), 0)` })
    .from(aiCostRecordsTable)
    .where(and(eq(aiCostRecordsTable.day, day), eq(aiCostRecordsTable.funding, "unpaid")));
  const [returned] = await executor
    .select({ usd: sql<string>`coalesce(sum(${costs.costUsd}), 0)` })
    .from(costs)
    .where(and(eq(costs.day, day), returnedPaidCost()));
  const [deleted] = await executor
    .select({ usd: sql<string>`coalesce(sum(${aiDeletedAccountReturnsTable.costUsd}), 0)` })
    .from(aiDeletedAccountReturnsTable)
    .where(eq(aiDeletedAccountReturnsTable.day, day));
  return Number(unpaid?.usd ?? 0) + Number(returned?.usd ?? 0) + Number(deleted?.usd ?? 0);
}

/** One account's uncovered spending on `day`. */
export async function accountUncoveredOn(userId: string, day: string, executor: Reader = db): Promise<number> {
  const [row] = await executor
    .select({ usd: sql<string>`coalesce(sum(${costs.costUsd}), 0)` })
    .from(costs)
    .where(and(eq(costs.userId, userId), eq(costs.day, day), uncoveredCost()));
  return Number(row?.usd ?? 0);
}

/**
 * For the account purge, inside its transaction and after it holds the user
 * row FOR UPDATE: keep what this account's failed pictures on purchased
 * credits cost, per day and naming nobody, before the records that show it go.
 * A cost write racing the purge holds the row FOR SHARE, so it is either
 * already counted here or finds no account.
 */
export async function keepReturnedSpendAtPurge(tx: { execute: (query: SQL) => Promise<unknown> }, userId: string): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ai_deleted_account_returns (day, cost_usd)
    SELECT ${costs.day}, sum(${costs.costUsd}) FROM ${costs} WHERE ${costs.userId} = ${userId} AND ${returnedPaidCost()} GROUP BY ${costs.day}
    ON CONFLICT (day) DO UPDATE SET cost_usd = ai_deleted_account_returns.cost_usd + excluded.cost_usd`);
}
