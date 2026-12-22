/**
 * @purpose Waits until a given number of this test database's connections are waiting on a lock, so a test that holds a row can order two requests without relying on timing.
 * @subsystem testing
 */
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

export async function waitForLockWaiters(n: number): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const { rows } = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
    if (rows[0]!.n >= n) return;
    if (Date.now() > deadline) throw new Error(`${rows[0]!.n} of ${n} requests reached the lock`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
