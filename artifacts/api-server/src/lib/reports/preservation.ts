/**
 * @purpose The one boundary every content-destroying path checks (launch Phase 9, increment 2): a preservation claim placed at intake keeps the claimed material's stored files from being destroyed while the claim is unsatisfied — a copy claim until its handling copy exists, a hold (involves a minor) until David decides.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Preservation starts at
 * intake, by a claim, and ends in a handling copy*. The destroying paths keep
 * their public outcomes (the item leaves the site, the account is deleted);
 * only the destruction of claimed material waits.
 *
 * Serialisation: one advisory lock, the boundary lock. Every destroying
 * path holds it shared while it checks claims and deletes (destroyers never
 * wait on each other); placing a claim holds it exclusive. So a claim placed
 * while a purge runs either lands first (and the purge keeps the material)
 * or after (and intake finds the file already gone, recorded as
 * unavailable). A purge run's selection is never destruction: it rechecks
 * under the lock.
 *
 * The claim records where the material lives (`material.objectPaths`), so it
 * still protects the files after the content row is gone — the account
 * cascade deletes an AI Image's row, never its claimed files.
 */
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { preservationClaimsTable, type ClaimMaterial, type ReportTargetKind } from "@workspace/db/schema";
import type { ObjectStorageService } from "../objectStorage";
import type { Executor } from "./restrictions";
import { copySourceOf, copySourcesOf, expandCopiesForDestruction } from "../pictureCopies/paths";

/** The SQL condition for a claim that still blocks destruction. */
const BLOCKING = sql`released_at IS NULL AND satisfied_at IS NULL AND unavailable_at IS NULL`;

/**
 * A row is blocked from destruction while an unsatisfied claim names it. `key`
 * must be qualified by its table's name (`keyOf` in restrictions.ts).
 */
export function preservationBlockedSql(kind: ReportTargetKind, key: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM preservation_claims pc
    WHERE pc.target_kind = ${kind} AND pc.target_key = (${key})::text AND pc.released_at IS NULL
      AND pc.satisfied_at IS NULL AND pc.unavailable_at IS NULL
  )`.mapWith(Boolean);
}

const BOUNDARY_LOCK = sql`hashtext('preservation-boundary')`;

/** Held by every destroying path for its transaction: destroyers never wait on each other. */
export async function holdBoundaryShared(tx: Executor): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${BOUNDARY_LOCK})`);
}

/** Held while a claim is placed, or while legal intake reads what it will claim: waits for every destroyer in flight. */
export async function holdBoundaryExclusive(tx: Executor): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOUNDARY_LOCK})`);
}

/** Of these stored files, the ones an unsatisfied claim protects. */
export async function protectedPaths(executor: Executor, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const rows = await executor.execute<{ path: string }>(sql`
    SELECT DISTINCT p.path FROM preservation_claims pc,
      LATERAL jsonb_array_elements_text(COALESCE(pc.material->'objectPaths', '[]'::jsonb)) AS p(path)
    WHERE ${BLOCKING} AND p.path IN (${sql.join(paths.map((p) => sql`${p}`), sql`, `)})
  `);
  return new Set(rows.rows.map((r) => r.path));
}

/**
 * Delete stored files inside `tx`, keeping every one an unsatisfied claim
 * protects. Takes the boundary lock shared. Returns what it kept.
 */
export async function destroyStoredFiles(tx: Executor, storage: Pick<ObjectStorageService, "deleteObject">, paths: string[]): Promise<{ kept: string[] }> {
  await holdBoundaryShared(tx);
  // A screen-size copy is its source's (Issue #2017): a path that is a copy is protected while its source
  // is, so a claim on a source keeps its copies; a source that goes takes its copies with it.
  const copies = await copySourcesOf(tx, paths);
  const keep = await protectedPaths(tx, [...new Set([...paths, ...copies.values()])]);
  const kept = paths.filter((p) => keep.has(p) || keep.has(copies.get(p) ?? ""));
  const removed = paths.filter((p) => !kept.includes(p));
  const { copyFilesBySource } = await expandCopiesForDestruction(tx, removed.filter((p) => !copies.has(p)));
  // The expansion adds files, never concurrency: each path the caller named is deleted with its copies
  // strictly one after another, copies first, so a caller that deletes one file at a time (child-safety
  // disposal) still has one deletion in flight and none starts after a failure. The caller's own paths
  // keep the concurrency they always had.
  await Promise.all(removed.map(async (p) => {
    for (const f of [...(copyFilesBySource.get(p) ?? []), p]) await storage.deleteObject(f);
  }));
  return { kept };
}

/** `destroyStoredFiles` outside a transaction, a few files per transaction. */
export async function destroyFiles(storage: Pick<ObjectStorageService, "deleteObject">, paths: string[]): Promise<{ kept: string[] }> {
  const kept: string[] = [];
  for (let i = 0; i < paths.length; i += 8) {
    const batch = paths.slice(i, i + 8);
    const r = await db.transaction((tx) => destroyStoredFiles(tx, storage, batch));
    kept.push(...r.kept);
  }
  return { kept };
}

export interface ClaimInput {
  kind: ReportTargetKind;
  key: string | number;
  reportId: number;
  claim: "copy" | "hold";
  material: ClaimMaterial;
  /** The material was verifiably gone at intake. */
  unavailable?: boolean;
}

/**
 * Place a claim, first, before anything else intake does. Takes the boundary
 * lock exclusive for the rest of `tx`, so no destroyer is mid-delete.
 */
export async function placeClaim(tx: Executor, input: ClaimInput): Promise<number> {
  await holdBoundaryExclusive(tx);
  const [row] = await tx
    .insert(preservationClaimsTable)
    .values({
      targetKind: input.kind,
      targetKey: String(input.key),
      reportId: input.reportId,
      kind: input.claim,
      material: input.material,
      unavailableAt: input.unavailable ? new Date() : null,
    })
    .returning({ id: preservationClaimsTable.id });
  return row!.id;
}

/** Release a hold (David chose "not a child-safety matter") or any claim a closed matter no longer needs. */
export async function releaseClaims(tx: Executor, reportId: number, by: string | null): Promise<number> {
  const r = await tx
    .update(preservationClaimsTable)
    .set({ releasedAt: new Date(), releasedBy: by })
    .where(and(eq(preservationClaimsTable.reportId, reportId), isNull(preservationClaimsTable.releasedAt)))
    .returning({ id: preservationClaimsTable.id });
  return r.length;
}

/**
 * Whether a stored file is out of reach of every ordinary admin view (admin
 * image tracing, report previews): it belongs to an item a report about a
 * minor is holding, or to one child safety governs, or it is a handling copy
 * child safety governs (plan, *Involves a minor*).
 */
export async function childSafetyRefusesPath(path: string, executor: Executor = db): Promise<boolean> {
  // A screen-size copy answers what its source answers (Issue #2017).
  const objectPath = (await copySourceOf(executor, path)) ?? path;
  // Governance is derived from the target's own state (an unreleased hold, an
  // unlifted child-safety restriction), never from a marker copied onto a
  // handling copy, so a copy made after the decision is refused too.
  const r = await executor.execute<{ n: number }>(sql`
    WITH targets AS (
      SELECT pc.target_kind, pc.target_key FROM preservation_claims pc WHERE pc.material->'objectPaths' ? ${objectPath}
      UNION
      SELECT h.target_kind, h.target_key FROM handling_copies h WHERE h.object_path = ${objectPath}
    )
    SELECT (
      EXISTS (SELECT 1 FROM handling_copies h WHERE h.object_path = ${objectPath} AND h.child_safety_quarantine_id IS NOT NULL)
      OR EXISTS (
        SELECT 1 FROM targets t WHERE ${childSafetyHoldsTargetSql(sql`t.target_kind`, sql`t.target_key`)}
      )
    )::int AS n
  `);
  return (r.rows[0]?.n ?? 0) > 0;
}

/**
 * Whether a report about a minor holds the item, or child safety governs it:
 * an unreleased hold claim, or an unlifted child-safety restriction.
 */
export function childSafetyHoldsTargetSql(kind: SQL, key: SQL): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM preservation_claims hc WHERE hc.target_kind = ${kind} AND hc.target_key = ${key} AND hc.kind = 'hold' AND hc.released_at IS NULL)
    OR EXISTS (SELECT 1 FROM content_restrictions x WHERE x.target_kind = ${kind} AND x.target_key = ${key} AND x.cause = 'child_safety' AND x.lifted_at IS NULL)
  )`;
}
