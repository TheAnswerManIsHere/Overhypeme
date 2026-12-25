/**
 * @purpose Ends child safety's disposition of a reported picture (Phase 9 follow-on, Issue #1636): once every child-safety case linked to the item has destroyed its evidence and no open matter still claims it, reports upkeep destroys the item's handling copies, its original's files and its content row, and releases child safety's hold, all in one locked, rechecked transaction. The child-safety restriction is never lifted.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_CS_DESTRUCTION.md (approved by David
 * 2026-12-05). Phase 14's code is unchanged: this reads `evidence_deleted_at`
 * and never writes a case.
 *
 * Two predicates over an item, each defined once and used both to select and
 * to recheck under lock (a selection is never destruction; #1512 harvest gap
 * 7 is the counter-example):
 *  - `eligibleSql`: child safety governs the item; its case set (every
 *    quarantine linked to it by any durable link) is non-empty; every
 *    quarantine in it has a case row with its evidence destroyed; no report
 *    on the item is open; no claim but child safety's holds is unsatisfied.
 *  - `remainingSql`: an unreleased hold, an undestroyed handling copy, or the
 *    content row still exists. The restriction plays no part: it stays and
 *    keeps meaning refusal.
 *
 * Lock order, the one the existing paths take: the owner's content lock (with
 * the account row for a photo, as a photo takedown takes it), then the
 * preservation boundary EXCLUSIVE, then the report target. Exclusive is the
 * point: legal intake places its claims under that lock, so no claim or open
 * matter can land between the recheck and the deletes. Storage deletes run
 * one at a time, so every started delete has finished before the lock is
 * released; a failure rolls the database back (files already deleted stay
 * deleted, a missing file counts as deleted) and the next run retries.
 *
 * A file another content row still names is not disposed of: serving refuses
 * a file only while a restricted row names it (`objectAccess.ts`), so the
 * item is left whole, counted as failed and alerted (plan, Astra C6).
 *
 * Text targets (fact, comment) have no case, so the non-empty case set
 * excludes them by construction.
 */
import { enlargedFileOwnersSql, enlargedPhotoOwnersSql } from "../enlargements/files";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  handlingCopiesTable,
  overhypesTable,
  preservationClaimsTable,
  reactionsTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  usersTable,
  type ReportTargetKind,
} from "@workspace/db/schema";
import type { AdminAction } from "@workspace/api-zod";
import { ObjectStorageService } from "../objectStorage";
import { lockOwnerContent } from "../contentVisibility";
import { lockPictureOwner } from "../profilePhoto";
import { releaseVendorCopiesForUploads } from "../vendorCleanup";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { childSafetyHoldsTargetSql, destroyStoredFiles, holdBoundaryExclusive } from "./preservation";
import { lockReportTarget } from "./restrictions";
import { originalPaths, positiveInt } from "./targets";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The picture kinds child safety can hold a case for. */
const PICTURE_KINDS = ["overhype", "ai_image", "photo"] as const satisfies readonly ReportTargetKind[];
type PictureKind = (typeof PICTURE_KINDS)[number];

/** How many items one query selects; a run reads page after page until none is due. */
const BATCH = 50;

/** The audit actor label: no account did this. */
export const DISPOSAL_ACTOR = "system:child-safety-disposal";

export interface DisposalResult {
  /** Items whose copies, original and row were destroyed this run. */
  destroyed: number;
  /** Items that qualified but could not be completed (storage, a shared file); retried next run. */
  failed: number;
}

/** Removes stored objects. Replaced in tests. */
export type Remover = Pick<ObjectStorageService, "deleteObject">;

/** Every quarantine linked to (kind, key) by any durable link. */
function caseSetSql(kind: SQL, key: SQL): SQL {
  return sql`(
    SELECT q.id FROM quarantined_overhypes q
      WHERE q.source = 'human_report' AND q.request_metadata->>'targetKind' = ${kind} AND q.request_metadata->>'targetKey' = ${key}
    UNION SELECT h.child_safety_quarantine_id FROM handling_copies h
      WHERE h.target_kind = ${kind} AND h.target_key = ${key} AND h.child_safety_quarantine_id IS NOT NULL
    UNION SELECT r.quarantine_id FROM content_reports r
      WHERE r.target_kind = ${kind} AND r.target_key = ${key} AND r.quarantine_id IS NOT NULL
    UNION SELECT q.id FROM quarantined_overhypes q
      WHERE ${kind} = 'overhype' AND q.overhype_id IS NOT NULL AND q.overhype_id::text = ${key}
  )`;
}

/** Whether child safety's disposition of (kind, key) may end now. */
export function eligibleSql(kind: SQL, key: SQL): SQL {
  return sql`(
    ${childSafetyHoldsTargetSql(kind, key)}
    AND EXISTS (SELECT 1 FROM ${caseSetSql(kind, key)} cs(id))
    AND NOT EXISTS (
      SELECT 1 FROM ${caseSetSql(kind, key)} cs(id)
      WHERE NOT EXISTS (SELECT 1 FROM ncmec_reports n WHERE n.quarantine_id = cs.id AND n.evidence_deleted_at IS NOT NULL)
    )
    AND NOT EXISTS (SELECT 1 FROM content_reports r WHERE r.target_kind = ${kind} AND r.target_key = ${key} AND r.status <> 'closed')
    AND NOT EXISTS (
      SELECT 1 FROM preservation_claims pc
      WHERE pc.target_kind = ${kind} AND pc.target_key = ${key} AND pc.kind <> 'hold'
        AND pc.released_at IS NULL AND pc.satisfied_at IS NULL AND pc.unavailable_at IS NULL
    )
  )`;
}

/** The content row of (kind, key) still exists. */
function rowExistsSql(kind: SQL, key: SQL): SQL {
  return sql`(
    (${kind} = 'overhype' AND EXISTS (SELECT 1 FROM overhypes m WHERE m.id::text = ${key}))
    OR (${kind} = 'ai_image' AND EXISTS (SELECT 1 FROM user_ai_images a WHERE a.id::text = ${key}))
    OR (${kind} = 'photo' AND EXISTS (SELECT 1 FROM upload_image_metadata u WHERE u.object_path = ${key}))
  )`;
}

/** Whether anything of (kind, key) is still to be destroyed. */
export function remainingSql(kind: SQL, key: SQL): SQL {
  return sql`(
    EXISTS (SELECT 1 FROM preservation_claims hc WHERE hc.target_kind = ${kind} AND hc.target_key = ${key} AND hc.kind = 'hold' AND hc.released_at IS NULL)
    OR EXISTS (SELECT 1 FROM handling_copies h WHERE h.target_kind = ${kind} AND h.target_key = ${key} AND h.destroyed_at IS NULL)
    OR ${rowExistsSql(kind, key)}
  )`;
}

type Item = { kind: PictureKind; key: string };

/** One page of the items due for disposal now, after `after` in (kind, key) order. */
async function dueItems(after: Item | null, pageSize: number, only?: Item[]): Promise<Item[]> {
  const k = sql`t.target_kind`;
  const key = sql`t.target_key`;
  const scope = only?.length
    ? sql`AND (t.target_kind, t.target_key) IN (${sql.join(only.map((o) => sql`(${o.kind}, ${o.key})`), sql`, `)})`
    : sql``;
  const past = after ? sql`AND (t.target_kind, t.target_key) > (${after.kind}, ${after.key})` : sql``;
  const r = await db.execute<Item>(sql`
    SELECT t.target_kind AS kind, t.target_key AS key FROM (
      SELECT DISTINCT target_kind, target_key FROM content_restrictions
      WHERE cause = 'child_safety' AND lifted_at IS NULL AND target_kind IN ('overhype', 'ai_image', 'photo')
    ) t
    WHERE ${eligibleSql(k, key)} AND ${remainingSql(k, key)} ${scope} ${past}
    ORDER BY t.target_kind, t.target_key
    LIMIT ${pageSize}
  `);
  return r.rows;
}

/** The item's owner as its row records it, or null (no row, no owner). */
async function ownerOf(kind: PictureKind, key: string, executor: Pick<typeof db, "select"> = db): Promise<string | null> {
  if (kind === "photo") {
    const [p] = await executor.select({ o: uploadImageMetadataTable.userId }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, key)).limit(1);
    return p?.o ?? null;
  }
  const id = positiveInt(key);
  if (id === null) return null;
  if (kind === "overhype") {
    const [m] = await executor.select({ o: overhypesTable.createdById }).from(overhypesTable).where(eq(overhypesTable.id, id)).limit(1);
    return m?.o ?? null;
  }
  const [a] = await executor.select({ o: userAiImagesTable.userId }).from(userAiImagesTable).where(eq(userAiImagesTable.id, id)).limit(1);
  return a?.o ?? null;
}

/** Content rows other than the item itself that name one of these files. */
async function otherRowsNaming(tx: Tx, kind: PictureKind, key: string, paths: string[]): Promise<number> {
  if (paths.length === 0) return 0;
  const list = sql.join(paths.map((p) => sql`${p}`), sql`, `);
  const r = await tx.execute<{ n: number }>(sql`
    SELECT (
      (SELECT count(*) FROM upload_image_metadata u WHERE u.object_path IN (${list}) AND NOT (${kind} = 'photo' AND u.object_path = ${key}))
      + (SELECT count(*) FROM user_ai_images a WHERE (a.storage_path IN (${list}) OR a.marked_path IN (${list})) AND NOT (${kind} = 'ai_image' AND a.id::text = ${key}))
      -- A larger file "Max it" made is its own picture's (Phase 17 plan 3, M6): only another picture's run counts.
      + (SELECT count(*) FROM ${enlargedFileOwnersSql(list)} AS o(image_id) WHERE NOT (${kind} = 'ai_image' AND o.image_id::text = ${key}))
      -- A larger copy of a photo is its own photo's (D4): only another photo's run counts.
      + (SELECT count(*) FROM ${enlargedPhotoOwnersSql(list)} AS o(photo_path) WHERE NOT (${kind} = 'photo' AND o.photo_path = ${key}))
    )::int AS n
  `);
  return r.rows[0]?.n ?? 0;
}

class DisposalIncomplete extends Error {}

type Outcome = "destroyed" | "skipped";

/** Dispose of one item: recheck under lock, then everything, or nothing. */
async function disposeOne(kind: PictureKind, key: string, storage: Remover): Promise<Outcome> {
  const owner = await ownerOf(kind, key);
  return db.transaction(async (tx): Promise<Outcome> => {
    if (owner) {
      if (kind === "photo") await lockPictureOwner(tx, owner);
      else await lockOwnerContent(tx, owner);
    }
    await holdBoundaryExclusive(tx);
    await lockReportTarget(tx, kind, key);

    const k = sql`${kind}::text`;
    const kk = sql`${key}::text`;
    const [still] = (await tx.execute<{ ok: boolean }>(sql`SELECT (${eligibleSql(k, kk)} AND ${remainingSql(k, kk)}) AS ok`)).rows;
    if (!still?.ok) return "skipped";
    // The owner read before the lock must still be the row's owner: an
    // ownerless row read as owned (or the reverse) is retried next run.
    if ((await ownerOf(kind, key, tx)) !== owner) return "skipped";

    const holds = await tx.select().from(preservationClaimsTable).where(and(
      eq(preservationClaimsTable.targetKind, kind), eq(preservationClaimsTable.targetKey, key),
      eq(preservationClaimsTable.kind, "hold"), isNull(preservationClaimsTable.releasedAt),
    )).for("update");
    const copies = await tx.select({ id: handlingCopiesTable.id, objectPath: handlingCopiesTable.objectPath }).from(handlingCopiesTable).where(and(
      eq(handlingCopiesTable.targetKind, kind), eq(handlingCopiesTable.targetKey, key), isNull(handlingCopiesTable.destroyedAt),
    )).for("update");
    const originals = [...new Set([
      ...holds.flatMap((h) => h.material.objectPaths ?? []),
      ...(await originalPaths(kind, key, tx)),
    ])].sort();

    // A shared file is checked before anything is deleted (Astra C6).
    const shared = await otherRowsNaming(tx, kind, key, originals);
    if (shared > 0) throw new DisposalIncomplete(`${shared} other content row(s) name this item's files`);

    // The copies: restricted handling files, one at a time.
    for (const c of copies) if (c.objectPath) await storage.deleteObject(c.objectPath, { force: true });
    if (copies.length > 0) {
      await tx.update(handlingCopiesTable).set({ destroyedAt: new Date(), textContent: null })
        .where(inArray(handlingCopiesTable.id, copies.map((c) => c.id)));
    }

    // The hold first, then the original's files through the boundary, one
    // per call so no delete outlives a failure. Any file still kept is
    // another claim's, which the recheck ruled out: it stops the item.
    if (holds.length > 0) {
      await tx.update(preservationClaimsTable).set({ releasedAt: new Date(), releasedBy: null })
        .where(inArray(preservationClaimsTable.id, holds.map((h) => h.id)));
    }
    for (const path of originals) {
      const { kept } = await destroyStoredFiles(tx, storage, [path]);
      if (kept.length > 0) throw new DisposalIncomplete("a claim still protects one of the original's files");
    }

    const rowRemoved = await removeRow(tx, kind, key);

    await tx.insert(adminActionsTable).values({
      actorId: null,
      action: "child_safety_disposal" satisfies AdminAction,
      detail: {
        actor: DISPOSAL_ACTOR, kind, key,
        cases: (await tx.execute<{ id: string }>(sql`SELECT id FROM ${caseSetSql(k, kk)} cs(id) ORDER BY id`)).rows.map((r) => Number(r.id)),
        copiesDestroyed: copies.length, filesDestroyed: originals.length, rowRemoved, holdsReleased: holds.length,
      },
    });
    return "destroyed";
  });
}

/**
 * The item's content row, removed the way the content purger removes it, with
 * a photo takedown's side effects: its copies at the image engine released,
 * its derivatives made due for the purger, and its owner's profile picture
 * cleared if it was this photo.
 */
async function removeRow(tx: Tx, kind: PictureKind, key: string): Promise<boolean> {
  if (kind === "overhype") {
    const id = positiveInt(key);
    if (id === null) return false;
    await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "overhype"), eq(reactionsTable.targetId, id)));
    return (await tx.delete(overhypesTable).where(eq(overhypesTable.id, id)).returning({ id: overhypesTable.id })).length > 0;
  }
  if (kind === "ai_image") {
    const id = positiveInt(key);
    if (id === null) return false;
    return (await tx.delete(userAiImagesTable).where(eq(userAiImagesTable.id, id)).returning({ id: userAiImagesTable.id })).length > 0;
  }
  const t = uploadImageMetadataTable;
  const now = new Date();
  // Its derivatives first (they name it), made due for the content purger.
  await tx.update(t).set({ deletedAt: sql`coalesce(deleted_at, ${now.toISOString()}::timestamptz)`, purgeAfter: now })
    .where(eq(t.sourceObjectPath, key));
  await releaseVendorCopiesForUploads(tx, [key]);
  const [row] = await tx.delete(t).where(eq(t.objectPath, key)).returning({ ownerId: t.userId });
  if (!row) return false;
  if (row.ownerId) {
    await tx.update(usersTable).set({ profileImageUrl: null, noAutoPicture: true })
      .where(and(eq(usersTable.id, row.ownerId), sql`${usersTable.profileImageUrl} LIKE ${"%" + key}`));
  }
  return true;
}

/**
 * One run: every due item attempted once, page after page, so items that keep failing never hold back the
 * ones after them (#1655). The next run starts again from the first. `only` restricts the run to these items
 * and `pageSize` shortens its pages (tests: every file in a shard shares one database).
 */
export async function disposeChildSafetyMaterial(opts: { storage?: Remover; only?: Item[]; pageSize?: number } = {}): Promise<DisposalResult> {
  const storage = opts.storage ?? new ObjectStorageService();
  const out: DisposalResult = { destroyed: 0, failed: 0 };
  let after: Item | null = null;
  for (;;) {
    const page = await dueItems(after, opts.pageSize ?? BATCH, opts.only);
    if (page.length === 0) break;
    for (const item of page) {
      after = item;
      try {
        if ((await disposeOne(item.kind, item.key, storage)) === "destroyed") out.destroyed++;
      } catch (err) {
        out.failed++;
        logger.error({ err, kind: item.kind, key: item.key }, "[reports] child-safety disposal could not complete; retried next run");
      }
    }
  }
  if (out.failed > 0) reportOperationalAlert("report_attention", { step: "child_safety_disposal", failed: out.failed });
  return out;
}
