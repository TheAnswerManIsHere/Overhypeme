import { createHash } from "crypto";

/**
 * Computes a 2-hex-character SHA-256 hash prefix from a filename.
 * Distributes keys across 256 buckets (00–ff) to avoid GCS sequential-prefix
 * hotspotting. The prefix is computed from the filename portion only (the part
 * AFTER the hash directory), so the same logical file always hashes the same way.
 */
export function hashPrefix(filename: string): string {
  return createHash("sha256").update(filename).digest("hex").substring(0, 2);
}

/**
 * Key for an AI-generated background image (shared, system-owned).
 * Format: ai-backgrounds/{hash2}/{factId}-{gender}-{uniqueKey}.{ext}
 *    Ref: ai-backgrounds/{hash2}/{factId}-{gender}-ref-{uniqueKey}.{ext}
 */
export function aiBackgroundKey(
  factId: number,
  gender: string,
  uniqueKey: string,
  ext: string = "png",
  isRef: boolean = false
): string {
  const filename = isRef
    ? `${factId}-${gender}-ref-${uniqueKey}.${ext}`
    : `${factId}-${gender}-${uniqueKey}.${ext}`;
  return `ai-backgrounds/${hashPrefix(filename)}/${filename}`;
}

/**
 * Key for a pre-rendered meme composite.
 * Format: memes/{hash2}/{slug}.{ext}
 */
export function memeKey(slug: string, ext: string = "jpg"): string {
  const filename = `${slug}.${ext}`;
  return `memes/${hashPrefix(filename)}/${filename}`;
}

/**
 * Every `/objects/...` path a meme's file can sit under: the baked key first,
 * then the older forms a legacy meme (stored before recipes) used. The one
 * list the image route reads, the purger deletes, and `memeSlugOfObjectPath`
 * inverts.
 */
export function memeObjectPaths(slug: string): string[] {
  return [
    `/objects/${memeKey(slug, "jpg")}`,
    `/objects/${memeKey(slug, "png")}`,
    `/objects/memes/${slug}.jpg`,
    `/objects/memes/${slug}.png`,
  ];
}

/**
 * Key for a meme's larger file ("Max it", PLAN_PHASE17_MEME_MAXIT.md D5), beside its own and named by its
 * `meme_enlargements` row and the attempt that stores it: every attempt names a file of its own, so a retry
 * never writes over (write-once storage refuses it) or publishes under a name an earlier attempt queued for
 * deletion. Format: memes/{hash2}/{slug}-max-{rowId}-{attempt}.jpg, the hash of the meme's own file.
 */
export function memeEnlargedKey(slug: string, rowId: number, attempt: number): string {
  return `memes/${hashPrefix(`${slug}.jpg`)}/${slug}-max-${rowId}-${attempt}.jpg`;
}

/**
 * The slug whose file `objectPath` is, in any form `memeObjectPaths` gives or as its larger file
 * (`memeEnlargedKey`); null for any other path. A slug is letters and digits, so "-max-" is unambiguous.
 */
export function memeSlugOfObjectPath(objectPath: string): string | null {
  const larger = /^\/objects\/memes\/[0-9a-f]{2}\/([A-Za-z0-9]+)-max-(\d+)-(\d+)\.jpg$/.exec(objectPath);
  if (larger) return `/objects/${memeEnlargedKey(larger[1]!, Number(larger[2]), Number(larger[3]))}` === objectPath ? larger[1]! : null;
  const slug = /^\/objects\/memes\/(?:[0-9a-f]{2}\/)?([^/]+)\.(?:jpg|png)$/.exec(objectPath)?.[1];
  return slug && memeObjectPaths(slug).includes(objectPath) ? slug : null;
}

/**
 * Key for a user-uploaded image (avatar or meme background).
 * Format: uploads/{hash2}/{uploadId}.{ext}  or  uploads/{hash2}/{uploadId}
 */
export function uploadKey(uploadId: string, ext?: string): string {
  const filename = ext ? `${uploadId}.${ext}` : uploadId;
  return `uploads/${hashPrefix(filename)}/${filename}`;
}

/**
 * Extracts the bare filename from any storage key (strips all directory components).
 */
export function filenameFromKey(key: string): string {
  return key.split("/").pop() ?? key;
}
