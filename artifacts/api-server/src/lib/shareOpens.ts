/**
 * @purpose Counts opens of shared links per UTC day, and reads a week of them back for the admin dashboard, saying "not yet collected" rather than zero before counting began.
 * @subsystem admin-console
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Friend-link opens*). Every share producer adds a fixed marker to the link it
 * hands out (`SHARE_MARKER`); a page that loads with it sends one beacon per
 * browser session (`POST /share/opened`), which adds one to today's row. No
 * visitor identifier is stored, so the number is opens, not people.
 */
import { db, shareLinkOpenDaysTable } from "@workspace/db";
import { and, gte, lte, min, sql, sum } from "drizzle-orm";
import { utcDay } from "./costLedger/record";

/** The query parameter every shared link carries, and its one value. */
export const SHARE_MARKER = { key: "s", value: "1" } as const;

/** Add one open to today's (UTC) count. */
export async function recordShareOpen(now = new Date()): Promise<void> {
  await db
    .insert(shareLinkOpenDaysTable)
    .values({ day: utcDay(now), opens: 1 })
    .onConflictDoUpdate({ target: shareLinkOpenDaysTable.day, set: { opens: sql`${shareLinkOpenDaysTable.opens} + 1` } });
}

/**
 * The opens in a window of UTC days, or null when the window starts before the
 * first counted day: those days were never counted, so they are "not yet
 * collected", never zero.
 */
export async function shareOpenDays(window: { from: string; to: string }, _now = new Date()): Promise<number | null> {
  const [first] = await db.select({ day: min(shareLinkOpenDaysTable.day) }).from(shareLinkOpenDaysTable);
  if (!first?.day || first.day > window.from) return null;
  const [row] = await db
    .select({ n: sum(shareLinkOpenDaysTable.opens) })
    .from(shareLinkOpenDaysTable)
    .where(and(gte(shareLinkOpenDaysTable.day, window.from), lte(shareLinkOpenDaysTable.day, window.to)));
  return Number(row?.n ?? 0);
}
