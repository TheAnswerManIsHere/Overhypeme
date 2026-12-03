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
import { notRestrictedSql, rowNotRestricted } from "../reports/restrictions";

/**
 * A comment anyone may see: approved, not flagged, and not restricted by a
 * report (launch Phase 9, increment 2: a reported comment hides after three
 * distinct members report it, or when David confirms a report).
 */
export function commentVisible(): SQL {
  return and(eq(commentsTable.status, "approved"), eq(commentsTable.flagged, false), rowNotRestricted("comment"))!;
}

/** The same condition for raw SQL over an aliased `comments` table. */
export function commentVisibleRaw(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.status = 'approved' AND NOT ${a}.flagged AND ${notRestrictedSql("comment", sql`${a}.id`)})`;
}

/**
 * Whether a row already read is visible. `restricted` is passed explicitly:
 * the row alone cannot say (it is derived from the restriction records).
 */
export function isCommentVisible(row: { status: string; flagged: boolean }, restricted: boolean): boolean {
  return row.status === "approved" && !row.flagged && !restricted;
}
