/**
 * @purpose The reaction row's one write route: a verified member turns one reaction on or off (👍 🔥 😂 ❤️ 🤯 together, or the small uncounted 👎 alone; Issue #1625) on a fact, meme, Overhype or comment they may view and do not own, and gets back the counts and their whole set; anything they may not view answers exactly like a missing item, and their own content is refused with OWN_CONTENT (Phase 17, increment 3; F53, Q57: 1).
 * @subsystem community
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { commentsTable, factsTable, memesTable, userAiImagesTable } from "@workspace/db/schema";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import type { ReactionTargetType } from "@workspace/db/schema";
import { SetReactionParams, SetReactionBody } from "@workspace/api-zod";
import { toggleReaction, reactionFields, ownsItem } from "../lib/reactions";
import { itemAccess, memeItem, overhypeItem } from "../lib/memeVisibility";
import { liveContent } from "../lib/contentVisibility";
import { commentVisible } from "../lib/comments/visibility";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../lib/memberPictures/settlement";
import { factPublic, rowRestricted } from "../lib/reports/restrictions";

const router: IRouter = Router();

/** What the write needs to know of a target: whether the requester may view it, and who owns it. */
type Target = { viewable: false } | { viewable: true; ownerId: string | null };
const HIDDEN: Target = { viewable: false };

/** Whether the requester may view the target, by the same rule its own page uses (plan §1), and its owner (lib/reactions.ts, ownsItem). */
async function reactionTarget(targetType: ReactionTargetType, id: number, req: Request): Promise<Target> {
  if (targetType === "fact") {
    const [f] = await db.select({ ownerId: factsTable.submittedById }).from(factsTable).where(and(eq(factsTable.id, id), factPublic())).limit(1);
    return f ? { viewable: true, ownerId: f.ownerId } : HIDDEN;
  }
  if (targetType === "comment") {
    const [c] = await db.select({ ownerId: commentsTable.authorId }).from(commentsTable)
      .innerJoin(factsTable, eq(factsTable.id, commentsTable.factId))
      .where(and(eq(commentsTable.id, id), commentVisible(), factPublic())).limit(1);
    return c ? { viewable: true, ownerId: c.ownerId } : HIDDEN;
  }
  if (targetType === "meme") {
    const [m] = await db.select({ isPublic: memesTable.isPublic, createdById: memesTable.createdById, status: memesTable.status, isLive: liveContent(memesTable), restricted: rowRestricted("meme") })
      .from(memesTable).where(eq(memesTable.id, id)).limit(1);
    return itemAccess(m && memeItem(m), req) === "viewable" ? { viewable: true, ownerId: m!.createdById } : HIDDEN;
  }
  // Only what the rule decides from (lib/memeVisibility.ts, overhypeItem); an
  // Overhype is a member picture with a permalink.
  const a = userAiImagesTable;
  const [o] = await db.select({ isPublic: a.isPublic, ownerId: a.userId, isLive: liveContent(a), restricted: rowRestricted("overhype"), factIsActive: sql<boolean>`(${factPublic()})`.mapWith(Boolean), slug: a.permalinkSlug })
    .from(a).innerJoin(factsTable, eq(factsTable.id, a.factId))
    .where(and(eq(a.id, id), eq(a.imageType, MEMBER_PICTURE_IMAGE_TYPE))).limit(1);
  return !!o?.slug && itemAccess(overhypeItem(o), req) === "viewable" ? { viewable: true, ownerId: o.ownerId } : HIDDEN;
}

// PUT /reactions/:targetType/:targetId — body { reaction: "like" | "fire" | "laugh" | "love" | "mindblown" | "dislike", on: boolean }
router.put("/reactions/:targetType/:targetId", async (req: AuthenticatedRequest, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const params = SetReactionParams.safeParse(req.params);
  if (!params.success || params.data.targetId <= 0 || !Number.isSafeInteger(params.data.targetId)) { res.status(400).json({ error: "Invalid target" }); return; }
  const body = SetReactionBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Invalid reaction" }); return; }
  const { targetType, targetId } = params.data;
  const { reaction, on } = body.data;

  // Only a viewable item takes a reaction; anything else answers exactly like a
  // missing one, so an id guess learns nothing (lib/memeVisibility.ts).
  const target = await reactionTarget(targetType, targetId, req);
  if (!target.viewable) { res.status(404).json({ error: "Not found" }); return; }
  // Nobody reacts to their own content (F53, Q57: 1). The row shows counts only
  // there (`viewerOwns`), so a member meets this only from a stale screen.
  if (ownsItem(target.ownerId, req.user.id)) { res.status(403).json({ error: "Own content takes no reaction from its owner", code: "OWN_CONTENT" }); return; }
  const state = await toggleReaction(req.user.id, targetType, targetId, reaction, on);
  if (!state) { res.status(404).json({ error: "Not found" }); return; }
  res.json(reactionFields(state.counts, state.viewerReactions, false));
});

export default router;
