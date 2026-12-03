/**
 * @purpose Every change to a comment's state — post, approve, reject, delete — and the fact's comment count, in one place
 * @subsystem community
 *
 * Launch Phase 9, increment 1 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md,
 * *Comments* and *Source-of-Truth Analysis*; Issue #1497). Each operation reads
 * the row under lock, writes its new state and moves `facts.comment_count` by
 * whether visibility changed, in one transaction, so the count always equals
 * the number of visible comments.
 *
 * Trust is derived, never stored: a member is trusted once they have
 * TRUST_THRESHOLD comments a person approved (`approval = 'human'`). A comment
 * the screen let through, an unattributed historical approval (Q11: 1) and a
 * repeated approval of the same comment do not count.
 *
 * The screen's verdict is only ever an input: a new member's comment is held
 * whatever it says, and a suggestion recorded after a person has acted moves
 * nothing (`recordSuggestion` writes only the suggestion fields, and only while
 * the comment is still waiting).
 */
import { db } from "@workspace/db";
import { commentsTable, factsTable, reactionsTable } from "@workspace/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { isCommentVisible } from "./visibility";
import { assessComment, type CommentAssessment } from "./screening";
import { logActivity } from "../activity";
import { logger } from "../logger";

/** Comments a person must approve before a member's comments post without waiting (Q1: 2). */
export const TRUST_THRESHOLD = 3;

export type HoldReason = "new_member" | "screen_held" | "screen_unavailable";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How many of `authorId`'s comments a person approved. */
export async function humanApprovedCount(authorId: string, tx: Tx | typeof db = db): Promise<number> {
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(commentsTable)
    .where(and(eq(commentsTable.authorId, authorId), eq(commentsTable.approval, "human")));
  return n;
}

async function moveCount(tx: Tx, factId: number, wasVisible: boolean, isVisible: boolean): Promise<void> {
  if (wasVisible === isVisible) return;
  await tx
    .update(factsTable)
    .set({ commentCount: isVisible ? sql`${factsTable.commentCount} + 1` : sql`GREATEST(0, ${factsTable.commentCount} - 1)` })
    .where(eq(factsTable.id, factId));
}

export type PostedComment = typeof commentsTable.$inferSelect & { holdReason: HoldReason | null };

/**
 * Post a comment. An admin's posts at once as a person's approval of their
 * own; a member below the trust threshold is held for review; a trusted
 * member's is screened, and posts only on a `publish` verdict.
 */
export async function postComment(input: {
  factId: number;
  authorId: string;
  text: string;
  isAdmin: boolean;
  /** Test seam and future use: an assessment already made. */
  assessment?: CommentAssessment;
}): Promise<PostedComment> {
  const { factId, authorId, text, isAdmin } = input;
  const now = new Date();

  if (isAdmin) {
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(commentsTable).values({
        factId, authorId, text, status: "approved", approval: "human", approvedBy: authorId, approvedAt: now,
      }).returning();
      await moveCount(tx, factId, false, true);
      return { ...row, holdReason: null };
    });
  }

  const trusted = (await humanApprovedCount(authorId)) >= TRUST_THRESHOLD;

  if (!trusted) {
    const [row] = await db.insert(commentsTable).values({
      factId, authorId, text, status: "pending", holdReason: "new_member",
    }).returning();
    // The reviewer's suggestion, made after the member has their answer; it
    // writes only the suggestion fields, and only while the comment waits.
    void assessComment(text).then((a) => recordSuggestion(row.id, a)).catch((err) => {
      logger.warn({ err, commentId: row.id }, "[comments] suggestion for a held comment failed");
    });
    return { ...row, holdReason: "new_member" };
  }

  const assessment = input.assessment ?? (await assessComment(text));
  const suggestion = assessment.verdict === "unavailable"
    ? {}
    : { aiSuggestion: assessment.verdict, aiReason: assessment.reason, aiAssessedAt: now };

  if (assessment.verdict === "publish") {
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(commentsTable).values({
        factId, authorId, text, status: "approved", approval: "screened", approvedAt: now, ...suggestion,
      }).returning();
      await moveCount(tx, factId, false, true);
      return { ...row, holdReason: null };
    });
  }

  const holdReason: HoldReason = assessment.verdict === "hold" ? "screen_held" : "screen_unavailable";
  const [row] = await db.insert(commentsTable).values({
    factId, authorId, text, status: "pending", holdReason, ...suggestion,
  }).returning();
  return { ...row, holdReason };
}

/** Record the screen's suggestion on a comment still waiting; a decision already made is untouched. */
export async function recordSuggestion(commentId: number, assessment: CommentAssessment): Promise<void> {
  if (assessment.verdict === "unavailable") return;
  await db
    .update(commentsTable)
    .set({ aiSuggestion: assessment.verdict, aiReason: assessment.reason, aiAssessedAt: new Date() })
    .where(and(eq(commentsTable.id, commentId), eq(commentsTable.status, "pending"), isNull(commentsTable.aiAssessedAt)));
}

export type LifecycleResult = { ok: true } | { ok: false; reason: "not_found" | "not_author" };

/** An admin approves a comment: visible, and it counts toward its author's trust. */
export async function approveComment(commentId: number, adminId: string): Promise<LifecycleResult> {
  const result = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(commentsTable).where(eq(commentsTable.id, commentId)).for("update");
    if (!cur) return null;
    await tx.update(commentsTable).set({
      status: "approved", flagged: false, flagReason: null,
      approval: "human", approvedBy: adminId, approvedAt: new Date(), holdReason: null,
    }).where(eq(commentsTable.id, commentId));
    await moveCount(tx, cur.factId, isCommentVisible(cur), true);
    return cur;
  });
  if (!result) return { ok: false, reason: "not_found" };
  if (result.authorId) {
    await logActivity({
      userId: result.authorId,
      actionType: "comment_approved",
      message: "Your comment was approved and is now visible publicly.",
      metadata: { commentId, factId: result.factId },
    });
  }
  return { ok: true };
}

/** An admin rejects a comment: hidden, with an optional note to the author. */
export async function rejectComment(commentId: number, note: string | null): Promise<LifecycleResult> {
  const result = await db.transaction(async (tx) => {
    const [cur] = await tx.select().from(commentsTable).where(eq(commentsTable.id, commentId)).for("update");
    if (!cur) return null;
    await tx.update(commentsTable).set({
      status: "rejected", flagged: true, flagReason: note, approval: null, holdReason: null,
    }).where(eq(commentsTable.id, commentId));
    await moveCount(tx, cur.factId, isCommentVisible(cur), false);
    return cur;
  });
  if (!result) return { ok: false, reason: "not_found" };
  if (result.authorId) {
    void logActivity({
      userId: result.authorId,
      actionType: "comment_rejected",
      message: note ? `Your comment was rejected. Reason: ${note}` : "Your comment was rejected by a moderator.",
      metadata: { commentId, factId: result.factId, ...(note ? { note } : {}) },
    });
  }
  return { ok: true };
}

/**
 * Delete a comment for everyone, with its reactions. `by.authorId` restricts
 * it to the comment's own author (a member deleting their own); an admin
 * passes `{ admin: true }`. Not reversible.
 */
export async function deleteComment(commentId: number, by: { authorId: string } | { admin: true }): Promise<LifecycleResult> {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(commentsTable).where(eq(commentsTable.id, commentId)).for("update");
    if (!cur) return { ok: false, reason: "not_found" } as const;
    if ("authorId" in by && cur.authorId !== by.authorId) return { ok: false, reason: "not_author" } as const;
    await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "comment"), eq(reactionsTable.targetId, commentId)));
    await tx.delete(commentsTable).where(eq(commentsTable.id, commentId));
    await moveCount(tx, cur.factId, isCommentVisible(cur), false);
    return { ok: true } as const;
  });
}
