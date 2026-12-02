/**
 * @purpose Profile → Email (launch Phase 12, increment 1; plan *Admin/User UX Impact*): the signed-in member reads and changes their own two list-email choices, Fact of the Day and Product news. Only their own rows; every change writes one history row with source `profile`.
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { backfillListChoices, isListTopic, readChoices, setChoice } from "../lib/emailChoices";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.get("/users/me/email-choices", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  res.set("cache-control", "no-store");
  try {
    // A member an older release onboarded gets their rows before the read
    // (plan, *Cutover*), so the switches show their sign-up answer.
    await backfillListChoices(db, req.user.id);
    res.json({ choices: await readChoices(db, req.user.id) });
  } catch (err) {
    logger.error({ err }, "[email-choices] read failed");
    res.status(500).json({ error: "Could not load your email choices. Try again." });
  }
});

router.put("/users/me/email-choices", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { topic, subscribed } = (req.body ?? {}) as { topic?: unknown; subscribed?: unknown };
  if (!isListTopic(topic) || typeof subscribed !== "boolean") {
    res.status(400).json({ error: "Choose an email and whether you want it." });
    return;
  }
  const userId = req.user.id;
  try {
    await backfillListChoices(db, userId);
    await db.transaction((tx) => setChoice(tx, userId, topic, subscribed, "profile"));
    res.json({ choices: await readChoices(db, userId) });
  } catch (err) {
    logger.error({ err }, "[email-choices] change failed");
    res.status(500).json({ error: "Could not save your email choice. Try again." });
  }
});

export default router;
