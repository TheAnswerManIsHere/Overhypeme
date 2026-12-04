/**
 * @purpose How many reports are open, urgent and otherwise, with the oldest of each: the one reading behind the Reports menu count and the dashboard's two report rows, so the two cannot disagree.
 * @subsystem reports
 *
 * Urgent is a report that involves a minor, or an intimate picture of the
 * reporter (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Urgent*).
 * Open is any status but closed. Other also counts the copyright
 * counter-notices waiting on David (received, or accepted and not yet
 * posted on), which arrive after their notice's report has closed (launch
 * Phase 9, increment 3).
 */
import { db } from "@workspace/db";
import { contentReportsTable, copyrightCounterNoticesTable } from "@workspace/db/schema";
import { ne, sql } from "drizzle-orm";

export interface ReportCount { count: number; oldest: string | null }

const URGENT = sql`(${contentReportsTable.category} = 'minor' OR (${contentReportsTable.category} = 'about_me' AND ${contentReportsTable.intimate}))`;

const COUNTER_WAITING = sql`(
  ${copyrightCounterNoticesTable.status} = 'received'
  OR (${copyrightCounterNoticesTable.status} = 'accepted' AND ${copyrightCounterNoticesTable.forwardedAt} IS NULL AND ${copyrightCounterNoticesTable.restoredAt} IS NULL)
)`;

export async function openReportCounts(): Promise<{ urgent: ReportCount; other: ReportCount }> {
  const [[row], [counters]] = await Promise.all([db.select({
    urgent: sql<number>`count(*) FILTER (WHERE ${URGENT})::int`,
    urgentOldest: sql<string | null>`min(${contentReportsTable.createdAt}) FILTER (WHERE ${URGENT})`,
    other: sql<number>`count(*) FILTER (WHERE NOT ${URGENT})::int`,
    otherOldest: sql<string | null>`min(${contentReportsTable.createdAt}) FILTER (WHERE NOT ${URGENT})`,
  }).from(contentReportsTable).where(ne(contentReportsTable.status, "closed")),
  db.select({
    n: sql<number>`count(*)::int`,
    oldest: sql<string | null>`min(${copyrightCounterNoticesTable.receivedAt})`,
  }).from(copyrightCounterNoticesTable).where(COUNTER_WAITING)]);
  const at = (v: string | Date | null | undefined) => (v == null ? null : new Date(v).toISOString());
  const earliest = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);
  return {
    urgent: { count: Number(row?.urgent ?? 0), oldest: at(row?.urgentOldest) },
    other: {
      count: Number(row?.other ?? 0) + Number(counters?.n ?? 0),
      oldest: earliest(at(row?.otherOldest), at(counters?.oldest)),
    },
  };
}
