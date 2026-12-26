/**
 * @purpose The small picture of a look, for the looks to choose from (docs/plans/PLAN_FREE_TASTE.md, *Small samples*; Issue #2429): made from the look's stored sample when it is asked for, passed through the one finishing step with a `screen_copy` record naming the sample, and kept in memory. A sample's path never changes its picture (a replacement gets a new one), so nothing here is ever stale. One that cannot be made or recorded is an error, never the 2 MB sample itself.
 * @subsystem media
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { db } from "@workspace/db";
import { imageProvenanceTable } from "@workspace/db/schema";
import { ObjectStorageService } from "./objectStorage";
import { finishImage, SYSTEM_ACTOR, type FinishedImage } from "./provenance/records";
import { sourceRecordOf } from "./pictureCopies/maker";
import { SIZE_RULES } from "./pictureCopies/sizes";

/** Where a look's sample is stored (`lookSamples.ts`). */
export const isLookSample = (objectPath: string): boolean => objectPath.startsWith("/objects/look-samples/");

/** Far more than there are looks with a sample; the oldest goes first. */
const KEPT = 64;
const tiles = new Map<string, Promise<FinishedImage>>();
/** Test seam. */
export function __forgetLookSampleTilesForTest(): void { tiles.clear(); }

async function readSample(objectPath: string): Promise<Buffer> {
  const [bytes] = await (await new ObjectStorageService().getObjectEntityFile(objectPath)).download();
  return bytes;
}

async function make(objectPath: string, read: typeof readSample): Promise<FinishedImage> {
  const [source, sample] = await Promise.all([read(objectPath), sourceRecordOf(objectPath)]);
  const box = SIZE_RULES.tile;
  if (box.crop !== "none") throw new Error("a look's sample is never cropped");
  const bytes = await sharp(source).resize(box.w, box.h, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  // Its record's id is drawn from what it is, so the same picture made again, after a restart, finds the record it has.
  const id = Number.parseInt(createHash("sha256").update(objectPath).update(bytes).digest("hex").slice(0, 13), 16);
  const [recorded] = await db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable).where(eq(imageProvenanceTable.id, id)).limit(1);
  return finishImage({
    id, commit: !recorded, bytes, kind: "screen_copy", actor: SYSTEM_ACTOR, stamp: true, stampAiGenerated: true,
    sourceProvenanceId: sample?.id ?? null, snapshot: { size: "tile", sourcePath: objectPath },
  });
}

/** The small picture of this look sample. Requests that arrive together share one making; a failure is not kept. */
export function lookSampleTile(objectPath: string, read = readSample): Promise<FinishedImage> {
  const kept = tiles.get(objectPath);
  if (kept) return kept;
  const making = make(objectPath, read);
  tiles.set(objectPath, making);
  if (tiles.size > KEPT) tiles.delete(tiles.keys().next().value!);
  making.catch(() => { if (tiles.get(objectPath) === making) tiles.delete(objectPath); });
  return making;
}
