/**
 * @purpose A look's one site-wide sample (launch Phase 7, increment 6; plan PLAN_PHASE7_IMAGE_OFFERING.md §6): an admin picks a picture from an engine-evaluation panel drawn in that look, and it becomes the sample the member's "Stylize it" picker shows.
 * @subsystem visual-pipeline
 *
 * The drawing is the engine evaluation's (Admin → Engine evaluation, with the
 * Nano Banana family, the man, woman and pet scenarios and the looks to try):
 * no new paid path. This module only promotes one of its pictures, from a
 * panel drawn in that look entirely on the styled engine for its mode
 * (lib/imageEngineRouting.ts), so a sample shows what a member choosing the
 * look gets.
 *
 * The rule is decided per panel, never per picture, because judging is blind
 * (the judge never learns which engine drew a picture until results): a panel
 * is eligible only if EVERY picture it was to draw, lost ones included, is on
 * the styled engine. Any other panel answers every picture with the same
 * refusal, before its token is read, so no answer tells one picture's engine
 * from another's (Codex, PR #1446 round 1).
 *
 * The picture is copied to a new public object (the evaluation's own images
 * stay admin-only and blind) through the provenance finishing step, and the
 * look's `preview_image_path` is pointed at the copy. Replacing a sample writes a new object; the old one is left in
 * place, since storage objects are write-once and a cached picker may still
 * show it.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db, lookStylesTable, comparisonCellsTable, comparisonPanelsTable, imageProvenanceTable } from "@workspace/db";
import type { GenerationMode } from "@workspace/api-zod";
import { blindToken } from "./comparison/blindToken";
import { IMAGE_ENGINE_IDS } from "./imageEngineRouting";
import { recordAdminActions } from "./adminActions";
import { ObjectStorageService } from "./objectStorage";
import { actorForUser, finishAndStore, type ImageStore } from "./provenance/records";
import { sniffImage } from "./provenance/imageFile";
import { canAccessObject, ObjectPermission } from "./objectAcl";
import { activeMembersOnlyLooks } from "./memberPictures/looks";

/** A request the admin can correct; its message is shown to them as is. */
export class LookSampleRefused extends Error {}

/** The one refusal for a panel not drawn wholly on the styled engine: the same for every picture on it. */
export const NOT_A_SAMPLE_PANEL = "Samples come only from an evaluation drawn on Nano Banana 2.1 alone, the engine members' styled pictures use. Run one with only that engine to choose a sample.";

/**
 * Whether a panel may give its look a sample: a styled panel every one of
 * whose cells — whatever its state, so a lost picture still counts — is the
 * styled engine for the panel's mode. Read per panel, so it reveals nothing
 * about any one picture; the judging page shows the button from it.
 */
export function panelTakesLookSample(panel: { lookStyleId: string; imageMode: string }, cells: ReadonlyArray<{ engineId: string }>): boolean {
  if (panel.lookStyleId === "none" || cells.length === 0) return false;
  const styledEngine = IMAGE_ENGINE_IDS.styled[panel.imageMode as GenerationMode];
  return !!styledEngine && cells.every((c) => c.engineId === styledEngine);
}

export interface LookSampleStorage {
  /** The stored picture's bytes. */
  read(objectPath: string): Promise<Buffer>;
  /** Where the finished copy is stored (`ObjectStorageService`, or a test fake). */
  store: ImageStore;
  /** Whether a stored picture is readable by a visitor (its ACL policy is public): the samples check (L7). */
  isPublic(objectPath: string): Promise<boolean>;
}

const live = new ObjectStorageService();
const liveStorage: LookSampleStorage = {
  async read(objectPath) {
    const response = await live.downloadObject(await live.getObjectEntityFile(objectPath), 0);
    if (!response.ok) throw new Error(`stored picture unreadable (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  },
  store: live,
  async isPublic(objectPath) {
    // Read as serving reads it: may a visitor, with no account, read this object?
    return canAccessObject({ objectFile: await live.getObjectEntityFile(objectPath), requestedPermission: ObjectPermission.READ });
  },
};

let storage: LookSampleStorage = liveStorage;
/** Test seam: read and store samples through a fake store. */
export function __setLookSampleStorageForTest(impl: LookSampleStorage | null): void {
  storage = impl ?? liveStorage;
}

/**
 * Make the picture behind `token` on evaluation panel `panelId` the sample of
 * the look that panel was drawn in. Null when there is no such panel; refused,
 * with a reason, when the look is not offered, the panel was not drawn wholly
 * on the styled engine, or the picture does not exist (yet).
 */
export async function setLookSample(args: {
  panelId: number;
  token: string;
  adminUserId: string;
}): Promise<{ lookStyleId: string; previewImagePath: string } | null> {
  const { panelId, token, adminUserId } = args;
  const [panel] = await db.select().from(comparisonPanelsTable).where(eq(comparisonPanelsTable.id, panelId));
  if (!panel) return null;
  const lookStyleId = panel.lookStyleId;
  const [look] = await db.select({ isActive: lookStylesTable.isActive })
    .from(lookStylesTable).where(eq(lookStylesTable.id, lookStyleId));
  if (!look || !look.isActive || lookStyleId === "none") throw new LookSampleRefused("That picture's look is not offered, so it takes no sample.");

  // Decided for the whole panel before the token is read (blind judging).
  const cells = await db.select().from(comparisonCellsTable).where(eq(comparisonCellsTable.panelId, panelId));
  if (!panelTakesLookSample(panel, cells)) throw new LookSampleRefused(NOT_A_SAMPLE_PANEL);
  const cell = cells.find((c) => blindToken(panel, c.id) === token);
  if (!cell || cell.state !== "rendered" || !cell.imageObjectPath) throw new LookSampleRefused("That picture is not ready.");

  // The public copy passes the one finishing step, like every picture that
  // leaves Overhype.me (plan: "the provenance mark on every image"): its own
  // stamped id and committed record, naming the evaluation picture it copies.
  const [source] = await db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable)
    .where(and(eq(imageProvenanceTable.comparisonCellId, cell.id), eq(imageProvenanceTable.objectPath, cell.imageObjectPath)))
    .orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  const finished = await finishAndStore({
    bytes: await storage.read(cell.imageObjectPath),
    kind: "comparison_cell",
    actor: await actorForUser(adminUserId, "admin"),
    stamp: true,
    sourceProvenanceId: source?.id ?? null,
    comparisonCellId: cell.id,
    factId: panel.factId,
    engineId: cell.engineId,
    snapshot: { purpose: "look_sample", lookStyleId, panelId },
    store: storage.store,
    subPathFor: (ext) => `look-samples/${lookStyleId}-${randomUUID()}.${ext}`,
    aclPolicy: { owner: "system", visibility: "public" },
  });
  const previewImagePath = finished.objectPath;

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
      detail: { lookStyleId, panelId, cellId: cell.id, engineId: cell.engineId, previewImagePath, provenanceId: finished.provenanceId },
    }], tx);
  });
  return { lookStyleId, previewImagePath };
}

/** One members-only look's sample, as `checkLookSamples` finds it on the database it reads. */
export interface LookSampleCheck {
  lookStyleId: string;
  label: string;
  previewImagePath: string | null;
  /** The sample's stored file reads back as a picture and is public, so the picker can load it. */
  loads: boolean;
  /** Why it does not load, in words; null when it does. */
  problem: string | null;
}

/**
 * The samples check (Phase 17 plan 3, L7): every active members-only look on this database has a public
 * sample whose file loads. The Seed starts on a fresh production database, where migrations set no sample,
 * so a working picker on the dev site proves nothing about the Seed's; this is run there, through the
 * connector (`scripts/check-look-samples.ts`), whether the database is fresh or already holds samples.
 * A look that fails is given one through the existing machinery: one engine evaluation on Nano Banana 2.1
 * alone with only the failing looks, and `setLookSample` from its judging page. A look that passes keeps
 * its sample and its provenance; nothing here writes.
 */
export async function checkLookSamples(): Promise<LookSampleCheck[]> {
  const out: LookSampleCheck[] = [];
  for (const look of await activeMembersOnlyLooks()) {
    const base = { lookStyleId: look.id, label: look.label, previewImagePath: look.previewImagePath };
    if (!look.previewImagePath) { out.push({ ...base, loads: false, problem: "no sample is set" }); continue; }
    try {
      const bytes = await storage.read(look.previewImagePath);
      const problem = sniffImage(bytes).format === "unknown" ? "the sample's file is not a picture"
        : !(await storage.isPublic(look.previewImagePath)) ? "the sample's file is not public, so a visitor's picker cannot load it"
        : null;
      out.push({ ...base, loads: problem == null, problem });
    } catch (err) {
      out.push({ ...base, loads: false, problem: `the sample's file could not be read (${(err as Error).message})` });
    }
  }
  return out;
}
