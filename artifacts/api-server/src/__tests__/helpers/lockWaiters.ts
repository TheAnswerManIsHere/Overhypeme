/**
 * @purpose Waits until a given number of this test database's connections are waiting on a lock, so a test that holds a row can order two requests without relying on timing; and starts requests that overlap on one account.
 * @subsystem testing
 */
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";

/** Start these with the member's account row held, and let go once all wait for it: they overlap every time. */
export async function atOnceOnAccount<T>(userId: string, start: () => Promise<T>[]): Promise<PromiseSettledResult<T>[]> {
  let started: Promise<T>[] = [];
  await db.transaction(async (tx) => {
    await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    started = start();
    void Promise.allSettled(started);
    await waitForLockWaiters(started.length);
  });
  return Promise.allSettled(started);
}

export async function waitForLockWaiters(n: number): Promise<void> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const { rows } = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
    if (rows[0]!.n >= n) return;
    if (Date.now() > deadline) throw new Error(`${rows[0]!.n} of ${n} requests reached the lock`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
