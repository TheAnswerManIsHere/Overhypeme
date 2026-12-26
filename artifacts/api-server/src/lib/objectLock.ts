/**
 * @purpose The per-object lock storage changes run under on S3: one PostgreSQL advisory lock per bucket and object name, on a small pool of its own, so that checking an object's state and then changing it is one step for every server.
 * @subsystem storage
 *
 * S3 can refuse to create an object that exists, but cannot make a change
 * conditional on the owner and visibility an object has. Every writer of the
 * app's buckets is this app, so a lock in its own database is what decides
 * (docs/plans/PLAN_AWS_HOSTING.md, *Storage on S3*).
 *
 * The pool is separate because a caller may already hold a connection of the
 * main one inside a transaction: waiting there for a second could leave every
 * connection waiting on another. A lock's holder talks to S3 only, never to
 * the database, so these always come free.
 */
import pg from "pg";

/** How long a change waits for another change of the same object before it gives up, unmade. */
const WAIT_MS = 30_000;

let pool: Promise<pg.Pool> | null = null;
/** Made at the first change, not when this module loads: reading files needs no database. */
function lockPool(): Promise<pg.Pool> {
  return (pool ??= (async () => {
    const { guardPool } = await import("@workspace/db");
    const made = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 4,
      idleTimeoutMillis: 10_000,
      lock_timeout: WAIT_MS,
      allowExitOnIdle: true,
    });
    guardPool(made, "object lock pool");
    return made;
  })());
}

/**
 * Runs `work` while holding the object's lock. `work` calls `assertHeld` right
 * before it changes anything: a database connection that has dropped has
 * dropped the lock with it, and the change is then not made.
 */
export async function withObjectLock<T>(bucket: string, objectName: string, work: (assertHeld: () => void) => Promise<T>): Promise<T> {
  const client = await (await lockPool()).connect();
  const key = `object:${bucket}/${objectName}`;
  let lost: Error | null = null;
  const onError = (err: Error) => { lost = err; };
  client.on("error", onError);
  try {
    await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [key]);
    return await work(() => {
      if (lost) throw new Error(`the lock on ${objectName} was lost before its change: ${lost.message}`);
    });
  } finally {
    // A connection that cannot say it released the lock is closed, which releases it.
    const released = await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS ok", [key]).then((r) => r.rows[0]?.ok === true, () => false);
    client.off("error", onError);
    client.release(!released);
  }
}
