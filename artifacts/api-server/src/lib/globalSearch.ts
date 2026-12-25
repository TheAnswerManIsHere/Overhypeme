/**
 * @purpose Global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): one read that serves the nav's suggestions and the results page alike — given a query and optionally one type, the public matches and a total per type, paged within a type. Public-only for every caller, owners and admins included: it reads the existing listing rules (`factPublic`, `publiclyListable` with an AI Image's fact, `publicPageShown`) and adds none. Overhypes and AI Images match their fact's words only, never a caption or a name (Q8 part 1); tags are the ones public facts carry.
 * @subsystem public-site
 */
import { overhypeMadeWithAi } from "./madeWithAi";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { factHashtagsTable, factsTable, hashtagsTable, overhypesTable, userAiImagesTable, type ReactionCounts } from "@workspace/db/schema";
import { queryWords } from "@workspace/api-zod";
import { legendaryMarkOf, publicPageShown } from "./contentVisibility";
import { publiclyListable } from "./overhypeVisibility";
import { factPublic } from "./reports/restrictions";
import { aiImageListable } from "./creators";
import { aiImageUrl } from "./aiImages";
import { maxedSql } from "./enlargements/files";
import { profilePictureUrl } from "./profilePicture";
import { overhypeDisplayUrl } from "./pictureCopies/overhypeFile";
import { buildFactSummaries } from "./factSummaries";
import { COUNT, allTermsMatch, factFields, factTagNames, factWords, queryTerms } from "./textMatch";
import { likePrefix } from "./sqlLike";

export const SEARCH_TYPES = ["facts", "creators", "tags", "overhypes", "ai-images"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export function isSearchType(x: unknown): x is SearchType {
  return typeof x === "string" && (SEARCH_TYPES as readonly string[]).includes(x);
}

/** The most rows one type returns in one page. A page may start at any offset: a type pages to its end. */
export const MAX_SEARCH_LIMIT = 24;

/** A word as a case-insensitive regular expression for "starts a word": its own metacharacters escaped, so it stays literal. */
function wordStart(word: string): string {
  return `(^|[^[:alnum:]])${word.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}`;
}

interface Window { limit: number; offset: number }

/** One type's page: its rows, how many match in all, and the offset of the next page (null at the end). */
export interface SearchGroup<T> { items: T[]; total: number; next: number | null }

/** Selected beside each row, so one scan gives the page and the total. */
const TOTAL = sql<number>`count(*) over ()::int`;

/**
 * One type's page from rows that each carry the total. Only a page past the
 * end has no row to carry it, and only then is it counted on its own.
 */
async function group<R extends { total: number }, T>(rows: R[], w: Window, map: (r: R) => T, count: () => PromiseLike<{ n: number }[]>): Promise<SearchGroup<T>> {
  const total = rows[0]?.total ?? (w.offset > 0 ? (await count())[0]?.n ?? 0 : 0);
  return { items: rows.map(map), total, next: w.offset + rows.length < total ? w.offset + rows.length : null };
}

/** The first word as a literal prefix pattern, for "starts with" ordering. */
const firstPrefix = (q: string) => likePrefix(queryWords(q)[0] ?? "");

// ── Facts: a match where every word starts a word first, then Wilson ──

async function searchFacts(q: string, w: Window, viewerId?: string) {
  const where = and(factPublic(), allTermsMatch(queryTerms(q), (p) => factFields(p)));
  const hay = sql`(${factWords()} || ' ' || ${factTagNames()})`;
  const startsEveryWord = sql.join(queryWords(q).map((x) => sql`${hay} ~* ${wordStart(x)}`), sql` AND `);
  const rows = await db.select({ fact: factsTable, total: TOTAL }).from(factsTable).where(where)
    .orderBy(sql`CASE WHEN ${startsEveryWord} THEN 0 ELSE 1 END`, desc(factsTable.wilsonScore), desc(factsTable.id))
    .limit(w.limit).offset(w.offset);
  const page = await group(rows, w, (r) => r.fact, () => db.select(COUNT).from(factsTable).where(where));
  return { ...page, items: await buildFactSummaries(page.items, viewerId) };
}

// ── Creators: a handle starting with the first word first, then by handle ──

export interface SearchCreator { handle: string; displayName: string | null; avatarUrl: string | null; legendary: boolean }

async function searchCreators(q: string, w: Window): Promise<SearchGroup<SearchCreator>> {
  const where = and(publicPageShown(), allTermsMatch(queryTerms(q), (p) => [
    sql`${usersTable.handle} ILIKE ${p}`,
    sql`${usersTable.displayName} ILIKE ${p}`,
  ]));
  const rows = await db.select({ handle: usersTable.handle, displayName: usersTable.displayName, profileImageUrl: usersTable.profileImageUrl, legendary: legendaryMarkOf(), total: TOTAL })
    .from(usersTable).where(where)
    .orderBy(sql`CASE WHEN ${usersTable.handle} ILIKE ${firstPrefix(q)} THEN 0 ELSE 1 END`, asc(usersTable.handle), asc(usersTable.id))
    .limit(w.limit).offset(w.offset);
  return group(rows, w, (r) => ({ handle: r.handle!, displayName: r.displayName, avatarUrl: profilePictureUrl(r.profileImageUrl), legendary: r.legendary }),
    () => db.select(COUNT).from(usersTable).where(where));
}

// ── Tags: carried by a public fact; a name starting with the first word first, then public fact count ──

export interface SearchTag { name: string; factCount: number }

async function searchTags(q: string, w: Window): Promise<SearchGroup<SearchTag>> {
  const where = and(factPublic(), allTermsMatch(queryTerms(q), (p) => [sql`${hashtagsTable.name} ILIKE ${p}`]));
  // A fact carries a tag at most once (fact_hashtags is unique on the pair), so each joined row is one public fact.
  const factCount = sql<number>`count(*)::int`;
  const grouped = () => db.select({ id: hashtagsTable.id, name: hashtagsTable.name, factCount, total: TOTAL })
    .from(hashtagsTable)
    .innerJoin(factHashtagsTable, eq(factHashtagsTable.hashtagId, hashtagsTable.id))
    .innerJoin(factsTable, eq(factsTable.id, factHashtagsTable.factId))
    .where(where)
    .groupBy(hashtagsTable.id, hashtagsTable.name);
  const rows = await grouped()
    .orderBy(sql`CASE WHEN ${hashtagsTable.name} ILIKE ${firstPrefix(q)} THEN 0 ELSE 1 END`, desc(factCount), asc(hashtagsTable.id))
    .limit(w.limit).offset(w.offset);
  return group(rows, w, (r) => ({ name: r.name, factCount: r.factCount }), () => db.select(COUNT).from(grouped().as("t")));
}

// ── Overhypes and AI Images: their fact's words only, newest first ──

export interface SearchOverhype { id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; madeWithAi: boolean }
export interface SearchAiImage { id: number; slug: string; imageUrl: string; factId: number; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number; maxed: boolean }

/** A row's fact words, from the joined fact: never a saved caption or a subject's name (Q8 part 1). */
const factWordsMatch = (q: string) => allTermsMatch(queryTerms(q), (p) => [sql`${factWords(factsTable.text)} ILIKE ${p}`]);

async function searchOverhypes(q: string, w: Window): Promise<SearchGroup<SearchOverhype>> {
  const where = and(publiclyListable(overhypesTable), factWordsMatch(q));
  const rows = await db.select({ m: overhypesTable, total: TOTAL })
    .from(overhypesTable).innerJoin(factsTable, eq(factsTable.id, overhypesTable.factId))
    .where(where).orderBy(desc(overhypesTable.id)).limit(w.limit).offset(w.offset);
  return group(rows, w, ({ m }) => ({
    id: m.id, permalinkSlug: m.permalinkSlug, imageUrl: overhypeDisplayUrl(m), factId: m.factId, aspectRatio: m.aspectRatio ?? "landscape",
    createdAt: m.createdAt.toISOString(), reactionCounts: m.reactionCounts as ReactionCounts, reactionTotal: m.reactionTotal,
    madeWithAi: overhypeMadeWithAi(m.imageSource),
  }), () => db.select(COUNT).from(overhypesTable).innerJoin(factsTable, eq(factsTable.id, overhypesTable.factId)).where(where));
}

async function searchAiImages(q: string, w: Window): Promise<SearchGroup<SearchAiImage>> {
  const a = userAiImagesTable;
  const where = and(aiImageListable(), factWordsMatch(q));
  const rows = await db.select({ id: a.id, slug: a.permalinkSlug, factId: a.factId, createdAt: a.createdAt, reactionCounts: a.reactionCounts, reactionTotal: a.reactionTotal, maxed: maxedSql, total: TOTAL })
    .from(a).innerJoin(factsTable, eq(factsTable.id, a.factId))
    .where(where).orderBy(desc(a.id)).limit(w.limit).offset(w.offset);
  return group(rows, w, (r) => ({
    id: r.id, slug: r.slug!, imageUrl: aiImageUrl(r.slug!), factId: r.factId,
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts as ReactionCounts, reactionTotal: r.reactionTotal,
    // The "Maxed" indication wherever the AI Image is presented (Phase 17 plan 3, M7).
    maxed: r.maxed,
  }), () => db.select(COUNT).from(a).innerJoin(factsTable, eq(factsTable.id, a.factId)).where(where));
}

const EMPTY: SearchGroup<never> = { items: [], total: 0, next: null };

/**
 * The search: every type, or the one named, each its own page within the
 * window. A query with no words (blank, or only `#`) matches nothing rather
 * than everything. The viewer id only marks the viewer's own reactions on the
 * fact summaries; it never widens what is found.
 */
export async function globalSearch(q: string, opts: { types: readonly SearchType[]; limit: number; offset: number; viewerId?: string }) {
  const w = { limit: opts.limit, offset: opts.offset };
  const blank = !queryWords(q).length;
  const run = (t: SearchType): Promise<SearchGroup<unknown>> => {
    switch (t) {
      case "facts": return searchFacts(q, w, opts.viewerId);
      case "creators": return searchCreators(q, w);
      case "tags": return searchTags(q, w);
      case "overhypes": return searchOverhypes(q, w);
      case "ai-images": return searchAiImages(q, w);
    }
  };
  return Object.fromEntries(await Promise.all(opts.types.map(async (t) => [t, blank ? EMPTY : await run(t)] as const)));
}
