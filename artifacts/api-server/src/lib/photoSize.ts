/**
 * @purpose A photo's size against the minimum the AI can work with (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md, workstream #2018): the shorter side of an image as stored (an animation's canvas, never its stacked frames), and a stored upload's recorded size, resolved when it was recorded as 0 × 0 (older profile photos) from its provenance record and then from the stored original. Shared by the upload pipeline, every path that gives a stored photo to the AI, the uploads listing and the backfill, so all measure the same way.
 * @subsystem visual-pipeline
 */
import sharp, { type Metadata } from "sharp";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  PHOTO_SIZE_UNREADABLE_CODE,
  PHOTO_SIZE_UNREADABLE_MESSAGE,
  PHOTO_TOO_SMALL_CODE,
  PHOTO_TOO_SMALL_MESSAGE,
  isPhotoSizeKnown,
  isUnderPhotoMinimum,
  type PhotoSize,
} from "@workspace/api-zod";
import { ObjectStorageService } from "./objectStorage";
import { memberRefusal } from "./memberRefusal";

/**
 * The size an image is shown at, from sharp's metadata. With every frame
 * loaded, an animation's `height` is all its frames stacked; its canvas is
 * `pageHeight`. A still photo whose orientation tag turns it on its side is
 * reported upright.
 */
export function displayedSize(meta: Metadata): PhotoSize | null {
  const width = meta.width ?? 0;
  const height = (meta.pages ?? 1) > 1 && meta.pageHeight ? meta.pageHeight : meta.height ?? 0;
  if (!(width > 0 && height > 0)) return null;
  return (meta.orientation ?? 1) >= 5 ? { width: height, height: width } : { width, height };
}

export { isUnderPhotoMinimum as isUnderMinimum };
export type { PhotoSize };

/** Read an image's displayed size from its bytes; null when the bytes do not read as an image. */
export async function measureImageBytes(bytes: Buffer): Promise<PhotoSize | null> {
  try {
    return displayedSize(await sharp(bytes, { animated: true }).metadata());
  } catch {
    return null;
  }
}

/** The refusal body for a photo under the minimum: its own code, so no generic 422 handling hides it. */
export function photoTooSmallBody(): Record<string, unknown> {
  return memberRefusal(PHOTO_TOO_SMALL_MESSAGE, { code: PHOTO_TOO_SMALL_CODE });
}

/** The refusal body for a photo whose size could not be read: retryable, never "too small". */
export function photoSizeUnreadableBody(): Record<string, unknown> {
  return memberRefusal(PHOTO_SIZE_UNREADABLE_MESSAGE, { code: PHOTO_SIZE_UNREADABLE_CODE });
}

const storage = new ObjectStorageService();

const defaultReader = async (objectPath: string): Promise<Buffer> => {
  const file = await storage.getObjectEntityFile(objectPath);
  const res = await storage.downloadObject(file);
  return Buffer.from(await res.arrayBuffer());
};
let readStoredBytes = defaultReader;
/** Test seam: replaces reading the stored original's bytes; null restores it. */
export function __setStoredBytesReaderForTest(reader: ((objectPath: string) => Promise<Buffer>) | null): void {
  readStoredBytes = reader ?? defaultReader;
}

/** An upload row whose size is unknown: recorded as 0 × 0 (older profile photos). */
const UNKNOWN_SIZE = sql`(width IS NULL OR width <= 0 OR height IS NULL OR height <= 0)`;

/**
 * Measure a stored upload whose recorded size is unknown: its provenance
 * record's size when one holds it, else the stored original's bytes. Null when
 * neither can be read. Writes nothing.
 */
export async function measureStoredUpload(objectPath: string): Promise<PhotoSize | null> {
  const prov = await db.execute(sql`
    SELECT width, height FROM image_provenance
    WHERE object_path = ${objectPath} AND width > 0 AND height > 0
    ORDER BY created_at DESC LIMIT 1
  `);
  const row = prov.rows[0] as unknown as PhotoSize | undefined;
  if (row) return { width: row.width, height: row.height };
  try {
    return await measureImageBytes(await readStoredBytes(objectPath));
  } catch {
    return null;
  }
}

/**
 * Record a measured size on an upload row still recorded as 0 × 0, and only
 * then: a size recorded meanwhile (another request, the backfill, #2017's
 * pass) is kept. `is_low_res` is left as it is. Returns whether it wrote.
 */
export async function recordMeasuredSize(objectPath: string, size: PhotoSize): Promise<boolean> {
  const res = await db.execute(sql`
    UPDATE upload_image_metadata SET width = ${size.width}, height = ${size.height}
    WHERE object_path = ${objectPath} AND ${UNKNOWN_SIZE}
  `);
  return (res.rowCount ?? 0) > 0;
}

/** Where a stored photo stands against the minimum. */
export type StoredPhotoVerdict = { state: "ok"; size: PhotoSize } | { state: "too_small"; size: PhotoSize } | { state: "unreadable" };

/**
 * A stored upload's size against the minimum, for a request about to give the
 * photo to the AI or make it a profile photo. An unknown recorded size is
 * measured, and recorded when `persist` is set: the listing never sets it,
 * since support staff may read it with look-only access (plan, C9).
 */
export async function storedPhotoVerdict(objectPath: string, opts: { persist: boolean } = { persist: true }): Promise<StoredPhotoVerdict> {
  const rows = await db.execute(sql`SELECT width, height FROM upload_image_metadata WHERE object_path = ${objectPath} LIMIT 1`);
  const row = rows.rows[0] as { width: number | null; height: number | null } | undefined;
  let size: PhotoSize | null = row && isPhotoSizeKnown(row.width, row.height) ? { width: row.width!, height: row.height! } : null;
  if (!size) {
    size = await measureStoredUpload(objectPath);
    if (!size) return { state: "unreadable" };
    if (opts.persist && row) await recordMeasuredSize(objectPath, size);
  }
  return isUnderPhotoMinimum(size) ? { state: "too_small", size } : { state: "ok", size };
}

/** The HTTP refusal a verdict means for a route, or null when the photo may be used. */
export function refusalForVerdict(verdict: StoredPhotoVerdict): { status: number; body: Record<string, unknown> } | null {
  if (verdict.state === "too_small") return { status: 422, body: photoTooSmallBody() };
  if (verdict.state === "unreadable") return { status: 503, body: photoSizeUnreadableBody() };
  return null;
}

export interface SizeBackfillCounts { selected: number; written: number; wouldWrite: number; skipped: number; failed: number }

/**
 * The one-time backfill of upload rows recorded as 0 × 0 (plan
 * PLAN_MIN_PHOTO_SIZE.md, Data Model): each measured as `measureStoredUpload`
 * measures, provenance first. A dry run writes nothing and counts what it
 * would write; an apply writes only rows still 0 × 0, so a size recorded
 * meanwhile is kept and a second run is a no-op. An unreadable photo is
 * skipped and counted, and is measured when it is next used. `is_low_res` and
 * every other column are left as they are.
 */
export async function backfillUploadSizes(opts: { apply: boolean; batch?: number }): Promise<SizeBackfillCounts> {
  const counts: SizeBackfillCounts = { selected: 0, written: 0, wouldWrite: 0, skipped: 0, failed: 0 };
  const batch = opts.batch ?? 200;
  let after = "";
  for (;;) {
    const rows = await db.execute(sql`
      SELECT object_path FROM upload_image_metadata
      WHERE ${UNKNOWN_SIZE} AND object_path > ${after}
      ORDER BY object_path LIMIT ${batch}
    `);
    const paths = (rows.rows as { object_path: string }[]).map((r) => r.object_path);
    if (paths.length === 0) return counts;
    after = paths[paths.length - 1];
    for (const objectPath of paths) {
      counts.selected++;
      const size = await measureStoredUpload(objectPath);
      if (!size) { counts.skipped++; continue; }
      if (!opts.apply) { counts.wouldWrite++; continue; }
      try {
        if (await recordMeasuredSize(objectPath, size)) counts.written++;
      } catch {
        counts.failed++;
      }
    }
  }
}
