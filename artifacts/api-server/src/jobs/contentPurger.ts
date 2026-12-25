/**
 * @purpose The content purger (launch Phase 5, plan "The purge job"): hourly, it removes from Overhype.me every photo, generated image and Overhype whose owner deleted it more than the restore window ago. Each row is claimed under its owner's lock and re-read, its storage objects deleted through preserve-before-change (the 7-day media backup keeps them, S15), then the row itself.
 * @subsystem studio
 */
import { dropOnPurge } from "../lib/itemStatus";
import type { ReportTargetKind } from "@workspace/db/schema";
import { keyOf } from "../lib/reports/restrictions";
import { destroyStoredFiles, holdBoundaryShared, preservationBlockedSql } from "../lib/reports/preservation";
import { db } from "@workspace/db";
import { overhypesTable, reactionsTable, uploadImageMetadataTable, userAiImagesTable } from "@workspace/db/schema";
import { and, asc, eq, getTableName, gt, inArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { aiImageIsOwnersOwn, lockOwnerContent, ownerStaying, purgeDue, type ContentTable } from "../lib/contentVisibility";
import { reconcileUsedInOverhype } from "../lib/memberPictures/usedInOverhype";
import { logger } from "../lib/logger";
import { ObjectStorageService } from "../lib/objectStorage";
import { aiImageObjectPaths, enlargedPathsSql } from "../lib/objectAccess";
import { photoEnlargedPathsSql, uploadObjectPaths } from "../lib/enlargements/files";
import { overhypeEnlargedPathsSql, overhypeFilePaths } from "../lib/enlargements/overhypes";

const BATCH = 50;

export interface PurgeCounts {
  /** Rows past their window when the run looked. */
  selected: number;
  /** Rows removed, with their objects. */
  purged: number;
  /** Rows restored, or claimed by another run, between selection and claim. */
  skipped: number;
  /** Rows whose objects could not be deleted (a media-backup refusal, say); left for the next run. */
  failed: number;
}

export interface ContentPurgeResult {
  photos: PurgeCounts;
  generated: PurgeCounts;
  overhypes: PurgeCounts;
}

/** `ids` restricts the run to those rows; tests use it, since every file in a shard shares one database. */
export interface PurgeScope {
  photoPaths?: string[];
  generatedIds?: number[];
  overhypeIds?: number[];
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const zero = (): PurgeCounts => ({ selected: 0, purged: 0, skipped: 0, failed: 0 });


/**
 * Runs one claim: in a transaction, under the owner's lock, re-reads the row
 * (it must still be deleted and past its window: a restore in between wins),
 * deletes its objects, then the row. Returns what happened.
 */
async function purgeOne(
  ownerId: string | null,
  claim: (tx: Tx) => Promise<boolean>,
  destroy: (tx: Tx) => Promise<void>,
  label: Record<string, unknown>,
): Promise<"purged" | "skipped" | "failed"> {
  try {
    return await db.transaction(async (tx) => {
      await lockOwnerContent(tx, ownerId);
      // The preservation boundary, before the recheck: a claim placed after
      // this waits for the purge; one placed before it is seen by the recheck.
      await holdBoundaryShared(tx);
      if (!(await claim(tx))) return "skipped" as const;
      await destroy(tx);
      return "purged" as const;
    });
  } catch (err) {
    logger.warn({ err, ...label }, "[content-purger] could not purge; left for the next run");
    return "failed";
  }
}

/** One table's purge: its rows past their window, keyset-paged, each claimed and destroyed by `purgeOne`. */
async function purgeTable<K extends string | number>(
  spec: {
    table: ContentTable;
    /** The row's key column and the owner whose lock it is claimed under. */
    key: PgColumn;
    owner: PgColumn;
    /** Restricts the run to these keys (tests). */
    only: K[] | undefined;
    /** Deletes the row's storage objects and then the row, inside the claim. */
    destroy: (tx: Tx, key: K) => Promise<void>;
    /** The row's report target kind: an unsatisfied preservation claim on it skips the row. */
    kind: ReportTargetKind;
  },
  now: Date,
  counts: PurgeCounts,
): Promise<void> {
  const { table, key, owner } = spec;
  let after: K | null = null;
  for (;;) {
    const rows = (await db
      .select({ key, owner })
      .from(table)
      .where(and(
        purgeDue(table, now),
        after !== null ? gt(key, after) : undefined,
        spec.only ? inArray(key, spec.only) : undefined,
      ))
      .orderBy(asc(key))
      .limit(BATCH)) as Array<{ key: K; owner: string | null }>;
    if (rows.length === 0) return;
    for (const row of rows) {
      after = row.key;
      counts.selected++;
      const outcome = await purgeOne(
        row.owner,
        // Re-read under the lock: a restore since the selection wins, an
        // owner whose account is being deleted leaves the row to that purge,
        // and an unsatisfied preservation claim (launch Phase 9, increment 2)
        // keeps the row and its files until the claim is satisfied.
        async (tx) => (await tx.select({ key }).from(table).where(and(
          eq(key, row.key), purgeDue(table), ownerStaying(table), sql`NOT ${preservationBlockedSql(spec.kind, keyOf[spec.kind]())}`,
        )).for("update")).length > 0,
        (tx) => spec.destroy(tx, row.key),
        { table: getTableName(table), key: row.key },
      );
      counts[outcome]++;
    }
  }
}

/**
 * One pass over all three tables. Rows with `purge_after` null — deleted
 * before the restore window existed, the content launch Phase 4 retired —
 * are never selected. Idempotent: an object already gone counts as deleted,
 * and a row already purged is not there to select.
 */
export async function runContentPurger(scope: PurgeScope = {}, now = new Date()): Promise<ContentPurgeResult> {
  // Before any Overhype's row goes: the only record, for a picture its save did not mark, that it was made into one.
  // A failure stops the run: what a purge erases cannot be worked out again.
  const marked = await reconcileUsedInOverhype();
  if (marked > 0) logger.info({ marked }, "[content-purger] marked AI Images already made into an Overhype");
  const storage = new ObjectStorageService();
  const result: ContentPurgeResult = { photos: zero(), generated: zero(), overhypes: zero() };
  const photos = uploadImageMetadataTable;
  await purgeTable({
    table: photos, key: photos.objectPath, owner: photos.userId, only: scope.photoPaths, kind: "photo",
    destroy: async (tx, objectPath: string) => {
      // The photo and the larger copy "Max it" made of it (D4). Its runs keep their places, unnamed, by
      // their foreign key's ON DELETE SET NULL.
      const [row] = await tx.select({ objectPath: photos.objectPath, enlargedPaths: photoEnlargedPathsSql }).from(photos).where(eq(photos.objectPath, objectPath));
      await destroyStoredFiles(tx, storage, uploadObjectPaths(row ?? { objectPath, enlargedPaths: [] }));
      await tx.delete(photos).where(eq(photos.objectPath, objectPath));
    },
  }, now, result.photos);

  const generated = userAiImagesTable;
  await purgeTable({
    table: generated, key: generated.id, owner: generated.userId, only: scope.generatedIds, kind: "ai_image",
    destroy: async (tx, id: number) => {
      // The image is destroyed only when nothing else still serves it: no
      // fact gallery (a shared background is everyone's), and no other row
      // naming the same file.
      const [row] = await tx
        .select({
          storagePath: generated.storagePath,
          markedPath: generated.markedPath,
          enlargedPaths: enlargedPathsSql,
          own: aiImageIsOwnersOwn(generated),
          // Spelled with the outer table's name: a single-table select renders
          // its columns unqualified, which inside this subquery would bind to `o`.
          others: sql<number>`(SELECT count(*)::int FROM user_ai_images o WHERE o.storage_path = user_ai_images.storage_path AND o.id <> user_ai_images.id)`,
        })
        .from(generated)
        .where(eq(generated.id, id));
      if (row && row.own && row.others === 0) await destroyStoredFiles(tx, storage, aiImageObjectPaths(row));
      await tx.delete(generated).where(eq(generated.id, id));
      // A maker's delete stops explaining itself at the purge; a removal's record stays (Q60: 1).
      await dropOnPurge(tx, "ai_image", [id]);
    },
  }, now, result.generated);

  const overhypes = overhypesTable;
  await purgeTable({
    table: overhypes, key: overhypes.id, owner: overhypes.createdById, only: scope.overhypeIds, kind: "overhype",
    destroy: async (tx, id: number) => {
      const [row] = await tx.select({ slug: overhypes.permalinkSlug, filePath: overhypes.filePath, enlargedPaths: overhypeEnlargedPathsSql }).from(overhypes).where(eq(overhypes.id, id));
      // The Overhype's own files only, in every key form it can use, and its larger
      // file (D5): never the photo it was made from (S14). A key it never used
      // is absent, which counts as deleted.
      if (row) await destroyStoredFiles(tx, storage, overhypeFilePaths(row));
      await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "overhype"), eq(reactionsTable.targetId, id)));
      await tx.delete(overhypes).where(eq(overhypes.id, id));
      await dropOnPurge(tx, "overhype", [id]);
    },
  }, now, result.overhypes);
  const total = result.photos.selected + result.generated.selected + result.overhypes.selected;
  if (total > 0) logger.info(result, "[content-purger] run");
  return result;
}
