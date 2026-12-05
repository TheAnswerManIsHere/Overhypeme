/**
 * @purpose The Facts page's four tabs as orders of the public catalogue (Issue #1616, increment 2): which facts Hot Now lists, Discover's seeded order, the real rank a Hot Now or G.O.A.T fact carries in its tab's unfiltered catalogue, and which tab the bare Facts address opens.
 * @subsystem public-site
 *
 * Plan: docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Proposed Design, "Increment 2".
 *
 * Rank is a property of the fact, never of a response: one plus the number of
 * public facts strictly ahead of it in the tab's ranking key, counted over the
 * unfiltered catalogue, so a filter or a page never changes a fact's number
 * and equal facts share one. SQL's rank() over that key is exactly that count.
 * G.O.A.T's key is Wilson alone, the fact page's rule, so the two numbers are
 * always equal. Hot Now's key is decayed heat, then Wilson; the id only keeps
 * paging stable and never splits a tie.
 *
 * Decayed heat orders the same whenever it is read: every fact's stored value
 * is decayed by the same factor between two reads, so a ratio between two
 * facts, and so the order and the ranks, do not depend on the moment.
 */
import { and, gt, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import { decayedHeat } from "./heat";
import { factPublic, factPublicRaw } from "./reports/restrictions";

/** Hot facts it takes for the bare Facts address to open Hot Now rather than G.O.A.T (Q7: 1). */
export const HOT_NOW_OPENING_THRESHOLD = 10;

/**
 * A fact Hot Now lists: public, and stored heat above zero. A fact credited
 * once stays, sinking as it decays (Settled Decisions: no floor).
 */
export function factHot(): SQL {
  return and(factPublic(), gt(factsTable.heat, 0))!;
}

/**
 * Discover's order: a pure function of the fact and the seed, so one seed
 * pages through every matching fact exactly once whatever the filter, and
 * everyone sending the same seed sees the same order. The id ends it only for
 * the vanishing case of two equal digests.
 */
export function discoverOrder(seed: number): SQL[] {
  return [sql`md5(${factsTable.id}::text || ':' || ${seed}::text)`, sql`${factsTable.id}`];
}

/** The tabs that carry a rank, by their `sort` name. */
export type RankedSort = "top" | "trending";

/**
 * Each given fact's rank in the tab's unfiltered public catalogue. A fact not
 * in that catalogue (no heat, on Hot Now) has no entry.
 */
export async function ranksOf(sort: RankedSort, factIds: number[]): Promise<Map<number, number>> {
  if (factIds.length === 0) return new Map();
  const key = sort === "top"
    ? sql`f.wilson_score DESC`
    : sql`${decayedHeat("f")} DESC, f.wilson_score DESC`;
  const inTab = sort === "top" ? sql`${factPublicRaw("f")}` : sql`${factPublicRaw("f")} AND f.heat > 0`;
  const rows = await db.execute<{ id: number; rank: number }>(sql`
    SELECT r.id, r.rank FROM (
      SELECT f.id, rank() OVER (ORDER BY ${key})::int AS rank FROM facts f WHERE ${inTab}
    ) r
    WHERE r.id IN (${sql.join(factIds.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.rows.map((r) => [Number(r.id), Number(r.rank)]));
}

/** The opening rule itself: Hot Now from ten hot facts, G.O.A.T below. */
export function openingTabFor(hotCount: number): "hot" | "goat" {
  return hotCount >= HOT_NOW_OPENING_THRESHOLD ? "hot" : "goat";
}

/**
 * Which tab the bare Facts address opens, and the count that decided it:
 * the facts Hot Now would list unfiltered, by the predicate that lists them.
 */
export async function openingTab(): Promise<{ tab: "hot" | "goat"; hotCount: number }> {
  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(factsTable).where(factHot());
  return { tab: openingTabFor(count), hotCount: count };
}
