/**
 * @purpose The admin dashboard's API: what needs the admin now with the status strip, pipeline and spending, and separately the eight weekly numbers.
 * @subsystem admin-console
 *
 *   GET /admin/dashboard          — strip, "Needs you", pipeline, spending, menu counts
 *   GET /admin/dashboard/numbers  — the eight numbers, last 7 UTC days against the 7 before
 *   GET /admin/dashboard/menu     — the menu's counts alone, for every admin page
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md;
 * Issue #1507). The numbers are heavier and load on their own, so they never
 * delay what needs the admin. Each section says when it could not be read.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { requireAdmin } from "./admin";
import { bounded } from "../lib/adminInputBounds";
import { dashboardNumbersCached, dashboardSummaryCached, menuCounts, menuCountsOf } from "../lib/adminDashboard";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.get("/admin/dashboard", requireAdmin, bounded(), async (_req: Request, res: Response): Promise<void> => {
  try {
    const summary = await dashboardSummaryCached();
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...summary, menu: menuCountsOf(summary) });
  } catch (err) {
    logger.error({ err }, "[dashboard] the summary could not be built");
    res.status(500).json({ error: "The dashboard could not be loaded. Try again in a moment." });
  }
});

router.get("/admin/dashboard/numbers", requireAdmin, bounded(), async (_req: Request, res: Response): Promise<void> => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await dashboardNumbersCached());
  } catch (err) {
    logger.error({ err }, "[dashboard] the numbers could not be built");
    res.status(500).json({ error: "The numbers could not be loaded. Try again in a moment." });
  }
});

router.get("/admin/dashboard/menu", requireAdmin, bounded(), async (_req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await menuCounts());
});

export default router;
