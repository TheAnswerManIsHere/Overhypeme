/**
 * @purpose Profile → Email (launch Phase 12, increment 1; plan *Admin/User UX Impact*): the signed-in member reads and changes their own two list-email choices, Fact of the Day and Product news. Only their own rows; every change writes one history row with source `profile`.
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { backfillListChoices, ChoiceBlockedError, repairSignupRecords, isListTopic, memberListBlock, readChoices, readChoicesBackfilled, readChoicesWithoutWriting, setChoice } from "../lib/emailChoices";
import { isSupportRequest } from "../middlewares/supportGate";
import type { EmailSuppressionReason } from "@workspace/db/schema";
import { logger } from "../lib/logger";
import { readEmailCounts } from "../lib/emailCounts";
import { requireAdmin } from "./admin";
import { bounded } from "../lib/adminInputBounds";

const router: IRouter = Router();

/**
 * What the Profile switches say while a complaint or hard bounce stands for the
 * member's address (launch Phase 12, increment 4): the switches cannot be
 * turned on, and why.
 */
export const BLOCKED_WORDS: Record<"complaint" | "hard_bounce", string> = {
  complaint: "Blocked after a spam report from this address. Contact support to turn these back on.",
  hard_bounce: "Emails to this address bounced, so we've stopped them. Change your email address to turn these back on.",
};

function blockedAnswer(reason: EmailSuppressionReason | null): { reason: "complaint" | "hard_bounce"; message: string } | null {
  return reason === "complaint" || reason === "hard_bounce" ? { reason, message: BLOCKED_WORDS[reason] } : null;
}

router.get("/users/me/email-choices", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.set("cache-control", "no-store");
  try {
    // A member an older release onboarded gets their rows before the read
    // (plan, *Cutover*), so the switches show their sign-up answer.
    // A support viewing gets the same answer with nothing written (increment 5, rule 3).
    const choices = isSupportRequest(req) ? await readChoicesWithoutWriting(req.user.id) : await readChoicesBackfilled(db, req.user.id);
    res.json({ choices, blocked: blockedAnswer(await memberListBlock(db, req.user.id)) });
  } catch (err) {
    logger.error({ err }, "[email-choices] read failed");
    res.status(500).json({ error: "Could not load your email choices. Try again.", memberMessage: "Could not load your email choices. Try again." });
  }
});

router.put("/users/me/email-choices", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { topic, subscribed } = (req.body ?? {}) as { topic?: unknown; subscribed?: unknown };
  if (!isListTopic(topic) || typeof subscribed !== "boolean") {
    res.status(400).json({ error: "Choose an email and whether you want it.", memberMessage: "Choose an email and whether you want it." });
    return;
  }
  const userId = req.user.id;
  try {
    await backfillListChoices(db, userId);
    await db.transaction((tx) => setChoice(tx, userId, topic, subscribed, "profile"));
    res.json({ choices: await readChoices(db, userId), blocked: blockedAnswer(await memberListBlock(db, userId)) });
  } catch (err) {
    if (err instanceof ChoiceBlockedError) {
      const blocked = blockedAnswer(err.reason)!;
      res.status(409).json({ error: blocked.message, memberMessage: blocked.message, blocked });
      return;
    }
    logger.error({ err }, "[email-choices] change failed");
    res.status(500).json({ error: "Could not save your email choice. Try again.", memberMessage: "Could not save your email choice. Try again." });
  }
});

// GET /admin/email-counts — the admin dashboard's email panel (launch Phase 12, increment 5): counts only.
router.get("/admin/email-counts", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  res.set("cache-control", "no-store");
  try {
    // The sign-up records are filed first (Issue #1535): a sign-up the
    // previous release completed during a deploy overlap is counted under its
    // answer, not as "not recorded".
    await repairSignupRecords();
    res.json(await readEmailCounts());
  } catch (err) {
    logger.error({ err }, "[email-counts] read failed");
    res.status(500).json({ error: "Could not load the email counts." });
  }
});

export default router;
