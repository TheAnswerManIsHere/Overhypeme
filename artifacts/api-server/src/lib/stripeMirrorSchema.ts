/**
 * @purpose The Stripe mirror's own tables (`stripe` schema, owned by stripe-replit-sync): brings them up to the installed library, and, for a process that never migrates, refuses to start when they are older than it.
 * @subsystem payments
 */
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Pool } from "pg";
import { pool } from "@workspace/db";

export async function migrateStripeMirror(opts: { databaseUrl: string }): Promise<unknown> {
  const { runMigrations } = await import("stripe-replit-sync");
  return runMigrations(opts);
}

/** The numbers the library's migration files carry, which its ledger records as `id`. */
function shippedMigrations(): number[] {
  const library = createRequire(import.meta.url).resolve("stripe-replit-sync");
  return readdirSync(path.join(path.dirname(library), "migrations"))
    .map((file) => /^(\d+)_.*\.sql$/.exec(file)?.[1])
    .filter((id) => id !== undefined)
    .map(Number);
}

export async function assertStripeMirrorCurrent(database: Pick<Pool, "query"> = pool): Promise<void> {
  const { rows: found } = await database.query<{ present: boolean }>("SELECT to_regclass('stripe._migrations') IS NOT NULL AS present");
  const applied = new Set<number>();
  if (found[0]?.present) {
    const { rows } = await database.query<{ id: number }>("SELECT id FROM stripe._migrations");
    for (const { id } of rows) applied.add(Number(id));
  }
  const pending = shippedMigrations().filter((id) => !applied.has(id));
  if (pending.length === 0) return;
  throw new Error(
    `The Stripe tables' schema is older than this release: ${pending.length} migration(s) not applied. ` +
      "Run this release's migrate role first; this one does not migrate.",
  );
}
