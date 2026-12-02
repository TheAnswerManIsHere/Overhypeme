/**
 * @purpose The admin Costs page's API: what the platform spent on AI against the providers' bills, revenue and Stripe's fees, and reading the bills on demand
 * @subsystem cost-ledger
 *
 *   GET  /admin/costs?from=YYYY-MM-DD&to=YYYY-MM-DD — the report (default: this month)
 *   POST /admin/costs/read-now                     — read the bills and revenue now
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md;
 * Issue #1448). Admin session only. The read is rate-limited: it calls fal,
 * OpenAI and Stripe, and nothing it does needs repeating within a minute.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { requireAdmin } from "./admin";
import { buildCostsReport, parsePeriod } from "../lib/costLedger/report";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.get("/admin/costs", requireAdmin, async (req: Request, res: Response) => {
  const period = parsePeriod(req.query.from, req.query.to);
  if ("error" in period) {
    res.status(400).json({ error: period.error });
    return;
  }
  try {
    res.json(await buildCostsReport(period));
  } catch (err) {
    logger.error({ err }, "[costs] the report could not be built");
    res.status(500).json({ error: "The costs could not be loaded. Try again in a moment." });
  }
});

let limiter: typeof checkSharedRateLimit = checkSharedRateLimit;
export function __setCostsLimiterForTest(fn: typeof checkSharedRateLimit | null): void {
  limiter = fn ?? checkSharedRateLimit;
}

router.post("/admin/costs/read-now", requireAdmin, async (req: Request, res: Response) => {
  try {
    const limit = await limiter({ endpoint: "admin.costs.read-now", ip: req.ip ?? null, userId: req.user?.id ?? null }, { limit: 2, windowMs: 60_000 });
    if (!limit.allowed) {
      res.status(429).json({ error: "The bills were just read. Try again in a minute." });
      return;
    }
  } catch {
    res.status(503).json({ error: "Could not check the request limit. Try again in a moment." });
    return;
  }
  try {
    const { runBillReads } = await import("../lib/costLedger/bills");
    const { readRevenue } = await import("../lib/costLedger/revenue");
    const { recomputeOpenDays } = await import("../lib/costLedger/upkeep");
    await runBillReads();
    await readRevenue();
    await recomputeOpenDays();
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[costs] reading the bills now failed");
    res.status(500).json({ error: "The bills could not be read. The page shows when each was last read." });
  }
});

export default router;
