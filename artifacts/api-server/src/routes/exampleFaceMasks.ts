/**
 * @purpose The admin routes for an example picture's face cut-out placement (Issue #1733): read it, save it, clear it.
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md. Admin only. The picture must be a gag
 * example (any stage); the placement belongs to the picture (migration 0226).
 *
 *   GET    /api/admin/example-face-masks/:attemptId   the placement, or null
 *   PUT    /api/admin/example-face-masks/:attemptId   save it, and save the example's copy with it baked in (#1910)
 *   DELETE /api/admin/example-face-masks/:attemptId   clear it
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, factGagExamplesTable, imagePromptAttemptsTable } from "@workspace/db";
import type { CutoutMask } from "@workspace/api-zod/faceCutout";
import { exampleFaceMaskSchema } from "@workspace/api-zod";
import { requireAdmin } from "./admin";
import { bigPathId, bounded } from "../lib/adminInputBounds";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { clearFaceMask, loadFaceMasks, saveFaceMask } from "../lib/exampleFaceMasks";
import { cutoutPictureFor } from "../lib/factOfTheDayPicture";
import { logger } from "../lib/logger";

const router: IRouter = Router();
/** Attempts are bigserial: any id a JavaScript number holds exactly. */
const params = z.strictObject({ attemptId: bigPathId });

/** The attempt id when it names a gag example, else null after answering 404. */
async function exampleAttempt(req: Request, res: Response): Promise<number | null> {
  const attemptId = Number(req.params.attemptId);
  const [row] = await db.select({ id: factGagExamplesTable.id }).from(factGagExamplesTable).where(eq(factGagExamplesTable.attemptId, attemptId)).limit(1);
  if (!row) { res.status(404).json({ error: "That picture is not a gag example." }); return null; }
  return attemptId;
}

/**
 * Saves the example's copy with this placement baked in (#1910), the picture
 * every tool that shares the example uses. A copy that cannot be made now is
 * logged and made the first time it is asked for; the placement is saved
 * either way.
 */
async function saveCutoutCopy(attemptId: number, mask: CutoutMask): Promise<void> {
  try {
    const [row] = await db.select({ path: imagePromptAttemptsTable.generatedImageObjectPath }).from(imagePromptAttemptsTable)
      .where(eq(imagePromptAttemptsTable.id, attemptId)).limit(1);
    if (row?.path) await cutoutPictureFor({ kind: "cutout", attemptId, path: row.path, mask });
  } catch (err) {
    logger.warn({ err, attemptId }, "[example-face-masks] the baked copy was not saved; it is made when first asked for");
  }
}

router.get("/admin/example-face-masks/:attemptId", requireAdmin, bounded({ params }), async (req: Request, res: Response) => {
  const attemptId = await exampleAttempt(req, res);
  if (attemptId == null) return;
  res.json({ faceMask: (await loadFaceMasks([attemptId])).get(attemptId) ?? null });
});

router.put("/admin/example-face-masks/:attemptId", requireAdmin, bounded({ params, body: exampleFaceMaskSchema }), async (req: AuthenticatedRequest, res: Response) => {
  const attemptId = await exampleAttempt(req, res);
  if (attemptId == null) return;
  const parsed = exampleFaceMaskSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "The placement is not valid." }); return; }
  await saveFaceMask(attemptId, parsed.data, req.user.id);
  await saveCutoutCopy(attemptId, parsed.data);
  res.json({ faceMask: parsed.data });
});

router.delete("/admin/example-face-masks/:attemptId", requireAdmin, bounded({ params }), async (req: Request, res: Response) => {
  const attemptId = await exampleAttempt(req, res);
  if (attemptId == null) return;
  await clearFaceMask(attemptId);
  res.json({ faceMask: null });
});

export default router;
