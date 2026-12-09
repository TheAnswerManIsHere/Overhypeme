/**
 * @purpose The admin routes for an example picture's face cut-out placement (Issue #1733): read it, save it, clear it.
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md. Admin only. The picture must be a gag
 * example (any stage); the placement belongs to the picture (migration 0226).
 *
 *   GET    /api/admin/example-face-masks/:attemptId   the placement, or null
 *   PUT    /api/admin/example-face-masks/:attemptId   save it
 *   DELETE /api/admin/example-face-masks/:attemptId   clear it
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, factGagExamplesTable } from "@workspace/db";
import { exampleFaceMaskSchema } from "@workspace/api-zod";
import { requireAdmin } from "./admin";
import { bigPathId, bounded } from "../lib/adminInputBounds";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { clearFaceMask, loadFaceMasks, saveFaceMask } from "../lib/exampleFaceMasks";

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
  res.json({ faceMask: parsed.data });
});

router.delete("/admin/example-face-masks/:attemptId", requireAdmin, bounded({ params }), async (req: Request, res: Response) => {
  const attemptId = await exampleAttempt(req, res);
  if (attemptId == null) return;
  await clearFaceMask(attemptId);
  res.json({ faceMask: null });
});

export default router;
