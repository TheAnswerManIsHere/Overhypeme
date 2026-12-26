/**
 * @purpose Copies every stored object of a bucket from one storage backend to an S3 server, each as it was (bytes, identity, dates, owner and visibility), never over anything, and answers completely only when the two inventories are equal.
 * @subsystem storage
 *
 * The move off Replit's storage (docs/plans/PLAN_AWS_HOSTING.md, *Phase 2*).
 * The source is only read. A run that stopped is run again: what arrived is
 * recognised by its identity and checksum and left alone. It is right only
 * for a source nothing is writing to, which the inventories at the end show.
 */
import { createHash } from "node:crypto";
import type { BucketClient } from "./localObjectStorage";
import { COPY_CONCURRENCY, forEachLimit, objectState, type ObjectState } from "./mediaBackup/preserve";
import { type S3File, S3ObjectStorage } from "./s3ObjectStorage";

export interface MoveResult {
  bucket: string;
  objects: number;
  moved: number;
  alreadyThere: number;
  /** Each object that did not arrive as it was, and why. */
  failed: Array<{ name: string; reason: string }>;
  /** Names the destination holds and the source does not. */
  extra: string[];
  complete: boolean;
}

async function inventory(client: BucketClient, bucket: string): Promise<Map<string, ObjectState>> {
  const [files] = await client.bucket(bucket).getFiles();
  return new Map(files.map((f) => [f.name, objectState(f.name, (f.metadata ?? {}) as Parameters<typeof objectState>[1])]));
}

/** What differs between an object at the source and its copy, or null. */
function difference(was: ObjectState, is: ObjectState | undefined): string | null {
  if (!is) return "it is not at the destination";
  for (const k of ["generation", "metageneration", "size"] as const) if (was[k] !== is[k]) return `its ${k} differs`;
  if (was.md5Hash && was.md5Hash !== is.md5Hash) return "its checksum differs";
  if ((was.contentType ?? "application/octet-stream") !== is.contentType) return "its type differs";
  if (Date.parse(was.timeCreated) !== Date.parse(is.timeCreated) || Date.parse(was.updated) !== Date.parse(is.updated)) return "its dates differ";
  const entries = (m: Record<string, string>) => JSON.stringify(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1)));
  return entries(was.metadata) === entries(is.metadata) ? null : "its owner, visibility or other metadata differs";
}

export async function moveBucket(from: BucketClient, to: BucketClient, bucket: string): Promise<MoveResult> {
  if (!(to instanceof S3ObjectStorage)) throw new Error("media is moved to an S3 server only: no other backend can keep an object's identity");
  const source = await inventory(from, bucket);
  const there = await inventory(to, bucket);
  const failed = new Map<string, string>();
  let moved = 0;
  let alreadyThere = 0;
  await forEachLimit([...source.values()], COPY_CONCURRENCY, async (was) => {
    if (there.has(was.name)) {
      alreadyThere++; // compared with the rest below
      return;
    }
    try {
      const [bytes] = await from.bucket(bucket).file(was.name, { generation: was.generation }).download();
      const checksum = createHash("md5").update(bytes).digest("base64");
      if (was.md5Hash && was.md5Hash !== checksum) throw new Error("it was read with a checksum that is not its own");
      await (to.bucket(bucket).file(was.name) as unknown as S3File).putAsWas(bytes, { ...was, contentType: was.contentType ?? "application/octet-stream", md5Hash: checksum });
      moved++;
    } catch (err) {
      failed.set(was.name, (err as Error).message);
    }
  });

  // Both sides read again: a source written to meanwhile, or a destination with anything else in it, is not a finished move.
  const [now, arrived] = [await inventory(from, bucket), await inventory(to, bucket)];
  for (const was of now.values()) {
    const wrong = difference(was, arrived.get(was.name));
    if (wrong && !failed.has(was.name)) failed.set(was.name, wrong);
  }
  const extra = [...arrived.keys()].filter((name) => !now.has(name));
  return {
    bucket, objects: now.size, moved, alreadyThere,
    failed: [...failed].map(([name, reason]) => ({ name, reason })),
    extra,
    complete: failed.size === 0 && extra.length === 0,
  };
}
