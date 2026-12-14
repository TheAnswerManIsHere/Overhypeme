/**
 * @purpose A removed Overhype returns its credit (Phase 17 plan 1, Amendment 1, C; David's Q61: 1 and Q93: 1): the one place that decides an Overhype's picture is removed by a decision, and writes the return in that decision's own transaction. Called by every writer that can make that so — a restriction placed (`placeRestriction`: a child-safety confirmation, a known copy or same-photo picture under an already decided report), a report closed (`settleDecided`, which covers every Overhype under it, a hold placed before the decision included) and an admin's takedown. Never by the item status record's recalculation, so an unrelated change never refunds an old removal.
 * @subsystem membership
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { contentRestrictionsTable, userAiImagesTable } from "@workspace/db/schema";
import type { db } from "@workspace/db";

/** The removal's own transaction (or anything that can read and insert like it). */
type Executor = Pick<typeof db, "select" | "insert">;
import { returnRemovedPictureCredit } from "../credits/pictures";
import { rowRemovedByDecision } from "../reports/restrictionSql";

/**
 * Return each Overhype's credit whose picture a decision now removes: an unlifted restriction that is a
 * decided removal holds it (`rowRemovedByDecision`, the item status record's own test). Others write nothing.
 * Returns how many returns were written now.
 */
export async function returnCreditIfRemoved(tx: Executor, aiImageIds: readonly number[]): Promise<number> {
  const ids = [...new Set(aiImageIds.filter((id) => Number.isSafeInteger(id)))];
  if (ids.length === 0) return 0;
  const a = userAiImagesTable;
  const rows = await tx.select({ attemptId: a.attemptId })
    .from(a)
    .where(and(inArray(a.id, ids), rowRemovedByDecision("overhype")));
  return returnFor(tx, rows);
}

/** An admin's takedown removes the picture itself: its credit is returned in the takedown's transaction. */
export async function returnCreditOnTakedown(tx: Executor, aiImageId: number): Promise<number> {
  const a = userAiImagesTable;
  const rows = await tx.select({ attemptId: a.attemptId }).from(a)
    .where(eq(a.id, aiImageId));
  return returnFor(tx, rows);
}

/** After a report is decided: every Overhype it holds by an unlifted restriction, whatever their cause. */
export async function returnCreditsUnderReport(tx: Executor, reportId: number): Promise<number> {
  const r = contentRestrictionsTable;
  const held = await tx.select({ key: r.targetKey }).from(r)
    .where(and(eq(r.reportId, reportId), eq(r.targetKind, "overhype"), isNull(r.liftedAt)));
  return returnCreditIfRemoved(tx, held.map((h) => Number(h.key)));
}

/** Only a member's picture has an attempt with a spend (delivery writes `attempt_id`); any other row writes nothing. */
async function returnFor(tx: Executor, rows: readonly { attemptId: number | null }[]): Promise<number> {
  let written = 0;
  for (const { attemptId } of rows) {
    if (attemptId !== null && (await returnRemovedPictureCredit(attemptId, tx))) written++;
  }
  return written;
}

