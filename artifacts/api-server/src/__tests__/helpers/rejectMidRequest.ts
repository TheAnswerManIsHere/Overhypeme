/**
 * Land a Reject in the middle of another moderator's request, at a chosen
 * read (Issue #1106).
 *
 * A route that reads the review, then reads the staging fact or its gags
 * before taking the review's lock, can find them gone: a Reject that commits
 * in between purges them (plan PLAN_RENDER_HISTORY.md D7). Racing two real
 * requests reaches that window only by luck. This makes it certain: it holds
 * `table` exclusively, fires the request, waits until the request is queued on
 * that table (so its earlier reads have passed), commits the Reject's effect
 * under the hold, and returns the request's response.
 */
import type supertest from "supertest";
import { eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db, factGagsTable, factsTable, pendingReviewsTable } from "@workspace/db";

export async function rejectWhileRequestWaitsOn(opts: {
  table: PgTable;
  reviewId: number;
  stagingFactId: number;
  fire: () => supertest.Test;
}): Promise<supertest.Response> {
  let pending: Promise<supertest.Response> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE ${opts.table} IN ACCESS EXCLUSIVE MODE`);
    pending = opts.fire().then((r) => r);
    for (let i = 0; ; i++) {
      const waiting = await db.execute(sql`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`);
      if (waiting.rows.length > 0) break;
      if (i >= 500) throw new Error("the request never waited on the held table");
      await new Promise((r) => setTimeout(r, 10));
    }
    // The Reject's effect: the review moves, and its staging fact and gags are purged.
    await tx.update(pendingReviewsTable).set({ status: "rejected", workflowStage: "rejected" }).where(eq(pendingReviewsTable.id, opts.reviewId));
    await tx.delete(factGagsTable).where(eq(factGagsTable.factId, opts.stagingFactId));
    await tx.delete(factsTable).where(eq(factsTable.id, opts.stagingFactId));
  });
  return pending!;
}
