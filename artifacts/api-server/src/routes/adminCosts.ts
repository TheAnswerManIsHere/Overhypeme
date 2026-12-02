/**
 * @purpose The admin Costs page's API: what the platform spent on AI against the providers' bills, revenue and Stripe's fees, and reading the bills on demand
 * @subsystem cost-ledger
 *
 *   GET    /admin/costs?from=YYYY-MM-DD&to=YYYY-MM-DD — the report (default: this month)
 *   POST   /admin/costs/read-now                     — read the bills and revenue now
 *   POST   /admin/costs/entries                      — enter a cost (increment 3)
 *   PATCH  /admin/costs/entries/:id                  — correct an entered cost
 *   POST   /admin/costs/entries/:id/end              — end a recurring cost or allocation
 *   DELETE /admin/costs/entries/:id                  — remove a cost entered by mistake
 *   PUT    /admin/costs/shares                       — set a vendor's share from a month on
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md;
 * Issue #1448; increment 3, Issue #1460). Admin session only. Every write is
 * validated with explicit bounds and logged in `cost_ledger_changes`. The read is rate-limited: it calls fal,
 * OpenAI and Stripe, and nothing it does needs repeating within a minute.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { requireAdmin } from "./admin";
import { buildCostsReport, parsePeriod } from "../lib/costLedger/report";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { logger } from "../lib/logger";
import { runCostLedgerReads } from "../lib/costLedger/reads";
import { recomputeOpenDays } from "../lib/costLedger/upkeep";
import {
  CostEntryError,
  addEntry,
  changeEntry,
  changeEntrySchema,
  endEntry,
  endEntrySchema,
  firstIssue,
  newEntrySchema,
  removeEntry,
  setShare,
  shareSchema,
} from "../lib/costLedger/entries";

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
    await runCostLedgerReads();
    await recomputeOpenDays();
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "[costs] reading the bills now failed");
    res.status(500).json({ error: "The bills could not be read. The page shows when each was last read." });
  }
});

/** Run one entry or share write: a refusal is shown as it is; anything else is a 500 the page can retry. */
async function write(res: Response, what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    res.json(await fn());
  } catch (err) {
    if (err instanceof CostEntryError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    logger.error({ err }, `[costs] ${what} failed`);
    res.status(500).json({ error: "That could not be saved. Try again in a moment." });
  }
}

function entryId(req: Request): number | null {
  const id = Number(req.params.id);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

router.post("/admin/costs/entries", requireAdmin, async (req: Request, res: Response) => {
  const body = newEntrySchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: firstIssue(body.error) });
    return;
  }
  await write(res, "entering a cost", () => addEntry(body.data, req.user?.id ?? null));
});

router.patch("/admin/costs/entries/:id", requireAdmin, async (req: Request, res: Response) => {
  const id = entryId(req);
  const body = changeEntrySchema.safeParse(req.body);
  if (id == null || !body.success) {
    res.status(400).json({ error: id == null ? "No such cost." : firstIssue(body.error!) });
    return;
  }
  await write(res, "changing a cost", () => changeEntry(id, body.data, req.user?.id ?? null));
});

router.post("/admin/costs/entries/:id/end", requireAdmin, async (req: Request, res: Response) => {
  const id = entryId(req);
  const body = endEntrySchema.safeParse(req.body);
  if (id == null || !body.success) {
    res.status(400).json({ error: id == null ? "No such cost." : firstIssue(body.error!) });
    return;
  }
  await write(res, "ending a cost", () => endEntry(id, body.data.endDay, req.user?.id ?? null));
});

router.delete("/admin/costs/entries/:id", requireAdmin, async (req: Request, res: Response) => {
  const id = entryId(req);
  if (id == null) {
    res.status(400).json({ error: "No such cost." });
    return;
  }
  await write(res, "removing a cost", async () => {
    await removeEntry(id, req.user?.id ?? null);
    return { ok: true };
  });
});

router.put("/admin/costs/shares", requireAdmin, async (req: Request, res: Response) => {
  const body = shareSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: firstIssue(body.error) });
    return;
  }
  await write(res, "setting a share", () => setShare(body.data, req.user?.id ?? null));
});

export default router;
