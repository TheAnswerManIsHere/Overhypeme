/**
 * @purpose Which representation a sized request is served, after its route has run its existing decision on the source, unchanged (plan PLAN_SCREEN_SIZE_COPIES.md, *Serving*; Issue #2017): the ready copy for (source, size); the source itself as a plain response when the size does not apply to the kind or the source is within its bound; or the source as a no-store fallback while an applicable copy is not ready, which queues its repair.
 * @subsystem media
 */
import type { File } from "@google-cloud/storage";
import { desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable, type CopySize } from "@workspace/db/schema";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { logger } from "../logger";
import { publishedCopyOf, sourceKindOf } from "./maker";
import { APPLICABLE_SIZES, GENERATED_KINDS, withinBound } from "./sizes";
import { repairOnRead } from "./work";

export type Representation =
  /** The source, as an ordinary response: the size does not apply, or the source already fits it. */
  | { kind: "source" }
  /** The ready copy's file; served with the cache decision the source would get. */
  | { kind: "copy"; file: File; objectPath: string }
  /** The source, because an applicable copy is not ready: always no-store, and its work is queued. */
  | { kind: "fallback" };

let fileOverride: ((objectPath: string) => Promise<File>) | null = null;
/** Test seam: resolve a copy's file without storage. */
export function __setCopyFileForTest(fn: typeof fileOverride): void {
  fileOverride = fn;
}

/**
 * Choose what a sized request for `sourcePath` is served. Called only after the route's own access decision
 * on the source allowed it. A storage error other than a confirmed-missing file reading the copy falls back
 * (nothing has been sent yet) without retiring the copy.
 */
export async function chooseRepresentation(sourcePath: string, size: CopySize): Promise<Representation> {
  const kind = await sourceKindOf(db, sourcePath);
  // A kind this release does not make copies of keeps today's behaviour (Phase 2's memes and Overhypes).
  if (!kind || !GENERATED_KINDS.includes(kind) || !APPLICABLE_SIZES[kind].includes(size)) return { kind: "source" };
  const row = await publishedCopyOf(sourcePath, size);
  if (row && row.objectPath == null) return { kind: "source" };
  if (row?.objectPath) {
    try {
      const file = await (fileOverride ?? ((p: string) => new ObjectStorageService().getObjectEntityFile(p)))(row.objectPath);
      return { kind: "copy", file, objectPath: row.objectPath };
    } catch (err) {
      if (err instanceof ObjectNotFoundError) void repairOnRead(sourcePath, { size, objectPath: row.objectPath });
      else logger.warn({ err, sourcePath, size }, "[picture-copies] a copy could not be read; serving its source");
      return { kind: "fallback" };
    }
  }
  // No row yet: a source its record shows already within the bound is a plain response, never outstanding.
  const [rec] = await db.select({ width: imageProvenanceTable.width, height: imageProvenanceTable.height }).from(imageProvenanceTable)
    .where(eq(imageProvenanceTable.objectPath, sourcePath)).orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  if (rec?.width && rec.height && withinBound(size, rec.width, rec.height)) return { kind: "source" };
  void repairOnRead(sourcePath);
  return { kind: "fallback" };
}
