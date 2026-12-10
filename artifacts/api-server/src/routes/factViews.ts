/**
 * @purpose The seen list's routes (Issue #1616, increment 3; Q10: 2): an eligible member records the facts shown to them, the client reads whether the account keeps a seen list and its last recorded display, and anyone asks which fact the returning-visitor strip offers.
 * @subsystem public-site
 */
import { ipFromRequest } from "../lib/transientRenderLog";
import { Router, type IRouter, type Request, type Response } from "express";
import { RecordFactViewsBody, GetReturningFactPickBody } from "@workspace/api-zod";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { buildFactSummaries } from "../lib/factSummaries";
import { lastVisitAt, recordFactViews, returningPick } from "../lib/factViews";

const router: IRouter = Router();

/** An account whose viewing is recorded: signed in and eligible to act (verified, onboarded, 18+, Terms accepted, not suspended or leaving). */
function recordingMemberId(req: Request): string | null {
  return req.isAuthenticated() && req.user.eligibility === "eligible" ? req.user.id : null;
}

// POST /fact-views — record facts shown to an eligible member. The
// verified-actor gate (requireEligibleActor) already refuses this POST from a
// signed-in account that may not act; the check here is the route's own.
router.post("/fact-views", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = recordingMemberId(req);
  if (!userId) { res.status(403).json({ error: "Forbidden" }); return; }
  const parsed = RecordFactViewsBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid body" }); return; }
  const limit = await checkSharedRateLimit({ endpoint: "fact-views.record", ip: ipFromRequest(req), userId }, { limit: 60, windowMs: 60_000 });
  if (!limit.allowed) { res.status(429).json({ error: "Too many requests" }); return; }
  res.json({ recorded: await recordFactViews(userId, parsed.data.factIds) });
});

// GET /fact-views/last-visit — whether the account keeps a seen list, and its
// latest recorded display. Read once per session, before its first display.
router.get("/fact-views/last-visit", async (req: Request, res: Response) => {
  const userId = recordingMemberId(req);
  if (!userId) { res.json({ recording: false, lastVisitAt: null }); return; }
  const at = await lastVisitAt(userId);
  res.json({ recording: true, lastVisitAt: at ? at.toISOString() : null });
});

// POST /fact-views/returning-pick — the returning-visitor strip's fact, or
// null. A read sent as a POST: the browser's exclusion list is long.
router.post("/fact-views/returning-pick", async (req: Request, res: Response) => {
  const parsed = GetReturningFactPickBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid body" }); return; }
  const userId = recordingMemberId(req);
  const limit = await checkSharedRateLimit({ endpoint: "fact-views.pick", ip: ipFromRequest(req), userId }, { limit: 30, windowMs: 60_000 });
  if (!limit.allowed) { res.status(429).json({ error: "Too many requests" }); return; }
  const pick = await returningPick(userId, parsed.data.exclude);
  if (!pick) { res.json({ fact: null }); return; }
  const [fact] = await buildFactSummaries([pick], req.user?.id);
  res.json({ fact: fact ?? null });
});

export default router;
