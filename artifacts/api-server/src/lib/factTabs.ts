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
import { and, desc, gt, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import { decayedHeat } from "./heat";
import { factPublic } from "./reports/restrictions";

/** Hot facts it takes for the bare Facts address to open Hot Now rather than G.O.A.T (Q7: 1). */
export const HOT_NOW_OPENING_THRESHOLD = 10;

/** A list order, by its `sort` name on `GET /facts`. */
export type FactSort = "top" | "trending" | "newest" | "discover";
/** The tabs that carry a rank. */
export type RankedSort = "top" | "trending";

/**
 * A fact Hot Now lists: public, and stored heat above zero. A fact credited
 * once stays, sinking as it decays (Settled Decisions: no floor).
 */
export function factHot(): SQL {
  return and(factPublic(), gt(factsTable.heat, 0))!;
}

/** Each ranked tab's ranking key: what puts one fact strictly ahead of another. The list orders by it, then the id. */
const RANK_KEYS: Record<RankedSort, () => SQL[]> = {
  top: () => [desc(factsTable.wilsonScore)],
  trending: () => [desc(decayedHeat()), desc(factsTable.wilsonScore)],
};

export function isRanked(sort: FactSort): sort is RankedSort {
  return sort in RANK_KEYS;
}

/** The facts a tab lists before any filter: Hot Now only hot ones, every other tab the public catalogue. */
export function tabCatalogue(sort: FactSort): SQL {
  return sort === "trending" ? factHot() : factPublic();
}

/**
 * A tab's list order. Every order ends on the id, so "Load more" pages by
 * offset without a fact appearing twice or never between two equal keys.
 * Discover's is a pure function of the fact and the seed, so one seed pages
 * through every matching fact exactly once whatever the filter, and everyone
 * sending the same seed sees the same order.
 */
export function tabOrder(sort: FactSort, seed?: number): SQL[] {
  if (isRanked(sort)) return [...RANK_KEYS[sort](), desc(factsTable.id)];
  if (sort === "discover") return [sql`md5(${factsTable.id}::text || ':' || ${seed}::text)`, sql`${factsTable.id}`];
  return [desc(factsTable.createdAt), desc(factsTable.id)];
}

/**
 * Each given fact's rank in the tab's unfiltered catalogue: SQL rank() over
 * the tab's ranking key, read by the same catalogue and key the list uses. A
 * fact not in that catalogue (no heat, on Hot Now) has no entry.
 */
export async function ranksOf(sort: RankedSort, factIds: number[]): Promise<Map<number, number>> {
  if (factIds.length === 0) return new Map();
  const ranked = db
    .select({ id: factsTable.id, rank: sql<number>`(rank() OVER (ORDER BY ${sql.join(RANK_KEYS[sort](), sql`, `)}))::int`.as("rank") })
    .from(factsTable)
    .where(tabCatalogue(sort))
    .as("ranked");
  const rows = await db.select({ id: ranked.id, rank: ranked.rank }).from(ranked).where(inArray(ranked.id, factIds));
  return new Map(rows.map((r) => [Number(r.id), Number(r.rank)]));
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
