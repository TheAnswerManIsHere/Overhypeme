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
 * Key a new Overhype's JPEG is stored under. Format: overhypes/{hash2}/{slug}.{ext}
 * Where an EXISTING one is, is its row's `file_path` (`OverhypeFileRow`), never this rebuilt from its slug: files
 * stored before the rename stay where they are (docs/plans/PLAN_OVERHYPE_RENAME.md).
 */
export function overhypeKey(slug: string, ext: string = "jpg"): string {
  const filename = `${slug}.${ext}`;
  return `overhypes/${hashPrefix(filename)}/${filename}`;
}

/** The prefix finished files were stored under before the rename, and still are. Nothing new is written there. */
const LEGACY_PREFIX = "memes";

/**
 * Every `/objects/...` path an Overhype's own file can sit under: today's key first, then the hashed keys of before
 * the rename, then the older forms of one stored as a file before recipes existed. The one list a file with no
 * recorded place is looked for in, the purger deletes, and `overhypeSlugOfObjectPath` inverts.
 */
export function overhypeObjectPaths(slug: string): string[] {
  const legacy = (ext: string) => `/objects/${LEGACY_PREFIX}/${hashPrefix(`${slug}.${ext}`)}/${slug}.${ext}`;
  return [
    `/objects/${overhypeKey(slug, "jpg")}`,
    legacy("jpg"),
    legacy("png"),
    `/objects/${LEGACY_PREFIX}/${slug}.jpg`,
    `/objects/${LEGACY_PREFIX}/${slug}.png`,
  ];
}

/**
 * Key for an Overhype's larger file ("Max it", PLAN_PHASE17_MEME_MAXIT.md D5), named by its
 * `overhype_enlargements` row and the attempt that stores it: every attempt names a file of its own, so a retry
 * never writes over (write-once storage refuses it) or publishes under a name an earlier attempt queued for
 * deletion. Format: overhypes/{hash2}/{slug}-max-{rowId}-{attempt}.jpg, the hash of the Overhype's own file.
 */
export function overhypeEnlargedKey(slug: string, rowId: number, attempt: number): string {
  return `overhypes/${hashPrefix(`${slug}.jpg`)}/${slug}-max-${rowId}-${attempt}.jpg`;
}

const FILE_PATH = new RegExp(`^/objects/(?:overhypes|${LEGACY_PREFIX})/(?:([0-9a-f]{2})/)?([A-Za-z0-9_-]+?)(-max-\\d+-\\d+)?\\.(?:jpg|png)$`);
/** Whether a stored path is under a prefix only finished Overhypes' files use, today's or the old one. */
export const OVERHYPE_PREFIXES: readonly string[] = ["/objects/overhypes/", `/objects/${LEGACY_PREFIX}/`];

/**
 * The slug whose file `objectPath` is, in any form `overhypeObjectPaths` gives or as its larger file
 * (`overhypeEnlargedKey`, under either prefix); null for any other path. A slug is letters and digits, so "-max-" is unambiguous.
 */
export function overhypeSlugOfObjectPath(objectPath: string): string | null {
  const m = FILE_PATH.exec(objectPath);
  if (!m) return null;
  const [, hash, slug, larger] = m;
  if (larger) return objectPath.endsWith(".jpg") && hash === hashPrefix(`${slug}.jpg`) ? slug! : null;
  return overhypeObjectPaths(slug!).includes(objectPath) ? slug! : null;
}

/**
 * Key for a user-uploaded image (avatar or Overhype background).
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
