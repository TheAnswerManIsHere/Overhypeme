/**
 * @purpose The admin Safety screen's API (launch Phase 14, increment 7): lists child-safety cases with their filing, hold and evidence state and the details to type into NCMEC's form, the 90-day count against the automation trigger and the last daily run; records a filing (the report number typed twice) and places or releases a hold, each audited. No response carries evidence bytes, a signed address or a storage path.
 * @subsystem legal-safety
 */
import { Router, type IRouter, type Request, type Response } from "express";

import { logger } from "../lib/logger";
import {
  listSafetyCases,
  recordFiling,
  resolveSafetyActor,
  SafetyCaseError,
  safetySummary,
  setHold,
} from "../lib/moderation/safetyCases";
import { requireAdmin } from "./admin";

const router: IRouter = Router();

function caseId(req: Request): number | null {
  const raw = String(req.params["id"] ?? "");
  return /^[0-9]{1,15}$/.test(raw) ? Number(raw) : null;
}

/** Runs a write as the signed-in admin, answering its refusal in plain words; a failed save changes nothing. */
async function asAdmin(req: Request, res: Response, write: (actor: { userId: string; label: string }, id: number) => Promise<void>): Promise<void> {
  const id = caseId(req);
  if (id == null) { res.status(400).json({ error: "No such case." }); return; }
  const actor = req.user?.id ? await resolveSafetyActor(req.user.id) : null;
  // The ledger never records an action anonymously.
  if (!actor) { res.status(403).json({ error: "Your admin account could not be identified, so nothing was saved." }); return; }
  try {
    await write(actor, id);
    res.json({ saved: true });
  } catch (err) {
    if (err instanceof SafetyCaseError) { res.status(err.status).json({ error: err.message }); return; }
    logger.error({ err, reportId: id }, "[admin-safety] write failed");
    res.status(500).json({ error: "The save failed. Nothing was changed." });
  }
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

router.get("/admin/safety", requireAdmin, async (_req: Request, res: Response) => {
  const [cases, summary] = await Promise.all([listSafetyCases(), safetySummary()]);
  res.setHeader("Cache-Control", "no-store");
  res.json({ cases, summary });
});

// Body: { ncmecReportId, ncmecReportIdConfirm, filedOn?: "YYYY-MM-DD", reason? (required to correct) }.
router.post("/admin/safety/cases/:id/filing", requireAdmin, (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) =>
    recordFiling(
      id,
      {
        ncmecReportId: text(req.body?.ncmecReportId),
        ncmecReportIdConfirm: text(req.body?.ncmecReportIdConfirm),
        filedOn: text(req.body?.filedOn) || undefined,
        reason: text(req.body?.reason) || undefined,
      },
      actor,
    )));

// Body: { reason }.
router.post("/admin/safety/cases/:id/hold", requireAdmin, (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => setHold(id, true, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/release-hold", requireAdmin, (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => setHold(id, false, text(req.body?.reason), actor)));

export default router;
