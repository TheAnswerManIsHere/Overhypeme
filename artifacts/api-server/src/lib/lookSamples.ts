/**
 * @purpose A look's one site-wide sample (launch Phase 7, increment 6; plan PLAN_PHASE7_IMAGE_OFFERING.md §6): an admin picks a picture from an engine-evaluation panel drawn in that look, and it becomes the sample the member's "Stylize it" picker shows.
 * @subsystem visual-pipeline
 *
 * The drawing is the engine evaluation's (Admin → Engine evaluation, with the
 * Nano Banana family, the man, woman and pet scenarios and the looks to try):
 * no new paid path. This module only promotes one of its pictures, after
 * checking that it shows what a member choosing the look would get — drawn in
 * that look, on the styled engine for its mode (lib/imageEngineRouting.ts) —
 * so a sample can never advertise another look or another engine.
 *
 * The picture is copied to a new public object (the evaluation's own images
 * stay admin-only and blind), and the look's `preview_image_path` is pointed
 * at the copy. Replacing a sample writes a new object; the old one is left in
 * place, since storage objects are write-once and a cached picker may still
 * show it.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, lookStylesTable, comparisonCellsTable, comparisonPanelsTable } from "@workspace/db";
import type { GenerationMode } from "@workspace/api-zod";
import { blindToken } from "./comparison/blindToken";
import { IMAGE_ENGINE_IDS } from "./imageEngineRouting";
import { recordAdminActions } from "./adminActions";
import { ObjectStorageService } from "./objectStorage";

/** A request the admin can correct; its message is shown to them as is. */
export class LookSampleRefused extends Error {}

export interface LookSampleStorage {
  /** The stored picture's bytes and type. */
  read(objectPath: string): Promise<{ bytes: Buffer; contentType: string }>;
  /** Store bytes as a new public object; returns its `/objects/…` path. */
  writePublic(subPath: string, bytes: Buffer, contentType: string): Promise<string>;
}

const live = new ObjectStorageService();
const liveStorage: LookSampleStorage = {
  async read(objectPath) {
    const response = await live.downloadObject(await live.getObjectEntityFile(objectPath), 0);
    if (!response.ok) throw new Error(`stored picture unreadable (${response.status})`);
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get("content-type") ?? "image/jpeg",
    };
  },
  writePublic(subPath, bytes, contentType) {
    return live.uploadObjectBuffer({ subPath, buffer: bytes, contentType, aclPolicy: { owner: "system", visibility: "public" } });
  },
};

let storage: LookSampleStorage = liveStorage;
/** Test seam: read and write samples through a fake store. */
export function __setLookSampleStorageForTest(impl: LookSampleStorage | null): void {
  storage = impl ?? liveStorage;
}

const EXTENSION: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Make the picture behind `token` on evaluation panel `panelId` the sample of
 * look `lookStyleId`. Refused, with a reason, when the look is not active, the
 * panel was drawn in another look, the picture does not exist (yet), or it was
 * not drawn on the styled engine.
 */
export async function setLookSample(args: {
  lookStyleId: string;
  panelId: number;
  token: string;
  adminUserId: string;
}): Promise<{ previewImagePath: string }> {
  const { lookStyleId, panelId, token, adminUserId } = args;
  const [look] = await db.select({ id: lookStylesTable.id, isActive: lookStylesTable.isActive })
    .from(lookStylesTable).where(eq(lookStylesTable.id, lookStyleId));
  if (!look || !look.isActive || lookStyleId === "none") throw new LookSampleRefused("That look is not offered, so it takes no sample.");

  const [panel] = await db.select().from(comparisonPanelsTable).where(eq(comparisonPanelsTable.id, panelId));
  if (!panel) throw new LookSampleRefused("That picture's panel no longer exists.");
  if (panel.lookStyleId !== lookStyleId) throw new LookSampleRefused("That picture was drawn in another look.");

  const cells = await db.select().from(comparisonCellsTable).where(eq(comparisonCellsTable.panelId, panelId));
  const cell = cells.find((c) => blindToken(panel, c.id) === token);
  if (!cell || cell.state !== "rendered" || !cell.imageObjectPath) throw new LookSampleRefused("That picture is not ready.");
  const styledEngine = IMAGE_ENGINE_IDS.styled[panel.imageMode as GenerationMode];
  if (cell.engineId !== styledEngine) {
    throw new LookSampleRefused("That picture was not drawn on the engine members' styled pictures use (Nano Banana 2.1), so it would not show what they get.");
  }

  const { bytes, contentType } = await storage.read(cell.imageObjectPath);
  const ext = EXTENSION[contentType] ?? "jpg";
  const previewImagePath = await storage.writePublic(`look-samples/${lookStyleId}-${randomUUID()}.${ext}`, bytes, contentType);

  await db.transaction(async (tx) => {
    const updated = await tx.update(lookStylesTable)
      .set({ previewImagePath, updatedAt: new Date() })
      .where(and(eq(lookStylesTable.id, lookStyleId), eq(lookStylesTable.isActive, true)))
      .returning({ id: lookStylesTable.id });
    if (updated.length === 0) throw new LookSampleRefused("That look stopped being offered while its sample was being saved.");
    await recordAdminActions([{
      target: { factId: panel.factId },
      actorId: adminUserId,
      action: "look_sample_set",
      detail: { lookStyleId, panelId, cellId: cell.id, engineId: cell.engineId, previewImagePath },
    }], tx);
  });
  return { previewImagePath };
}
