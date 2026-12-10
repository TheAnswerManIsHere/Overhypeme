/**
 * @purpose The spend-recording drill: drives the real "spend could not be recorded" detector through its own failure accounting — three failed writes in a row, which ring the alert, then one successful write, which re-arms it — with no paid call and nothing in the spend record.
 * @subsystem operations
 *
 * Launch Phase 18, increment 3 (Issue #1705; plan docs/plans/PLAN_PHASE18_SEED.md,
 * "The spend-recording drill"): the fault-injection afternoon's "spend not
 * recorded" row, which waited for Phase 11's detector.
 *
 * - **The real detector.** Each write's result goes to `noteWriteResult`
 *   (lib/costLedger/record.ts), the accounting every cost writer uses, on one
 *   dedicated stream (`writer: drill`, `provider: drill`). Three failures in a
 *   row cross its run arm, which raises the `unrecorded_spend` operational
 *   alert (David's phone, through Sentry); the success ends the run and
 *   re-arms it.
 * - **No paid call, nothing recorded.** The writes are the drill's own: each
 *   is a database transaction that writes no row. A failed one throws inside
 *   its transaction, which rolls back; the successful one commits nothing.
 *   No `ai_cost_records` row, so nothing reaches a budget, a spend report or
 *   the comparison with providers' bills.
 * - **One server.** The detector's state is in process memory, so all four
 *   writes run here, in the process that answered the request. The drill's
 *   stream starts afresh each time, so every drill rings on its third failure.
 */
import { sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import { costStreamRunArmed, noteWriteResult, resetCostStream } from "./costLedger/record";

export const SPEND_DRILL_FAILURES = 3;

export interface SpendDrillResult {
  /** The failed writes, each with whether its result rang the alert. */
  failures: Array<{ write: number; rang: boolean }>;
  /** Whether the alert rang during the run (on the third failure). */
  rang: boolean;
  /** Whether the successful write re-armed the detector for the next run. */
  rearmed: boolean;
}

class DrillWriteFailure extends Error {
  constructor(n: number) {
    super(`spend-recording drill: write ${n} fails on purpose`);
  }
}

type Db = Pick<typeof defaultDb, "transaction">;

/** One of the drill's own writes: a transaction that writes no row, and throws (rolling back) when it is meant to fail. */
async function drillWrite(dbInstance: Db, n: number, fail: boolean): Promise<void> {
  await dbInstance.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1`);
    if (fail) throw new DrillWriteFailure(n);
  });
}

export async function runSpendRecordingDrill(dbInstance: Db = defaultDb): Promise<SpendDrillResult> {
  resetCostStream("drill", "drill");
  const failures: SpendDrillResult["failures"] = [];
  for (let n = 1; n <= SPEND_DRILL_FAILURES; n++) {
    let ok = true;
    try {
      await drillWrite(dbInstance, n, true);
    } catch {
      ok = false;
    }
    failures.push({ write: n, rang: noteWriteResult("drill", "drill", ok) });
  }
  const rang = failures.some((f) => f.rang);
  const armedBeforeSuccess = costStreamRunArmed("drill", "drill");
  let ok = true;
  try {
    await drillWrite(dbInstance, SPEND_DRILL_FAILURES + 1, false);
  } catch {
    ok = false; // the database itself failed: recorded as what it is, and nothing re-arms
  }
  noteWriteResult("drill", "drill", ok);
  return { failures, rang, rearmed: !armedBeforeSuccess && costStreamRunArmed("drill", "drill") };
}
