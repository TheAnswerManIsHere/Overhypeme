/**
 * @purpose The member sheet's Billing tab on Admin → Users (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 2): a member's billing in full, their payment history, credit purchases and check items paged, and the re-check of this one member against Stripe, started as a job and read back with its status.
 * @subsystem payments
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { MEMBER_BILLING_LIST_PAGE, MEMBER_PAYMENT_HISTORY_PAGE, readMemberBilling, readMemberCheckItems, readMemberPaymentHistory, readMemberPurchases } from "../lib/adminMemberBilling";
import { pageParams } from "../lib/pageParams";
import { enqueueMemberStripeCheck, readMemberStripeCheck } from "../lib/stripeCheck/member";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { logger } from "../lib/logger";
import { requireAdmin } from "./admin";
import { z } from "zod";
import { bounded, pageQuery, textId } from "../lib/adminInputBounds";

const router: IRouter = Router();

router.get("/admin/users/:id/billing", requireAdmin, bounded({ params: z.strictObject({ id: textId }) }), async (req: Request, res: Response) => {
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

router.get("/admin/users/:id/billing/history", requireAdmin, bounded({ params: z.strictObject({ id: textId }), query: z.strictObject(pageQuery()) }), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const { offset, limit } = pageParams(req.query, MEMBER_PAYMENT_HISTORY_PAGE);
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readMemberPaymentHistory(id, offset, limit));
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member payment history read failed");
    res.status(500).json({ error: "Couldn't load the payment history." });
  }
});

// The Billing tab's two other paged lists: its first page of each arrives with the billing read.
router.get("/admin/users/:id/billing/purchases", requireAdmin, bounded({ params: z.strictObject({ id: textId }), query: z.strictObject(pageQuery()) }), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const { offset, limit } = pageParams(req.query, MEMBER_BILLING_LIST_PAGE);
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readMemberPurchases(id, offset, limit));
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member credit purchases read failed");
    res.status(500).json({ error: "Couldn't load the credit purchases." });
  }
});

router.get("/admin/users/:id/billing/check-items", requireAdmin, bounded({ params: z.strictObject({ id: textId }), query: z.strictObject(pageQuery()) }), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const { offset, limit } = pageParams(req.query, MEMBER_BILLING_LIST_PAGE);
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await readMemberCheckItems(id, offset, limit));
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member check items read failed");
    res.status(500).json({ error: "Couldn't load what the check against Stripe found." });
  }
});

/** The member's newest re-check against Stripe: queued, reading, done with its result in words, or failed and why. */
router.get("/admin/users/:id/stripe-recheck", requireAdmin, bounded({ params: z.strictObject({ id: textId }) }), async (req: Request, res: Response) => {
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
router.post("/admin/users/:id/stripe-recheck", requireAdmin, bounded({ params: z.strictObject({ id: textId }) }), async (req: Request, res: Response) => {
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
