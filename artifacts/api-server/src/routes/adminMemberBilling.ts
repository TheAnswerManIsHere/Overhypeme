/**
 * @purpose The member sheet's Billing tab on Admin → Users (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 2): a member's billing in full, their payment history paged, and the re-check of this one member against Stripe, started as a job and read back with its status.
 * @subsystem payments
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { readMemberBilling, readMemberPaymentHistory, PAYMENT_HISTORY_PAGE } from "../lib/adminMemberBilling";
import { enqueueMemberStripeCheck, readMemberStripeCheck } from "../lib/stripeCheck/member";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { logger } from "../lib/logger";
import { requireAdmin } from "./admin";

const router: IRouter = Router();

router.get("/admin/users/:id/billing", requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    const billing = await readMemberBilling(id);
    if (!billing) { res.status(404).json({ error: "No member has this id." }); return; }
    res.setHeader("Cache-Control", "no-store");
    res.json(billing);
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member billing read failed");
    res.status(500).json({ error: "Couldn't load billing." });
  }
});

router.get("/admin/users/:id/billing/history", requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const offset = Math.max(0, Number.parseInt(String(req.query["offset"] ?? "0"), 10) || 0);
  const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query["limit"] ?? PAYMENT_HISTORY_PAGE), 10) || PAYMENT_HISTORY_PAGE));
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readMemberPaymentHistory(id, offset, limit));
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member payment history read failed");
    res.status(500).json({ error: "Couldn't load the payment history." });
  }
});

/** The member's newest re-check against Stripe: queued, reading, done with its result in words, or failed and why. */
router.get("/admin/users/:id/stripe-recheck", requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readMemberStripeCheck(id));
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member re-check status read failed");
    res.status(500).json({ error: "Couldn't read the re-check." });
  }
});

/**
 * Start re-checking this member against Stripe. Pressed again while one runs,
 * it answers with that one. Each repair it applies records itself, with this
 * admin, in its own transaction (lib/stripeCheck/repair.ts).
 */
router.post("/admin/users/:id/stripe-recheck", requireAdmin, async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const adminId = req.user!.id;
  try {
    const limit = await checkSharedRateLimit(
      { endpoint: "admin.member.stripe-recheck", ip: req.ip ?? null, userId: adminId },
      { limit: 20, windowMs: 60_000 },
    );
    if (!limit.allowed) { res.status(429).json({ error: "Too many re-checks at once. Wait a minute and try again." }); return; }
    const [member] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
    if (!member) { res.status(404).json({ error: "No member has this id." }); return; }
    const { jobId, alreadyRunning } = await enqueueMemberStripeCheck(id, adminId);
    res.status(202).json({ jobId, alreadyRunning, status: await readMemberStripeCheck(id) });
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member re-check could not be started");
    res.status(500).json({ error: "The re-check could not be started." });
  }
});

export default router;
