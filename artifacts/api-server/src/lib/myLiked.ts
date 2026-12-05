/**
 * @purpose The Library's Liked tab (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §2): the facts the member reacted to with a counted reaction, newest reaction first, a page at a time, optionally narrowed by the shared filter rule over each fact's words and tags. Only facts anyone may read are listed (`factPublic`), as before; the filter only narrows.
 * @subsystem public-site
 */
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db, factsTable } from "@workspace/db";
import { COUNTED_REACTIONS, reactionsTable } from "@workspace/db/schema";
import { factPublic } from "./reports/restrictions";
import { factMatches } from "./textMatch";

export type FactRow = typeof factsTable.$inferSelect;

/**
 * One page of the member's liked facts, ordered by their reaction, newest
 * first; the cursor is the last reaction's id. With a filter, the first page
 * also carries how many liked facts match.
 */
export async function listLikedPage(
  userId: string,
  opts: { q?: string; cursor?: string; limit: number },
): Promise<{ items: FactRow[]; nextCursor: string | null; matches: number | null }> {
  const r = reactionsTable;
  const afterId = opts.cursor && /^\d{1,12}$/.test(opts.cursor) ? Number(opts.cursor) : null;
  const filter = factMatches(opts.q);
  const scope = and(
    eq(r.userId, userId),
    eq(r.targetType, "fact"),
    inArray(r.reactionType, [...COUNTED_REACTIONS]),
    factPublic(),
    filter,
  );
  const [rows, counted] = await Promise.all([
    db.select({ likeId: r.id, fact: factsTable })
      .from(r)
      .innerJoin(factsTable, eq(factsTable.id, r.targetId))
      .where(and(scope, afterId !== null ? lt(r.id, afterId) : undefined))
      .orderBy(desc(r.id))
      .limit(opts.limit + 1),
    filter && !opts.cursor
      ? db.select({ n: sql<number>`count(*)::int` }).from(r).innerJoin(factsTable, eq(factsTable.id, r.targetId)).where(scope)
      : Promise.resolve(null),
  ]);
  const kept = rows.slice(0, opts.limit);
  return {
    items: kept.map((row) => row.fact),
    nextCursor: rows.length > opts.limit ? String(kept[kept.length - 1]!.likeId) : null,
    matches: counted ? (counted[0]?.n ?? 0) : null,
  };
}
