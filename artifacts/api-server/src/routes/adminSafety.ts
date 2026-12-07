/**
 * @purpose The admin Safety screen's API (launch Phase 14, increments 7 and 7b.2): lists child-safety cases with their filing, automated-filing, hold and evidence state and the details for NCMEC's form, the filing switch panel and the last daily run; records a filing, places or releases a hold, takes a case into manual handling and back, retries, sends to NCMEC's test system, settles a report NCMEC may already hold, checks connectivity, acknowledges the test filing and sets the filing switches, each audited. No response carries evidence bytes, a signed address or a storage path.
 * @subsystem legal-safety
 */
import { Router, type IRouter, type Request, type Response } from "express";

import { logger } from "../lib/logger";
import {
  recordFiling,
  resolveSafetyActor,
  resumeAutomatic,
  SafetyCaseError,
  setHold,
  takeManualHandling,
} from "../lib/moderation/safetyCases";
import {
  acknowledgeTestFiling,
  checkConnectivity,
  resolveHeldReport,
  resolveHeldReportByPortal,
  resolveTestAttempt,
  safetyScreen,
  markNotReportable,
  reopenCase,
  retryCase,
  sendToTest,
  setFilingSwitches,
} from "../lib/moderation/safetyFiling";
import { z } from "zod";
import { requireAdmin } from "./admin";
import { bounded, intId, text as maxText } from "../lib/adminInputBounds";

const router: IRouter = Router();

// Input bounds (Phase 13, increment 6): size, type and allowed keys only; the handlers keep the semantic checks.
// `reason` 5000 and report ids 200 are chosen bounds; no lib constant exists for either.
const caseParams = z.strictObject({ id: intId });
const reasonBody = z.strictObject({ reason: maxText(5000).optional() });

function caseId(req: Request): number | null {
  const raw = String(req.params["id"] ?? "");
  return /^[0-9]{1,15}$/.test(raw) ? Number(raw) : null;
}

type Actor = { userId: string; label: string };

/** Runs a write as the signed-in admin, answering its refusal in plain words; a failed save changes nothing. */
async function withActor(req: Request, res: Response, write: (actor: Actor) => Promise<object | void>, logContext: Record<string, unknown> = {}): Promise<void> {
  const actor = req.user?.id ? await resolveSafetyActor(req.user.id) : null;
  // The ledger never records an action anonymously.
  if (!actor) { res.status(403).json({ error: "Your admin account could not be identified, so nothing was saved." }); return; }
  try {
    res.json({ saved: true, ...(await write(actor)) });
  } catch (err) {
    if (err instanceof SafetyCaseError) { res.status(err.status).json({ error: err.message }); return; }
    logger.error({ err, ...logContext }, "[admin-safety] write failed");
    res.status(500).json({ error: "The save failed. Nothing was changed." });
  }
}

/** A write to one case, named by the route's `:id`. */
async function asAdmin(req: Request, res: Response, write: (actor: Actor, id: number) => Promise<object | void>): Promise<void> {
  const id = caseId(req);
  if (id == null) { res.status(400).json({ error: "No such case." }); return; }
  return withActor(req, res, (actor) => write(actor, id), { reportId: id });
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

router.get("/admin/safety", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const screen = await safetyScreen(process.env);
  res.setHeader("Cache-Control", "no-store");
  res.json(screen);
});

// NCMEC's connectivity check, for the environment given (test, or production from the published app only).
router.get("/admin/safety/connectivity", requireAdmin, bounded({ query: z.strictObject({ environment: z.enum(["test", "production"]).optional() }) }), async (req: Request, res: Response) => {
  const environment = req.query["environment"] === "production" ? "production" : "test";
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await checkConnectivity(environment));
  } catch (err) {
    logger.error({ err }, "[admin-safety] connectivity check failed");
    res.status(500).json({ error: "The check could not be run." });
  }
});

// Body: { ncmecReportId, ncmecReportIdConfirm, filedOn?: "YYYY-MM-DD", reason? (required to correct) }.
router.post("/admin/safety/cases/:id/filing", requireAdmin, bounded({
  params: caseParams,
  body: z.strictObject({
    ncmecReportId: maxText(200).optional(),
    ncmecReportIdConfirm: maxText(200).optional(),
    filedOn: maxText(40).optional(),
    reason: maxText(5000).optional(),
  }),
}), (req: Request, res: Response) =>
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
router.post("/admin/safety/cases/:id/hold", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => setHold(id, true, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/release-hold", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => setHold(id, false, text(req.body?.reason), actor)));

// Automated filing (7b.2). Each body carries { reason }; the rest is named per route.
router.post("/admin/safety/cases/:id/manual-handling", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => takeManualHandling(id, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/resume-automatic", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => resumeAutomatic(id, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/retry", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => retryCase(id, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/send-to-test", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => sendToTest(id, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/not-reportable", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => markNotReportable(id, text(req.body?.reason), actor)));

router.post("/admin/safety/cases/:id/reopen", requireAdmin, bounded({ params: caseParams, body: reasonBody }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => reopenCase(id, text(req.body?.reason), actor)));

// Body: { reportId (the one the operator saw), reason }.
router.post("/admin/safety/cases/:id/resolve-report", requireAdmin, bounded({ params: caseParams, body: z.strictObject({ reportId: maxText(200).optional(), reason: maxText(5000).optional() }) }), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => resolveHeldReport(id, text(req.body?.reportId), text(req.body?.reason), actor)));

// Body: { reportId, outcome: "already_filed" | "not_filed", reason, confirm: "PORTAL RESOLUTION" }.
router.post("/admin/safety/cases/:id/resolve-report/portal", requireAdmin, bounded({
  params: caseParams,
  body: z.strictObject({
    reportId: maxText(200).optional(),
    outcome: z.enum(["already_filed", "not_filed"]).optional(),
    reason: maxText(5000).optional(),
    confirm: maxText(40).optional(),
  }),
}), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => {
    const outcome = text(req.body?.outcome);
    if (text(req.body?.confirm) !== "PORTAL RESOLUTION" || (outcome !== "already_filed" && outcome !== "not_filed")) {
      throw new SafetyCaseError(400, "Choose what the portal shows and confirm it.");
    }
    return resolveHeldReportByPortal(id, text(req.body?.reportId), outcome, text(req.body?.reason), actor);
  }));

// Body: { outcome: "found" | "not_found", testReportId?, startedAt (the attempt the operator saw), reason }.
router.post("/admin/safety/cases/:id/resolve-test-attempt", requireAdmin, bounded({
  params: caseParams,
  body: z.strictObject({
    outcome: z.enum(["found", "not_found"]).optional(),
    testReportId: maxText(200).optional(),
    startedAt: maxText(40).optional(),
    reason: maxText(5000).optional(),
  }),
}), (req: Request, res: Response) =>
  asAdmin(req, res, (actor, id) => {
    const outcome = text(req.body?.outcome);
    if (outcome !== "found" && outcome !== "not_found") throw new SafetyCaseError(400, "Choose whether the portal shows it.");
    return resolveTestAttempt(id, outcome, text(req.body?.testReportId) || undefined, text(req.body?.startedAt), text(req.body?.reason), actor);
  }));

// Body: { testReportId, reason }. David's acknowledgement of a complete test filing (A8).
router.post("/admin/safety/acknowledge-test-filing", requireAdmin, bounded({ body: z.strictObject({ testReportId: maxText(200).optional(), reason: maxText(5000).optional() }) }), (req: Request, res: Response) =>
  withActor(req, res, (actor) => acknowledgeTestFiling(text(req.body?.testReportId), text(req.body?.reason), actor)));

// Body: { submissionEnabled: boolean, environment: "test" | "production", reason }. The whole pair, always.
router.post("/admin/safety/filing-switches", requireAdmin, bounded({
  body: z.strictObject({
    submissionEnabled: z.boolean().optional(),
    environment: z.enum(["test", "production"]).optional(),
    reason: maxText(5000).optional(),
  }),
}), (req: Request, res: Response) =>
  withActor(req, res, (actor) => {
    const enabled = req.body?.submissionEnabled;
    const environment = req.body?.environment;
    if (typeof enabled !== "boolean" || (environment !== "test" && environment !== "production")) {
      throw new SafetyCaseError(400, "Send both switches: on or off, and test or production.");
    }
    return setFilingSwitches({ submissionEnabled: enabled, environment }, text(req.body?.reason), actor);
  }));

export default router;
