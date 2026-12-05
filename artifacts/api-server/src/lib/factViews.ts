/**
 * @purpose A member's seen list (Issue #1616, increment 3; Q10: 2): records the public facts whose text was shown to an eligible member, reads their last recorded display, and picks the fact the returning-visitor strip offers — the hottest public fact with heat that is neither on the member's seen list nor among the ids the browser excludes.
 * @subsystem public-site
 *
 * Plan: docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, "Increment 3", Known-seen,
 * and Data Model and Migration Impact. The list is `user_fact_preferences`:
 * a row is seen when `last_displayed_at` or the older `last_seen_as_hero_at`
 * is set. Only `last_displayed_at` dates a visit: the random fact's history
 * is part of "seen" but never a visit (plan: a member's first visit after
 * this ships has no last visit).
 */
import { and, desc, eq, inArray, isNotNull, notInArray, or, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, userFactPreferencesTable, type Fact } from "@workspace/db/schema";
import { decayedHeat } from "./heat";
import { factPublic } from "./reports/restrictions";
import { factHot } from "./factTabs";

/**
 * Records that these facts were shown to the member now. Ids that are not
 * positive integers naming a public fact are dropped; each kept fact's row is
 * created or has its display time moved to now. Returns how many were kept.
 */
export async function recordFactViews(userId: string, factIds: readonly number[]): Promise<number> {
  const wanted = [...new Set(factIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (wanted.length === 0) return 0;
  const publicIds = (await db.select({ id: factsTable.id }).from(factsTable)
    .where(and(inArray(factsTable.id, wanted), factPublic()))).map((r) => r.id);
  if (publicIds.length === 0) return 0;
  const now = new Date();
  await db.insert(userFactPreferencesTable)
    .values(publicIds.map((factId) => ({ userId, factId, lastDisplayedAt: now, updatedAt: now })))
    .onConflictDoUpdate({
      target: [userFactPreferencesTable.userId, userFactPreferencesTable.factId],
      set: { lastDisplayedAt: now, updatedAt: now },
    });
  return publicIds.length;
}

/** The member's latest recorded display, or null when none is recorded. */
export async function lastVisitAt(userId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: sql<Date | null>`max(${userFactPreferencesTable.lastDisplayedAt})`.mapWith((v) => (v == null ? null : new Date(v as string))) })
    .from(userFactPreferencesTable)
    .where(eq(userFactPreferencesTable.userId, userId));
  return row?.at ?? null;
}

/**
 * The strip's candidate: the hottest public fact with stored heat above zero,
 * over the unfiltered hot catalogue, that is not excluded and, for a member,
 * not on their seen list. Hot Now's ranking key orders it (decayed heat, then
 * Wilson), the id settling a tie. Null when none qualifies: never a seen,
 * excluded or unheated fact.
 */
export async function returningPick(userId: string | null, exclude: readonly number[]): Promise<Fact | null> {
  const conds = [factHot()];
  const skip = [...new Set(exclude.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (skip.length) conds.push(notInArray(factsTable.id, skip));
  if (userId) {
    conds.push(notInArray(
      factsTable.id,
      db.select({ factId: userFactPreferencesTable.factId }).from(userFactPreferencesTable).where(and(
        eq(userFactPreferencesTable.userId, userId),
        or(isNotNull(userFactPreferencesTable.lastDisplayedAt), isNotNull(userFactPreferencesTable.lastSeenAsHeroAt)),
      )),
    ));
  }
  const [row] = await db.select().from(factsTable).where(and(...conds))
    .orderBy(desc(decayedHeat()), desc(factsTable.wilsonScore), desc(factsTable.id))
    .limit(1);
  return row ?? null;
}
