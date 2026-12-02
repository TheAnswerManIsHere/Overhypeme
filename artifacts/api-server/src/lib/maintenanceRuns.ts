/**
 * @purpose The daily maintenance run's record (launch Phase 14, increments 6b and 7; migration 0185): each run's outcome is written to maintenance_runs, rows older than 90 days are pruned as each new one is written, and the last run and last successful run are read back for the Safety screen and Phase 16's alert.
 * @subsystem data-lifecycle
 */
import { db } from "@workspace/db";
import { maintenanceRunsTable } from "@workspace/db/schema";
import { desc, eq, sql } from "drizzle-orm";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How long a run's record is kept. */
export const MAINTENANCE_RUN_RETENTION = "90 days";

/** Records one run and prunes records past their retention, in one transaction. */
export async function recordMaintenanceRun(run: { startedAt: string; finishedAt: string; ok: boolean; jobs: unknown }): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(maintenanceRunsTable).values({ startedAt: new Date(run.startedAt), finishedAt: new Date(run.finishedAt), ok: run.ok, jobs: run.jobs });
    await tx.delete(maintenanceRunsTable).where(sql`${maintenanceRunsTable.finishedAt} < now() - ${MAINTENANCE_RUN_RETENTION}::interval`);
  });
}

export interface LastMaintenanceRuns {
  lastRunAt: Date | null;
  lastRunOk: boolean | null;
  lastSuccessfulRunAt: Date | null;
}

export async function lastMaintenanceRuns(ex: Executor = db): Promise<LastMaintenanceRuns> {
  const [[last], [lastOk]] = await Promise.all([
    ex.select({ at: maintenanceRunsTable.finishedAt, ok: maintenanceRunsTable.ok }).from(maintenanceRunsTable).orderBy(desc(maintenanceRunsTable.finishedAt)).limit(1),
    ex.select({ at: maintenanceRunsTable.finishedAt }).from(maintenanceRunsTable).where(eq(maintenanceRunsTable.ok, true)).orderBy(desc(maintenanceRunsTable.finishedAt)).limit(1),
  ]);
  return { lastRunAt: last?.at ?? null, lastRunOk: last?.ok ?? null, lastSuccessfulRunAt: lastOk?.at ?? null };
}
