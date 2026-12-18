/**
 * @purpose Make one screen-size copy of a stored picture through the plan's write order (PLAN_SCREEN_SIZE_COPIES.md, *Making copies*; Issue #2017): reserve an attempt under the source's lock, resize and store outside every boundary, then publish inside the copy-matching and preservation boundaries after re-checking the source, so a report either finds the published copy or prevents its publication. Any attempt that does not publish is queued for deletion; the recovery sweep reconciles a worker that stopped.
 * @subsystem media
 *
 * Phase 1 makes copies of member uploads only (`GENERATED_KINDS`).
 */
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageProvenanceTable, pictureCopiesTable, pictureCopyAttemptsTable, type CopySize } from "@workspace/db/schema";
import sharp from "sharp";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { finishAndStore, SYSTEM_ACTOR, type ImageStore } from "../provenance/records";
import { ownerLeaving } from "../contentVisibility";
import { restrictedSql } from "../reports/restrictions";
import { childSafetyHoldsTargetSql, holdBoundaryShared } from "../reports/preservation";
import { enterCopyBoundary } from "../reports/copyMatching";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import { APPLICABLE_SIZES, GENERATED_KINDS, extOf, orientedSize, resizeForSize, withinBound, UnreadableSourceError, type SourceKind } from "./sizes";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** What one `makeCopy` did. */
export type CopyOutcome =
  /** A copy was stored and published. */
  | "published"
  /** The source already fits the size: recorded, and the size serves the source. */
  | "within"
  /** A published copy (or a within record) already exists. */
  | "exists"
  /** The size does not apply to this kind, or this release does not make copies of it. */
  | "not_applicable"
  /** The source is gone, purge-due, its owner is leaving, a report restricts or holds it, or it is a friend's photo. */
  | "ineligible"
  /** The source file is missing from storage. */
  | "missing"
  /** It failed; retryable. */
  | "failed";

/** Reading a source's bytes and storing a copy's: the store, or a test fake. */
export interface CopyStore extends ImageStore {
  readObject(objectPath: string): Promise<Buffer | null>;
}

const storage = new ObjectStorageService();
const defaultStore: CopyStore = {
  uploadObjectBuffer: (args) => storage.uploadObjectBuffer(args),
  async readObject(objectPath) {
    try {
      const file = await storage.getObjectEntityFile(objectPath);
      const [bytes] = await file.download();
      return bytes;
    } catch (err) {
      if (err instanceof ObjectNotFoundError) return null;
      throw err;
    }
  },
};
let storeOverride: CopyStore | null = null;
/** Test seam: read and store through a fake. */
export function __setCopyStoreForTest(store: CopyStore | null): void {
  storeOverride = store;
}
function copyStore(): CopyStore {
  return storeOverride ?? defaultStore;
}

/** The kind of stored picture a path is, for this release: a member's upload (never a friend's photo), or null. */
export async function sourceKindOf(executor: Pick<typeof db, "execute">, objectPath: string): Promise<SourceKind | null> {
  const r = await executor.execute(sql`SELECT 1 FROM upload_image_metadata WHERE object_path = ${objectPath} AND purpose IS DISTINCT FROM 'friend' LIMIT 1`);
  return r.rows.length ? "member_upload" : null;
}

/**
 * Lock a member upload's row for the rest of `tx` and say whether a copy of it may be made or published:
 * it exists, is not a friend's photo, is not due for the purge, its owner is not leaving, and no report
 * restricts or holds it. A Recently deleted photo inside its restore window is eligible: it keeps its copies,
 * so restoring it needs nothing.
 */
export async function lockEligibleUpload(tx: Pick<Tx, "execute">, objectPath: string): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT ${uploadEligibleSql("u")} AS eligible
    FROM upload_image_metadata u WHERE u.object_path = ${objectPath}
    FOR UPDATE OF u`);
  const row = r.rows[0] as { eligible: boolean } | undefined;
  return Boolean(row?.eligible);
}

/**
 * The one statement of "a copy of this member upload may be made or published", over `upload_image_metadata`
 * aliased `alias`: not a friend's photo, not due for the purge, its owner not leaving, no report restricting or
 * holding it. A Recently deleted photo inside its restore window is eligible. The lock, the sweep and the dry
 * run all read it.
 */
export function uploadEligibleSql(alias: string): SQL<boolean> {
  const u = sql.raw(alias);
  return sql<boolean>`(${u}.purpose IS DISTINCT FROM 'friend'
      AND NOT (${u}.deleted_at IS NOT NULL AND ${u}.purge_after IS NOT NULL AND ${u}.purge_after < now())
      AND NOT ${ownerLeaving(sql`${u}.user_id`)}
      AND NOT ${restrictedSql("photo", sql`${u}.object_path`)}
      AND NOT ${childSafetyHoldsTargetSql(sql`'photo'`, sql`${u}.object_path`)})`;
}

/** The source's own provenance record, the newest naming its path. */
async function sourceRecordOf(objectPath: string): Promise<{ id: number; sha256: string; width: number | null; height: number | null } | null> {
  const [row] = await db.select({ id: imageProvenanceTable.id, sha256: imageProvenanceTable.sha256, width: imageProvenanceTable.width, height: imageProvenanceTable.height })
    .from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, objectPath))
    .orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  return row ?? null;
}

/** The copy row for (source, size), or null. */
export async function publishedCopyOf(sourcePath: string, size: CopySize, executor: Pick<typeof db, "select"> = db) {
  const [row] = await executor.select().from(pictureCopiesTable)
    .where(and(eq(pictureCopiesTable.sourceObjectPath, sourcePath), eq(pictureCopiesTable.size, size))).limit(1);
  return row ?? null;
}

/** A source read once for all its sizes: its bytes, displayed size and (when looked up) its record. */
export interface LoadedSource {
  source: Buffer;
  displayed: { width: number; height: number };
  record?: Awaited<ReturnType<typeof sourceRecordOf>>;
}

/** Read and measure a source once; "missing" or "failed" when it cannot be. */
async function loadSource(sourcePath: string): Promise<LoadedSource | "missing" | "failed"> {
  let source: Buffer | null;
  try {
    source = await copyStore().readObject(sourcePath);
  } catch (err) {
    logger.warn({ err, sourcePath }, "[picture-copies] the source could not be read");
    return "failed";
  }
  if (!source) return "missing";
  try {
    return { source, displayed: orientedSize(await sharp(source, { failOn: "none" }).metadata()) };
  } catch {
    return "failed";
  }
}

/**
 * Make (source, size) if it is outstanding. Idempotent: a published copy or within record makes this a no-op,
 * and two callers racing each publish at most one copy (the loser's file is queued for deletion).
 */
export async function makeCopy(sourcePath: string, size: CopySize, loaded?: LoadedSource): Promise<CopyOutcome> {
  if (!loaded) {
    const kind = await sourceKindOf(db, sourcePath);
    if (!kind || !GENERATED_KINDS.includes(kind) || !APPLICABLE_SIZES[kind].includes(size)) return "not_applicable";
  }
  if (await publishedCopyOf(sourcePath, size)) return "exists";
  const got = loaded ?? (await loadSource(sourcePath));
  if (typeof got === "string") return got;
  const { source, displayed } = got;
  const store = copyStore();

  // Within the bound: recorded once, never a file, so the size serves the source and is never outstanding.
  // Recorded once, never a file, so the size serves the source and is never outstanding.
  const recordWithin = () => db.transaction(async (tx) => {
    if (!(await lockEligibleUpload(tx, sourcePath))) return "ineligible" as const;
    const ins = await tx.insert(pictureCopiesTable).values({ sourceObjectPath: sourcePath, size, width: displayed.width, height: displayed.height })
      .onConflictDoNothing().returning({ id: pictureCopiesTable.id });
    return ins.length ? "within" as const : "exists" as const;
  });
  if (withinBound(size, displayed.width, displayed.height)) return recordWithin();

  // 1. Reserve: an attempt naming a path unique to it, under the source's lock, after the eligibility check.
  const token = randomUUID();
  let resized;
  try {
    resized = await resizeForSize(source, size);
  } catch (err) {
    if (err instanceof UnreadableSourceError) logger.warn({ sourcePath, size, err: err.message }, "[picture-copies] the source cannot be copied");
    return "failed";
  }
  // A copy exists to send fewer bytes. One that is not smaller than its source (a small, well-compressed
  // PNG re-encoded, say) is never stored: the size serves the source, exactly as a source within the bound.
  if (resized.bytes.length >= source.length) return recordWithin();
  const subPath = `picture-copies/${randomUUID()}.${extOf(resized.format)}`;
  const objectPath = `/objects/${subPath}`;
  const reserved = await db.transaction(async (tx) => {
    if (!(await lockEligibleUpload(tx, sourcePath))) return null;
    const [a] = await tx.insert(pictureCopyAttemptsTable).values({ sourceObjectPath: sourcePath, size, objectPath, ownerToken: token })
      .returning({ id: pictureCopyAttemptsTable.id });
    return a!.id;
  });
  if (reserved == null) return "ineligible";

  // 2. Store, outside every boundary: the copy's record (chained to its source's), then exactly its bytes.
  let stored: { provenanceId: number; sha256: string; mime: string; bytes: Buffer };
  try {
    const sourceRecord = got.record === undefined ? await sourceRecordOf(sourcePath) : got.record;
    stored = await finishAndStore({
      store,
      subPathFor: () => subPath,
      bytes: resized.bytes,
      kind: "screen_copy",
      actor: SYSTEM_ACTOR,
      // A member's upload is theirs and never stamped; its copy is not either.
      stamp: false,
      sourceProvenanceId: sourceRecord?.id ?? null,
      snapshot: {
        size,
        sourcePath,
        ...(sourceRecord ? {} : { sourceSha256: createHash("sha256").update(source).digest("hex") }),
      },
    });
  } catch (err) {
    logger.warn({ err, sourcePath, size, attemptId: reserved }, "[picture-copies] a copy could not be stored");
    await abandon(reserved, token, "the copy could not be stored");
    return "failed";
  }

  // 3. Publish: inside the copy-matching boundary (admission), the preservation boundary and the source's
  // lock, the source is re-checked and this attempt must still be the current one.
  const published = await db.transaction(async (tx) => {
    await enterCopyBoundary(tx, "admission");
    await holdBoundaryShared(tx);
    const eligible = await lockEligibleUpload(tx, sourcePath);
    const [mine] = await tx.select({ state: pictureCopyAttemptsTable.state }).from(pictureCopyAttemptsTable)
      .where(and(eq(pictureCopyAttemptsTable.id, reserved), eq(pictureCopyAttemptsTable.ownerToken, token))).for("update");
    if (!eligible || mine?.state !== "pending") return false;
    const ins = await tx.insert(pictureCopiesTable).values({
      sourceObjectPath: sourcePath, size, objectPath, attemptId: reserved, provenanceId: stored.provenanceId,
      sha256: stored.sha256, mime: stored.mime, byteSize: stored.bytes.length, width: resized.width, height: resized.height,
    }).onConflictDoNothing().returning({ id: pictureCopiesTable.id });
    if (!ins.length) return false;
    // A report whose match hashes were frozen before this publication gains the copy's (#1635's exact-byte
    // rule): intake holds the copy boundary exclusive, so it either ran first (and is caught up here) or runs
    // after and reads this copy through `hashesOfPaths`.
    await tx.execute(sql`
      INSERT INTO report_match_hashes (report_id, sha256)
      SELECT r.id, ${stored.sha256} FROM content_reports r
      WHERE r.target_kind = 'photo' AND r.target_key = ${sourcePath} AND r.hash_state = 'recorded'
      ON CONFLICT DO NOTHING`);
    await tx.update(pictureCopyAttemptsTable).set({ state: "published", updatedAt: sql`now()` as never })
      .where(eq(pictureCopyAttemptsTable.id, reserved));
    return true;
  });
  if (published) return "published";
  // Superseded, or the source became ineligible: the stored file is queued for deletion.
  await abandon(reserved, token, "not published: the source changed or another copy was published first");
  return (await publishedCopyOf(sourcePath, size)) ? "exists" : "ineligible";
}

/**
 * 4. An attempt that does not publish: its path is queued for deletion and it is marked abandoned, only if it
 * is still this worker's pending attempt (never a published file, never another attempt's). The store call
 * has already settled when this runs, so the file cannot land after its deletion is counted.
 */
export async function abandon(attemptId: number, token: string, why: string): Promise<void> {
  try {
    const queued = await db.transaction(async (tx) => {
      const [row] = await tx.update(pictureCopyAttemptsTable)
        .set({ state: "abandoned", abandonedAt: sql`now()` as never, updatedAt: sql`now()` as never, failure: why })
        .where(and(eq(pictureCopyAttemptsTable.id, attemptId), eq(pictureCopyAttemptsTable.ownerToken, token), eq(pictureCopyAttemptsTable.state, "pending")))
        .returning({ path: pictureCopyAttemptsTable.objectPath });
      return row ? queueStoredFileDeletions(tx, [row.path], "copy_unpublished") : [];
    });
    await cleanUpQueuedFiles(queued);
  } catch (err) {
    // The attempt stays pending; the recovery sweep abandons it after its lease.
    logger.warn({ err, attemptId }, "[picture-copies] an unpublished attempt could not be queued for deletion; the sweep retries it");
  }
}

/** Every size outstanding for a source this release makes copies of: applicable and with no copy row yet. */
export async function outstandingSizes(sourcePath: string): Promise<CopySize[]> {
  const kind = await sourceKindOf(db, sourcePath);
  if (!kind || !GENERATED_KINDS.includes(kind)) return [];
  const rows = await db.select({ size: pictureCopiesTable.size }).from(pictureCopiesTable).where(eq(pictureCopiesTable.sourceObjectPath, sourcePath));
  const done = new Set(rows.map((r) => r.size));
  return APPLICABLE_SIZES[kind].filter((s) => !done.has(s));
}

/** Make every outstanding size of a source; returns each size's outcome. Never throws. */
export async function makeCopiesOf(sourcePath: string): Promise<Partial<Record<CopySize, CopyOutcome>>> {
  const out: Partial<Record<CopySize, CopyOutcome>> = {};
  const sizes = await outstandingSizes(sourcePath).catch(() => [] as CopySize[]);
  if (!sizes.length) return out;
  // The source is read, measured and its record found once for all its sizes.
  const loaded = await loadSource(sourcePath);
  if (typeof loaded === "string") {
    for (const size of sizes) out[size] = loaded;
    return out;
  }
  loaded.record = await sourceRecordOf(sourcePath).catch(() => null);
  for (const size of sizes) {
    out[size] = await makeCopy(sourcePath, size, loaded).catch((err) => {
      logger.warn({ err, sourcePath, size }, "[picture-copies] making a copy failed");
      return "failed" as const;
    });
  }
  return out;
}
