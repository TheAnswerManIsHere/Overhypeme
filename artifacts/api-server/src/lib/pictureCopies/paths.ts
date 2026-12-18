/**
 * @purpose A copy is never a stored object of its own (plan PLAN_SCREEN_SIZE_COPIES.md, *A copy is never addressable on its own*; Issue #2017): every path-keyed reader resolves a copy's path to its source's through `picture_copies` and the attempts table, and every destroying path reaches a source's copies through the one expansion here. No path naming convention is relied on.
 * @subsystem media
 *
 * Kept free of imports from the preservation boundary and the deletion queue,
 * which both call into it: it speaks SQL only.
 */
import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";

/** Anything that can run a statement: `db` or a transaction. */
export type SqlExecutor = Pick<typeof db, "execute">;

/**
 * The source path a copy's own object path belongs to, or null when `path` is not a copy. Covers published
 * copies and every attempt's path (pending, published or abandoned), so a file an attempt stored but never
 * published is a copy too: refused, and governed by its source.
 */
export async function copySourceOf(executor: SqlExecutor, path: string): Promise<string | null> {
  const r = await executor.execute(sql`
    SELECT source_object_path FROM picture_copies WHERE object_path = ${path}
    UNION ALL
    SELECT source_object_path FROM picture_copy_attempts WHERE object_path = ${path}
    LIMIT 1`);
  const row = r.rows[0] as { source_object_path: string } | undefined;
  return row?.source_object_path ?? null;
}

/** Of these paths, a map from each one that is a copy to its source. */
export async function copySourcesOf(executor: SqlExecutor, paths: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const list = sql.join(paths.map((p) => sql`${p}`), sql`, `);
  const r = await executor.execute(sql`
    SELECT object_path, source_object_path FROM picture_copies WHERE object_path IN (${list})
    UNION
    SELECT object_path, source_object_path FROM picture_copy_attempts WHERE object_path IN (${list})`);
  for (const row of r.rows as { object_path: string; source_object_path: string }[]) out.set(row.object_path, row.source_object_path);
  return out;
}

/**
 * The destruction expansion (plan, *Destruction, quarantine and soft delete*). Called by
 * `destroyStoredFiles` after it has decided which source files it keeps under a preservation claim, inside
 * its transaction and its boundary lock. For each source it removes, the published copies' rows go and their
 * files are returned for the same deletion; each pending attempt is abandoned and its path queued on the
 * stored-file deletion queue (its upload may still land, which the recovery sweep reconciles). A kept source
 * keeps its copies, through confirmation. An attempt path that is queued for deletion (`copy_unpublished`)
 * reaches here as a path of its own and is let through: it was never published.
 */
export async function expandCopiesForDestruction(
  tx: SqlExecutor,
  removedSources: readonly string[],
): Promise<{ copyFilesBySource: Map<string, string[]> }> {
  const copyFilesBySource = new Map<string, string[]>();
  if (removedSources.length === 0) return { copyFilesBySource };
  const list = sql.join(removedSources.map((p) => sql`${p}`), sql`, `);
  const published = await tx.execute(sql`
    DELETE FROM picture_copies WHERE source_object_path IN (${list}) RETURNING source_object_path, object_path`);
  const pending = await tx.execute(sql`
    UPDATE picture_copy_attempts SET state = 'abandoned', abandoned_at = now(), updated_at = now(),
      failure = coalesce(failure, 'its source was removed')
    WHERE source_object_path IN (${list}) AND state = 'pending'
    RETURNING object_path`);
  const pendingPaths = (pending.rows as { object_path: string }[]).map((r) => r.object_path);
  if (pendingPaths.length) {
    await tx.execute(sql`
      INSERT INTO stored_file_deletions (path, reason)
      SELECT p, 'copy_unpublished' FROM unnest(${sql`ARRAY[${sql.join(pendingPaths.map((p) => sql`${p}`), sql`, `)}]::text[]`}) AS p
      ON CONFLICT (path) WHERE done_at IS NULL DO NOTHING`);
  }
  // A published attempt's row stays as the record of what was made; its file goes with the copy row's.
  for (const r of published.rows as { source_object_path: string; object_path: string | null }[]) {
    if (!r.object_path) continue;
    copyFilesBySource.set(r.source_object_path, [...(copyFilesBySource.get(r.source_object_path) ?? []), r.object_path]);
  }
  return { copyFilesBySource };
}
