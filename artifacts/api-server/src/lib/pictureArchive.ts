/**
 * @purpose Keeps retired pictures out of the live site but not lost (David, 2026-12-23, Issue #1566, walk item W24): copies each picture's file into one private folder, `<PRIVATE_OBJECT_DIR>/_archive/<name>/`, beside a manifest that says what each one was, so the folder can later be moved to other storage as it stands. It copies and checks only; it never changes or removes an original.
 * @subsystem media
 *
 * An archived file is written as a new object with no ACL policy, which
 * `canAccessObject` reads as "nobody", so no app route serves it whatever the
 * original allowed. Every write is write-once. Each copy is read back and its
 * bytes compared before it counts, and the manifest is written only when every
 * picture is there. A re-run finds the copies already made and checks them.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { forEachLimit, COPY_CONCURRENCY } from "./mediaBackup/preserve";
import { ObjectStorageService } from "./objectStorage";
import { storageClient } from "./storageClient";

export interface PictureToArchive {
  /** Its row's id: the archived file is named by it. */
  id: number;
  /** Its stored address, `/objects/…`. */
  storagePath: string;
  /** What the manifest keeps about it. */
  details: Record<string, unknown>;
}

export interface ArchivedPicture {
  id: number;
  file: string;
  originalPath: string;
  contentType: string | null;
  bytes: number;
  sha256: string;
  details: Record<string, unknown>;
}

export interface ArchiveResult {
  /** The folder, as `/<bucket>/<path>`. */
  folder: string;
  archived: ArchivedPicture[];
  failed: { id: number; originalPath: string; error: string }[];
  /** Null when anything failed: an incomplete archive has no manifest. */
  manifest: string | null;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const isPreconditionFailure = (err: unknown) => (err as { code?: number | string })?.code === 412;

/** Where the archive called `name` lives. */
export function archiveFolder(name: string): { bucket: string; prefix: string } {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error("an archive's name is lowercase letters, digits and hyphens");
  const [bucket, ...rest] = new ObjectStorageService().getPrivateObjectDir().split("/").filter(Boolean);
  if (!bucket) throw new Error("PRIVATE_OBJECT_DIR names no bucket");
  return { bucket, prefix: [...rest, "_archive", name].join("/") };
}

export async function archivePictures(name: string, pictures: PictureToArchive[]): Promise<ArchiveResult> {
  const service = new ObjectStorageService();
  const { bucket, prefix } = archiveFolder(name);
  const store = storageClient().bucket(bucket);
  const archived: ArchivedPicture[] = [];
  const failed: ArchiveResult["failed"] = [];

  await forEachLimit(pictures, COPY_CONCURRENCY, async (picture) => {
    try {
      const source = await service.getObjectEntityFile(picture.storagePath);
      const [[bytes], [meta]] = await Promise.all([source.download(), source.getMetadata()]);
      const contentType = meta.contentType ?? null;
      const file = `${picture.id}${path.extname(picture.storagePath)}`;
      const copy = store.file(`${prefix}/${file}`);
      try {
        await copy.save(bytes, { ...(contentType ? { contentType } : {}), resumable: false, preconditionOpts: { ifGenerationMatch: 0 } });
      } catch (err) {
        // Already there from an earlier run: the check below decides whether it is this picture.
        if (!isPreconditionFailure(err)) throw err;
      }
      const [readBack] = await copy.download();
      if (!readBack.equals(bytes)) throw new Error("the archived copy does not match the original");
      archived.push({ id: picture.id, file, originalPath: picture.storagePath, contentType, bytes: bytes.byteLength, sha256: sha256(bytes), details: picture.details });
    } catch (err) {
      failed.push({ id: picture.id, originalPath: picture.storagePath, error: err instanceof Error ? err.message : String(err) });
    }
  });
  archived.sort((a, b) => a.id - b.id);
  failed.sort((a, b) => a.id - b.id);

  let manifest: string | null = null;
  if (failed.length === 0 && archived.length > 0) {
    const takenAt = new Date().toISOString();
    manifest = `manifest-${takenAt.replace(/[:.]/g, "-")}.json`;
    const body = Buffer.from(`${JSON.stringify({ archive: name, takenAt, pictures: archived }, null, 2)}\n`);
    await store.file(`${prefix}/${manifest}`).save(body, { contentType: "application/json", resumable: false, preconditionOpts: { ifGenerationMatch: 0 } });
  }
  return { folder: `/${bucket}/${prefix}`, archived, failed, manifest };
}
