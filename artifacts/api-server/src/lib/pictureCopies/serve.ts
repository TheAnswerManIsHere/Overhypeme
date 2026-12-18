/**
 * @purpose Which representation a sized request is served, after its route has run its existing decision on the source, unchanged (plan PLAN_SCREEN_SIZE_COPIES.md, *Serving*; Issue #2017): the ready copy for (source, size); the source itself as a plain response when the size does not apply to the kind or the source is within its bound; or the source as a no-store fallback while an applicable copy is not ready, which queues its repair. A copy is handed back only once its download is prepared, so a failure before any byte is sent falls back to the source; and each representation carries its own validator.
 * @subsystem media
 */
import type { File } from "@google-cloud/storage";
import type { Request, Response as ExpressResponse } from "express";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable, type CopySize } from "@workspace/db/schema";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { logger } from "../logger";
import { publishedCopyOf, sourceKindOf } from "./maker";
import { APPLICABLE_SIZES, GENERATED_KINDS, withinBound } from "./sizes";
import { repairOnRead } from "./work";

export type Representation =
  /** The source, as an ordinary response: the size does not apply, or the source already fits it. */
  | { kind: "source"; etag: string | null }
  /** The ready copy, its download already prepared; served with the cache decision the source would get. */
  | { kind: "copy"; download: Response; objectPath: string; etag: string | null }
  /** The source, because an applicable copy is not ready or could not be prepared: always no-store, and its work is queued. */
  | { kind: "fallback"; etag: string | null };

let fileOverride: ((objectPath: string) => Promise<File>) | null = null;
/** Test seam: resolve a copy's file without storage. */
export function __setCopyFileForTest(fn: typeof fileOverride): void {
  fileOverride = fn;
}

/** A strong validator from a content hash: the served representation's own bytes, never another's. */
function etagOf(sha256: string | null | undefined): string | null {
  return sha256 ? `"${sha256}"` : null;
}

/** The stored source's byte size, from its upload row (what was stored, re-encoded or not). */
async function sourceByteSize(sourcePath: string): Promise<number | null> {
  const r = await db.execute(sql`SELECT file_size_bytes FROM upload_image_metadata WHERE object_path = ${sourcePath} LIMIT 1`);
  const row = r.rows[0] as { file_size_bytes: number } | undefined;
  return row ? Number(row.file_size_bytes) : null;
}

async function sourceRecord(sourcePath: string) {
  const [rec] = await db.select({ width: imageProvenanceTable.width, height: imageProvenanceTable.height, sha256: imageProvenanceTable.sha256 })
    .from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, sourcePath)).orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  return rec ?? null;
}

/**
 * Choose what a sized request for `sourcePath` is served. Called only after the route's own access decision
 * on the source allowed it. A copy is chosen only once its file is found and its download prepared (the
 * metadata and access-policy reads `downloadObject` makes); any failure before then falls back to the source.
 * Only a confirmed-missing file retires the copy's row; a transient error leaves it.
 */
export async function chooseRepresentation(sourcePath: string, size: CopySize, cacheTtlSec: number): Promise<Representation> {
  const kind = await sourceKindOf(db, sourcePath);
  // A kind this release does not make copies of keeps today's behaviour (Phase 2's memes and Overhypes).
  if (!kind || !GENERATED_KINDS.includes(kind) || !APPLICABLE_SIZES[kind].includes(size)) {
    return { kind: "source", etag: etagOf((await sourceRecord(sourcePath))?.sha256) };
  }
  const row = await publishedCopyOf(sourcePath, size);
  if (row && row.objectPath == null) return { kind: "source", etag: etagOf((await sourceRecord(sourcePath))?.sha256) };
  // A copy stored before copies had to be smaller than their source is never served in its place: the size
  // answers with the source, as one within the bound does.
  if (row?.objectPath && row.byteSize != null && (await sourceByteSize(sourcePath) ?? Infinity) <= row.byteSize) {
    return { kind: "source", etag: etagOf((await sourceRecord(sourcePath))?.sha256) };
  }
  if (row?.objectPath) {
    try {
      const storage = new ObjectStorageService();
      const file = await (fileOverride ?? ((p: string) => storage.getObjectEntityFile(p)))(row.objectPath);
      const download = await storage.downloadObject(file, cacheTtlSec);
      return { kind: "copy", download, objectPath: row.objectPath, etag: etagOf(row.sha256) };
    } catch (err) {
      if (err instanceof ObjectNotFoundError) void repairOnRead(sourcePath, { size, objectPath: row.objectPath });
      else logger.warn({ err, sourcePath, size }, "[picture-copies] a copy could not be prepared; serving its source");
      return { kind: "fallback", etag: etagOf((await sourceRecord(sourcePath).catch(() => null))?.sha256) };
    }
  }
  // No row yet: a source its record shows already within the bound is a plain response, never outstanding.
  const rec = await sourceRecord(sourcePath);
  if (rec?.width && rec.height && withinBound(size, rec.width, rec.height)) return { kind: "source", etag: etagOf(rec.sha256) };
  void repairOnRead(sourcePath);
  return { kind: "fallback", etag: etagOf(rec?.sha256) };
}

/**
 * Answer a sized request's validator, after the selection: set the served representation's ETag and, when the
 * request already holds exactly that representation, end with 304 and send nothing. Returns true when it did.
 */
export function answerConditional(req: Request, res: ExpressResponse, representation: Representation): boolean {
  if (!representation.etag) return false;
  res.setHeader("ETag", representation.etag);
  const held = String(req.headers["if-none-match"] ?? "").split(",").map((t) => t.trim().replace(/^W\//, ""));
  if (!held.includes(representation.etag)) return false;
  if (representation.kind === "copy") representation.download.body?.cancel().catch(() => {});
  res.status(304).end();
  return true;
}
