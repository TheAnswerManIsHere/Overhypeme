/**
 * @purpose The Facts page's four tabs as orders of the public catalogue (Issue #1616, increment 2): which facts Hot Now lists, Discover's seeded order, the real rank a Hot Now or G.O.A.T fact carries in its tab's unfiltered catalogue, and which tab the bare Facts address opens.
 * @subsystem public-site
 *
 * Plans: docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Proposed Design, "Increment 2";
 * docs/plans/PLAN_FACTS_RANK_SEQUENTIAL.md (Issue #1646).
 *
 * Rank is a property of the fact, never of a response: the fact's place in the
 * tab's complete order over its unfiltered public catalogue, so a filter or a
 * page never changes a fact's number, and no two facts share one (Q13: 2). The
 * order is total: the tab's key, then the older fact first (created_at, the
 * time Freshly Minted orders by), then the lower id (Q21: 1). So row_number()
 * over it numbers the catalogue 1..N with no repeat and no gap, and an
 * unfiltered list, ordered by the same number, shows card N as number N.
 * Unrated facts (Wilson 0) number on like any other (Q22: 1). G.O.A.T's key is
 * Wilson; the fact page reads its G.O.A.T number from the same numbering, so
 * the two are always equal. Hot Now's key is decayed heat, then Wilson.
 *
 * A list page and its numbers, and the fact page and its number, are each read
 * in one statement, so one response describes one state of the catalogue.
 *
 * Decayed heat orders the same whenever it is read: every fact's stored value
 * is decayed by the same factor between two reads, so a ratio between two
 * facts, and so the order and the ranks, do not depend on the moment.
 */
import { and, asc, desc, eq, gt, sql, type SQL } from "drizzle-orm";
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

/** Each ranked tab's ranking key: what puts one fact ahead of another. */
const RANK_KEYS: Record<RankedSort, () => SQL[]> = {
  top: () => [desc(factsTable.wilsonScore)],
  trending: () => [desc(decayedHeat()), desc(factsTable.wilsonScore)],
};

/** A ranked tab's complete order: its key, then older first, then the lower id (Q21: 1). Total, so it numbers without ties. */
function rankOrder(sort: RankedSort): SQL[] {
  return [...RANK_KEYS[sort](), asc(factsTable.createdAt), asc(factsTable.id)];
}

export function isRanked(sort: FactSort): sort is RankedSort {
  return sort in RANK_KEYS;
}

/** The facts a tab lists before any filter: Hot Now only hot ones, every other tab the public catalogue. */
export function tabCatalogue(sort: FactSort): SQL {
  return sort === "trending" ? factHot() : factPublic();
}

/**
 * An unranked tab's list order (a ranked tab orders by its number, `numbered`).
 * Every order ends on the id, so "Load more" pages by offset without a fact
 * appearing twice or never between two equal keys. Discover's is a pure
 * function of the fact and the seed, so one seed pages through every matching
 * fact exactly once whatever the filter, and everyone sending the same seed
 * sees the same order.
 */
export function tabOrder(sort: Exclude<FactSort, RankedSort>, seed?: number): SQL[] {
  if (sort === "discover") return [sql`md5(${factsTable.id}::text || ':' || ${seed}::text)`, sql`${factsTable.id}`];
  return [desc(factsTable.createdAt), desc(factsTable.id)];
}

/**
 * The tab's unfiltered catalogue, each fact with its number: row_number() over
 * the tab's complete order. A subquery, so a caller joins it to the facts and
 * filters, orders and pages in the same statement; a filter applied outside it
 * never changes a number. A fact not in the catalogue (no heat, on Hot Now; not
 * public, anywhere) has no row.
 */
export function numbered(sort: RankedSort) {
  return db
    .select({ id: factsTable.id, rank: sql<number>`(row_number() OVER (ORDER BY ${sql.join(rankOrder(sort), sql`, `)}))::int`.as("rank") })
    .from(factsTable)
    .where(tabCatalogue(sort))
    .as("numbered");
}

/** A public fact with its G.O.A.T number, read together; undefined when the fact is not public. */
export async function publicFactWithRank(factId: number) {
  const n = numbered("top");
  const [row] = await db.select({ fact: factsTable, rank: n.rank }).from(factsTable)
    .innerJoin(n, eq(n.id, factsTable.id)).where(eq(factsTable.id, factId)).limit(1);
  return row && { fact: row.fact, rank: Number(row.rank) };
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
