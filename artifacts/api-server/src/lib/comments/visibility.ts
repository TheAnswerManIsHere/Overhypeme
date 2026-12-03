/**
 * @purpose The one definition of a publicly visible comment, so every reader and every count agrees
 * @subsystem community
 *
 * Launch Phase 9, increment 1 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md,
 * *Source-of-Truth Analysis*). The condition was written out at six sites before
 * this; a new reader of comments uses this, never its own copy.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { commentsTable } from "@workspace/db/schema";

/** A comment anyone may see: approved and not flagged. */
export function commentVisible(): SQL {
  return and(eq(commentsTable.status, "approved"), eq(commentsTable.flagged, false))!;
}

/** The same condition for raw SQL over an aliased `comments` table. */
export function commentVisibleRaw(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.status = 'approved' AND NOT ${a}.flagged)`;
}

/** Whether a row already read is visible. */
export function isCommentVisible(row: { status: string; flagged: boolean }): boolean {
  return row.status === "approved" && !row.flagged;
}
