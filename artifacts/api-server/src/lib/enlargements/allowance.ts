/**
 * @purpose "Max it"'s allowance (Phase 17 plan 3, M2; Summary, "The limit"): which period a run is reserved in (a UTC day, or the member's membership month as the redo counts it) and how many places the member holds in it. A place is a queued, running or done run reserved in the period; a failed run gives its place back, and a done run keeps it even after its picture is permanently deleted, because the run row outlives the picture.
 * @subsystem studio
 */
import { and, count, eq, inArray } from "drizzle-orm";
import { pictureEnlargementsTable, usersTable, ACTIVE_ENLARGEMENT_STATES } from "@workspace/db/schema";
import { db } from "@workspace/db";
import { CODE_SETTINGS } from "../codeSettings";
import { membershipMonthAt } from "../credits/redo";
import { utcDay } from "../costLedger/record";
import type { Executor } from "../visualConceptOwner";

export interface EnlargementAllowance {
  per: "day" | "month";
  /** Places in a period. */
  limit: number;
  /** Places held in the current period. */
  used: number;
  /** The current period, as written on a run reserved now. */
  periodRef: string;
  /** When the next period begins: what the over-the-limit message and the offer say. */
  renewsAt: Date;
}

const startOfNextUtcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

/**
 * The period `now` falls in. Monthly, it is the membership month of `legendarySince` (the redo's
 * months, `membershipMonthAt`); an account with no recorded start (an admin who is not Legendary)
 * counts by the UTC day instead, which is the stricter of the two.
 */
export function periodAt(legendarySince: Date | null, now: Date): { per: "day" | "month"; periodRef: string; renewsAt: Date } {
  if (CODE_SETTINGS.maxItAllowance.per === "month" && legendarySince) {
    const month = membershipMonthAt(legendarySince, now);
    return { per: "month", periodRef: `month:${legendarySince.toISOString()}:${month.index}`, renewsAt: month.next };
  }
  return { per: "day", periodRef: `day:${utcDay(now)}`, renewsAt: startOfNextUtcDay(now) };
}

/** The member's allowance as of `now`. Read under the account lock when it decides a reservation. */
export async function enlargementAllowance(userId: string, executor: Executor = db, now = new Date()): Promise<EnlargementAllowance> {
  const [u] = await executor.select({ since: usersTable.legendarySince }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const period = periodAt(u?.since ?? null, now);
  const t = pictureEnlargementsTable;
  const [row] = await executor.select({ n: count() }).from(t)
    .where(and(eq(t.userId, userId), eq(t.periodRef, period.periodRef), inArray(t.state, [...ACTIVE_ENLARGEMENT_STATES])));
  return { per: period.per, limit: CODE_SETTINGS.maxItAllowance.count, used: Number(row?.n ?? 0), periodRef: period.periodRef, renewsAt: period.renewsAt };
}

/** The allowance as a page reads it (the AI Image's page and an Overhype's): what is used of what, and when it renews. */
export interface AllowanceView { per: "day" | "month"; limit: number; used: number; renewsAt: string }
export const allowanceView = (a: EnlargementAllowance): AllowanceView => ({ per: a.per, limit: a.limit, used: a.used, renewsAt: a.renewsAt.toISOString() });
