/**
 * @purpose Which representation a sized request is served, after its route has run its existing decision on the source, unchanged (plan PLAN_SCREEN_SIZE_COPIES.md, *Serving*; Issue #2017): the ready copy for (source, size); the source itself as a plain response when the size does not apply to the kind or the source is within its bound; or the source as a no-store fallback while an applicable copy is not ready, which queues its repair. A copy is handed back only once its download is prepared, so a failure before any byte is sent falls back to the source; and each representation carries its own validator.
 * @subsystem media
 */
import type { File } from "@google-cloud/storage";
import type { Request, Response as ExpressResponse } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable, type CopySize } from "@workspace/db/schema";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { CACHE, setNoStore, setPublicCache, setPublicCors } from "../cacheHeaders";
import { sendStorageBody } from "../sendStorageBody";
import { logger } from "../logger";
import { publishedCopyOf, sourceOf } from "./maker";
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

async function sourceRecord(sourcePath: string) {
  const [rec] = await db.select({ width: imageProvenanceTable.width, height: imageProvenanceTable.height, sha256: imageProvenanceTable.sha256 })
    .from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, sourcePath)).orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  return rec ?? null;
}

/**
 * The one test of "this copy can be served": its file is found and `prepare` succeeds on it. Null when not, after
 * which the source is what a request for this size gets. Only a confirmed-missing file queues the repair that
 * retires the copy's row; a transient error leaves it. The image routes and the link preview share it, so a
 * preview never states the size of a copy that would not be delivered.
 */
async function openCopy<T>(sourcePath: string, size: CopySize, objectPath: string, prepare: (storage: ObjectStorageService, file: File) => Promise<T>): Promise<T | null> {
  try {
    const storage = new ObjectStorageService();
    return await prepare(storage, await (fileOverride ?? ((p: string) => storage.getObjectEntityFile(p)))(objectPath));
  } catch (err) {
    if (err instanceof ObjectNotFoundError) void repairOnRead(sourcePath, { size, objectPath });
    else logger.warn({ err, sourcePath, size }, "[picture-copies] a copy could not be prepared; its source is served");
    return null;
  }
}

/**
 * Choose what a sized request for `sourcePath` is served. Called only after the route's own access decision
 * on the source allowed it. A copy is chosen only once its file is found and its download prepared (the
 * metadata and access-policy reads `downloadObject` makes); any failure before then falls back to the source.
 * Only a confirmed-missing file retires the copy's row; a transient error leaves it.
 */
export async function chooseRepresentation(sourcePath: string, size: CopySize, cacheTtlSec: number): Promise<Representation> {
  const kind = (await sourceOf(db, sourcePath))?.kind;
  // A path that is no copy source (an AI reference image, say) keeps today's behaviour.
  if (!kind || !GENERATED_KINDS.includes(kind) || !APPLICABLE_SIZES[kind].includes(size)) {
    return { kind: "source", etag: etagOf((await sourceRecord(sourcePath))?.sha256) };
  }
  const row = await publishedCopyOf(sourcePath, size);
  if (row && row.objectPath == null) return { kind: "source", etag: etagOf((await sourceRecord(sourcePath))?.sha256) };
  if (row?.objectPath) {
    const download = await openCopy(sourcePath, size, row.objectPath, (storage, file) => storage.downloadObject(file, cacheTtlSec));
    return download
      ? { kind: "copy", download, objectPath: row.objectPath, etag: etagOf(row.sha256) }
      : { kind: "fallback", etag: etagOf((await sourceRecord(sourcePath).catch(() => null))?.sha256) };
  }
  // No row yet: a source its record shows already within the bound is a plain response, never outstanding.
  const rec = await sourceRecord(sourcePath);
  if (rec?.width && rec.height && withinBound(size, rec.width, rec.height, kind)) return { kind: "source", etag: etagOf(rec.sha256) };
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

/**
 * Serve a sized request for a picture route that has already run its own decision on the source, unchanged,
 * and found it may be served (plan, *Serving*): `/overhypes/:slug/image`, `/ai-images/:slug/image` and
 * `/overhypes/ai-user/image`. `cache` is the decision that route makes for its source: `public` (shared caching,
 * as the source's public answer), `private` (the browser alone, an hour) or `no-store`. A ready copy gets that
 * decision; a fallback is always no-store. The validator is the served representation's own, answered after
 * the selection; a source that cannot be read is a 404, as the unsized route answers.
 */
export async function sendSized(
  req: Request,
  res: ExpressResponse,
  a: { sourcePath: string; size: CopySize; cache: "public" | "private" | "no-store"; fallbackType: string; log: Record<string, unknown> },
): Promise<void> {
  const storage = new ObjectStorageService();
  const ttl = a.cache === "public" ? 86400 : 3600;
  const representation = await chooseRepresentation(a.sourcePath, a.size, ttl);
  const setCache = () => {
    if (representation.kind === "fallback" || a.cache === "no-store") {
      setNoStore(res);
      if (a.cache === "public") setPublicCors(res);
    } else if (a.cache === "public") {
      setPublicCache(res, CACHE.OVERHYPE_IMAGE);
      setPublicCors(res);
    } else {
      res.setHeader("Cache-Control", CACHE.PRIVATE_OBJECT);
    }
  };
  setCache();
  if (answerConditional(req, res, representation)) return;
  let response: Response;
  try {
    response = representation.kind === "copy"
      ? representation.download
      : await storage.downloadObject(await (fileOverride ?? ((p: string) => storage.getObjectEntityFile(p)))(a.sourcePath), ttl);
  } catch (err) {
    logger.warn({ err, ...a.log, size: a.size }, "[picture-copies] a sized picture's source could not be read");
    if (!res.headersSent) { setNoStore(res); res.removeHeader("ETag"); res.status(404).end(); }
    return;
  }
  res.status(response.status);
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "cache-control") res.setHeader(key, value);
  });
  if (!response.headers.get("content-type")) res.setHeader("Content-Type", a.fallbackType);
  setCache();
  await sendStorageBody(res, response.body, a.log);
}

/**
 * What a link preview states for a picture's `og` size (plan, *Client*): the delivered file's stored width and
 * height once the representation is settled (a ready copy whose file can be served now, or the source when it is already within the bound),
 * or `provisional` while a copy is still to come or cannot be served, when the preview names no dimensions and is not cached (its
 * HTML is cached apart from the image). A provisional answer queues the copy's work. Null when the path is
 * no source with an `og` size: the card keeps today's unsized image and nominal size.
 */
export async function ogDimensions(path: string): Promise<{ width: number; height: number } | "provisional" | null> {
  const sourcePath = new ObjectStorageService().normalizeObjectEntityPath(path);
  const kind = (await sourceOf(db, sourcePath).catch(() => null))?.kind;
  if (!kind || !GENERATED_KINDS.includes(kind) || !APPLICABLE_SIZES[kind].includes("og")) return null;
  const row = await publishedCopyOf(sourcePath, "og").catch(() => null);
  if (row?.objectPath && !(await openCopy(sourcePath, "og", row.objectPath, (storage, file) => storage.objectHeaders(file)))) return "provisional";
  if (row?.width && row.height) return { width: row.width, height: row.height };
  const rec = await sourceRecord(sourcePath).catch(() => null);
  if (rec?.width && rec.height && withinBound("og", rec.width, rec.height, kind)) return { width: rec.width, height: rec.height };
  void repairOnRead(sourcePath);
  return "provisional";
}
