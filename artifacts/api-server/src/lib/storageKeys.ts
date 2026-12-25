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

/** The prefix Overhypes' files are stored under, and the one they were stored under before the rename, where those still are. Nothing new is written to the old one. */
const PREFIX = "overhypes";
const LEGACY_PREFIX = "memes";
const hashedKey = (prefix: string, filename: string): string => `${prefix}/${hashPrefix(filename)}/${filename}`;

/**
 * Key a new Overhype's JPEG is stored under. Format: overhypes/{hash2}/{slug}.jpg
 * Where an EXISTING one is, is its row's `file_path` (`storedOverhypePath`), never this rebuilt from its slug: files
 * stored before the rename stay where they are (docs/plans/PLAN_OVERHYPE_RENAME.md).
 */
export function overhypeKey(slug: string): string {
  return hashedKey(PREFIX, `${slug}.jpg`);
}

/**
 * Every `/objects/...` path a file stored before the rename can sit under: the hashed keys, then the older forms of one
 * stored as a file before recipes existed. An Overhype stored that way has no recorded place and is looked for here.
 */
export function legacyOverhypePaths(slug: string): string[] {
  return [hashedKey(LEGACY_PREFIX, `${slug}.jpg`), hashedKey(LEGACY_PREFIX, `${slug}.png`), `${LEGACY_PREFIX}/${slug}.jpg`, `${LEGACY_PREFIX}/${slug}.png`].map((key) => `/objects/${key}`);
}

/** Every `/objects/...` path an Overhype's own file can sit under, today's first: what the purger deletes, and what `overhypeSlugOfObjectPath` inverts. */
export function overhypeObjectPaths(slug: string): string[] {
  return [`/objects/${overhypeKey(slug)}`, ...legacyOverhypePaths(slug)];
}

/**
 * Key for an Overhype's larger file ("Max it", PLAN_PHASE17_MEME_MAXIT.md D5), named by its
 * `overhype_enlargements` row and the attempt that stores it: every attempt names a file of its own, so a retry
 * never writes over (write-once storage refuses it) or publishes under a name an earlier attempt queued for
 * deletion. Format: overhypes/{hash2}/{slug}-max-{rowId}-{attempt}.jpg, the hash of the Overhype's own file.
 */
export function overhypeEnlargedKey(slug: string, rowId: number, attempt: number): string {
  return `${PREFIX}/${hashPrefix(`${slug}.jpg`)}/${slug}-max-${rowId}-${attempt}.jpg`;
}

const FILE_PATH = new RegExp(`^/objects/(?:${PREFIX}|${LEGACY_PREFIX})/(?:([0-9a-f]{2})/)?([A-Za-z0-9_-]+?)(-max-\\d+-\\d+)?\\.(?:jpg|png)$`);
/** The path prefixes only Overhypes' files use: today's, then the old one. */
export const OVERHYPE_PREFIXES = [`/objects/${PREFIX}/`, `/objects/${LEGACY_PREFIX}/`] as const;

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
