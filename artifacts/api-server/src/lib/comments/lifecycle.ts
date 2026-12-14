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
import { commentsTable, factsTable, reactionsTable, type Comment } from "@workspace/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { isCommentVisible } from "./visibility";
import { isRestricted, liftRestrictions, placeRestriction, type RestrictionInput } from "../reports/restrictions";
import { assessComment, type CommentAssessment } from "./screening";
import { recordActivity } from "../activity";
import { logger } from "../logger";

/** Comments a person must approve before a member's comments post without waiting (Q1: 2). */
export const TRUST_THRESHOLD = 3;

export type HoldReason = NonNullable<Comment["holdReason"]>;
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** How many of `authorId`'s comments a person approved, counted no further than the threshold. */
export async function humanApprovedCount(authorId: string): Promise<number> {
  const rows = await db
    .select({ one: sql<number>`1` })
    .from(commentsTable)
    .where(and(eq(commentsTable.authorId, authorId), eq(commentsTable.approval, "human")))
    .limit(TRUST_THRESHOLD);
  return rows.length;
}

async function moveCount(tx: Tx, factId: number, wasVisible: boolean, isVisible: boolean): Promise<void> {
  if (wasVisible === isVisible) return;
  await tx
    .update(factsTable)
    .set({ commentCount: isVisible ? sql`${factsTable.commentCount} + 1` : sql`GREATEST(0, ${factsTable.commentCount} - 1)` })
    .where(eq(factsTable.id, factId));
}

/**
 * A comment just became visible to everyone (posted, approved, or no longer hidden): its fact's submitter is
 * told once per comment, in the same transaction, unless they wrote it (Phase 17 plan 1, increment 6). A fact
 * with no submitter, or a departed one, tells nobody.
 */
async function tellFactSubmitter(tx: Tx, c: Pick<Comment, "id" | "factId" | "authorId">): Promise<void> {
  const [f] = await tx.select({ submitter: factsTable.submittedById }).from(factsTable).where(eq(factsTable.id, c.factId)).limit(1);
  if (!f?.submitter || f.submitter === c.authorId) return;
  await recordActivity(tx, { userId: f.submitter, kind: "comment_on_your_fact", key: `comment:${c.id}`, data: { commentId: c.id, factId: c.factId } });
}

export type PostedComment = Comment & { holdReason: HoldReason | null };

type NewState = Pick<typeof commentsTable.$inferInsert, "status" | "approval" | "approvedBy" | "approvedAt" | "holdReason" | "aiSuggestion" | "aiReason" | "aiAssessedAt">;

/**
 * Where a new comment starts. An admin's posts at once as a person's approval
 * of their own; a member below the trust threshold is held for review; a
 * trusted member's is screened, and posts only on a `publish` verdict.
 */
async function startingState(input: { authorId: string; text: string; isAdmin: boolean; assessment?: CommentAssessment }, now: Date): Promise<{ state: NewState; suggestLater: boolean }> {
  if (input.isAdmin) return { state: { status: "approved", approval: "human", approvedBy: input.authorId, approvedAt: now }, suggestLater: false };
  if ((await humanApprovedCount(input.authorId)) < TRUST_THRESHOLD) {
    return { state: { status: "pending", holdReason: "new_member" }, suggestLater: true };
  }
  const a = input.assessment ?? (await assessComment(input.text));
  if (a.verdict === "unavailable") return { state: { status: "pending", holdReason: "screen_unavailable" }, suggestLater: false };
  const suggestion = { aiSuggestion: a.verdict, aiReason: a.reason, aiAssessedAt: now };
  return a.verdict === "publish"
    ? { state: { status: "approved", approval: "screened", approvedAt: now, ...suggestion }, suggestLater: false }
    : { state: { status: "pending", holdReason: "screen_held", ...suggestion }, suggestLater: false };
}

/** Post a comment, in the state `startingState` decides, moving the fact's count if it is visible. */
export async function postComment(input: {
  factId: number;
  authorId: string;
  text: string;
  isAdmin: boolean;
  /** Test seam: an assessment already made. */
  assessment?: CommentAssessment;
}): Promise<PostedComment> {
  const { factId, authorId, text } = input;
  const { state, suggestLater } = await startingState(input, new Date());
  const row = await db.transaction(async (tx) => {
    const [r] = await tx.insert(commentsTable).values({ factId, authorId, text, ...state }).returning();
    const visible = isCommentVisible(r, false);
    await moveCount(tx, factId, false, visible);
    if (visible) await tellFactSubmitter(tx, r);
    return r;
  });
  if (suggestLater) {
    // The reviewer's suggestion for a new member's comment, made after the
    // member has their answer; it writes only the suggestion fields, and only
    // while the comment waits.
    void assessComment(text).then((a) => recordSuggestion(row.id, a)).catch((err) => {
      logger.warn({ err, commentId: row.id }, "[comments] suggestion for a held comment failed");
    });
  }
  return { ...row, holdReason: row.holdReason ?? null };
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

/**
 * Lock one comment, apply `change`, and move the fact's count to match, in
 * one transaction. Every change to an existing comment goes through here,
 * restrictions included. `change` returns whether the comment's own state
 * (status and flag) is visible afterwards, or a refusal; whether it is
 * restricted is read before and after the change under the comment's lock,
 * so placing or lifting a restriction moves the count like any other change.
 *
 * Lock order (Phase 9, increment 2): the comment row first, then its
 * reactions and restriction rows, then the fact row. `toggleHeart` takes the
 * same order.
 */
async function changeComment(
  commentId: number,
  change: (tx: Tx, cur: Comment) => Promise<boolean | "not_author" | "deleted">,
  /** The change writes restriction rows, so whether it is restricted is read again after it. */
  restrictionChange = false,
  /** An outer transaction to run in (a report decision commits its restriction with its outcome). */
  outer?: Tx,
): Promise<{ ok: true; cur: Comment } | { ok: false; reason: "not_found" | "not_author" }> {
  const inTx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => (outer ? fn(outer) : db.transaction(fn));
  return inTx(async (tx) => {
    const [cur] = await tx.select().from(commentsTable).where(eq(commentsTable.id, commentId)).for("update");
    if (!cur) return { ok: false, reason: "not_found" } as const;
    const restrictedBefore = await isRestricted("comment", commentId, tx);
    const after = await change(tx, cur);
    if (after === "not_author") return { ok: false, reason: "not_author" } as const;
    const restrictedAfter = restrictionChange ? await isRestricted("comment", commentId, tx) : restrictedBefore;
    const visibleAfter = after !== "deleted" && after && !restrictedAfter;
    const visibleBefore = isCommentVisible(cur, restrictedBefore);
    await moveCount(tx, cur.factId, visibleBefore, visibleAfter);
    if (!visibleBefore && visibleAfter) await tellFactSubmitter(tx, cur);
    return { ok: true, cur } as const;
  });
}

/**
 * Place a restriction on a comment, or lift the ones `lift` names, moving
 * the fact's count when visibility changes. The only writer of a comment's
 * restriction rows.
 */
export async function setCommentRestriction(
  commentId: number,
  op:
    | { place: Omit<RestrictionInput, "kind" | "key"> }
    | { lift: { reportId: number } | { id: number }; by: { liftedBy: string | null; reason: string } },
  outer?: Tx,
): Promise<LifecycleResult> {
  const r = await changeComment(commentId, async (tx, cur) => {
    if ("place" in op) await placeRestriction(tx, { ...op.place, kind: "comment", key: commentId });
    else await liftRestrictions(tx, op.lift, op.by);
    return cur.status === "approved";
  }, true, outer);
  return r.ok ? { ok: true } : r;
}

/** An admin approves a comment: visible, and it counts toward its author's trust. */
export async function approveComment(commentId: number, adminId: string): Promise<LifecycleResult> {
  const r = await changeComment(commentId, async (tx, cur) => {
    await tx.update(commentsTable).set({
      status: "approved", flagReason: null,
      approval: "human", approvedBy: adminId, approvedAt: new Date(), holdReason: null,
    }).where(eq(commentsTable.id, commentId));
    // Its author is told with the decision, once per comment.
    if (cur.authorId && cur.status !== "approved") {
      await recordActivity(tx, { userId: cur.authorId, kind: "comment_approved", key: `comment:${commentId}:approved`, data: { commentId, factId: cur.factId } });
    }
    return true;
  });
  if (!r.ok) return r;
  return { ok: true };
}

/** An admin rejects a comment: hidden, with an optional note to the author. */
export async function rejectComment(commentId: number, note: string | null): Promise<LifecycleResult> {
  const r = await changeComment(commentId, async (tx, cur) => {
    await tx.update(commentsTable).set({
      status: "rejected", flagReason: note, approval: null, holdReason: null,
    }).where(eq(commentsTable.id, commentId));
    // Its author is told with the decision, once per comment.
    if (cur.authorId && cur.status !== "rejected") {
      await recordActivity(tx, { userId: cur.authorId, kind: "comment_rejected", key: `comment:${commentId}:rejected`, data: { commentId, factId: cur.factId, note } });
    }
    return false;
  });
  if (!r.ok) return r;
  return { ok: true };
}

/**
 * Delete a comment for everyone, with its reactions. `by.authorId` restricts
 * it to the comment's own author (a member deleting their own); an admin
 * passes `{ admin: true }`. Not reversible.
 */
export async function deleteComment(commentId: number, by: { authorId: string } | { admin: true }): Promise<LifecycleResult> {
  const r = await changeComment(commentId, async (tx, cur) => {
    if ("authorId" in by && cur.authorId !== by.authorId) return "not_author";
    await tx.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "comment"), eq(reactionsTable.targetId, commentId)));
    await tx.delete(commentsTable).where(eq(commentsTable.id, commentId));
    return "deleted";
  });
  return r.ok ? { ok: true } : r;
}
