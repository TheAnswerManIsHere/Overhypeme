/**
 * @purpose The reaction row's one write route: a verified member sets, switches or clears their one reaction (👍 🔥 😂 ❤️ 🤯, or the small uncounted 👎) on a fact, meme, Overhype or comment they may view; anything they may not view answers exactly like a missing item.
 * @subsystem community
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq, getTableColumns } from "drizzle-orm";
import { db } from "@workspace/db";
import { commentsTable, factsTable, memesTable, userAiImagesTable } from "@workspace/db/schema";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { isReactionTargetType, isReactionType, setReaction, reactionFields, type ReactionTargetType } from "../lib/reactions";
import { itemAccess, memeItem } from "../lib/memeVisibility";
import { liveContent } from "../lib/contentVisibility";
import { commentVisible } from "../lib/comments/visibility";
import { accessOf, loadOverhype } from "../lib/overhypes";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../lib/memberPictures/settlement";

const router: IRouter = Router();

/** Whether the requester may view the target, by the same rule its own page uses (plan §1). */
async function canReactTo(targetType: ReactionTargetType, id: number, req: Request): Promise<boolean> {
  if (targetType === "fact") {
    const [f] = await db.select({ id: factsTable.id }).from(factsTable).where(and(eq(factsTable.id, id), eq(factsTable.isActive, true))).limit(1);
    return !!f;
  }
  if (targetType === "comment") {
    const [c] = await db.select({ id: commentsTable.id }).from(commentsTable)
      .innerJoin(factsTable, eq(factsTable.id, commentsTable.factId))
      .where(and(eq(commentsTable.id, id), commentVisible(), eq(factsTable.isActive, true))).limit(1);
    return !!c;
  }
  if (targetType === "meme") {
    const [m] = await db.select({ ...getTableColumns(memesTable), isLive: liveContent(memesTable) }).from(memesTable).where(eq(memesTable.id, id)).limit(1);
    return itemAccess(m && memeItem(m), req) === "viewable";
  }
  const [o] = await db.select({ slug: userAiImagesTable.permalinkSlug }).from(userAiImagesTable)
    .where(and(eq(userAiImagesTable.id, id), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE))).limit(1);
  return !!o?.slug && accessOf(await loadOverhype(o.slug), req).status === "viewable";
}

// PUT /reactions/:targetType/:targetId — body { reaction: "like" | "fire" | "laugh" | "love" | "mindblown" | "dislike" | null }
router.put("/reactions/:targetType/:targetId", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const targetType = req.params["targetType"];
  const targetId = Number(req.params["targetId"]);
  const reaction = (req.body as { reaction?: unknown } | undefined)?.reaction;
  if (!isReactionTargetType(targetType) || !Number.isSafeInteger(targetId) || targetId <= 0) { res.status(400).json({ error: "Invalid target" }); return; }
  if (reaction !== null && !isReactionType(reaction)) { res.status(400).json({ error: "Invalid reaction" }); return; }

  // Only a viewable item takes a reaction; anything else answers exactly like a
  // missing one, so an id guess learns nothing (lib/memeVisibility.ts).
  if (!(await canReactTo(targetType, targetId, req))) { res.status(404).json({ error: "Not found" }); return; }
  const state = await setReaction(req.user.id, targetType, targetId, reaction);
  if (!state) { res.status(404).json({ error: "Not found" }); return; }
  res.json(reactionFields(state.counts, state.viewerReaction));
});

export default router;
