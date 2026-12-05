/**
 * @purpose Global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4): one read that serves the nav's suggestions and the results page alike — given a query and optionally one type, the public matches and a total per type, paged within a type. Public-only for every caller, owners and admins included: it reads the existing listing rules (`factPublic`, `publiclyListable` with an Overhype's fact, `publicPageShown`) and adds none. Memes and Overhypes match their fact's words only, never a caption or a name (Q8 part 1); tags are the ones public facts carry.
 * @subsystem public-site
 */
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { factHashtagsTable, factsTable, hashtagsTable, memesTable, userAiImagesTable, type ReactionCounts } from "@workspace/db/schema";
import { queryWords } from "@workspace/api-zod";
import { publicPageShown } from "./contentVisibility";
import { publiclyListable } from "./memeVisibility";
import { factPublic } from "./reports/restrictions";
import { overhypeListable } from "./creators";
import { overhypeImageUrl } from "./overhypes";
import { profilePictureUrl } from "./profilePicture";
import { buildFactSummaries } from "./factSummaries";
import { COUNT, allTermsMatch, factFields, factWords, queryTerms } from "./textMatch";

export const SEARCH_TYPES = ["facts", "creators", "tags", "memes", "overhypes"] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** The most rows one type returns in one page, and the deepest offset a page may start at. */
export const MAX_SEARCH_LIMIT = 24;
export const MAX_SEARCH_OFFSET = 2000;

/** A word as a case-insensitive regular expression for "starts a word": its own metacharacters escaped, so it stays literal. */
function wordStart(word: string): string {
  return `(^|[^[:alnum:]])${word.replace(/[.^$*+?()[\]{}|\\]/g, "\\$&")}`;
}

/** `word%`, the word's own LIKE wildcards escaped. */
function likePrefix(word: string): string {
  return `${word.replace(/[\\%_]/g, "\\$&")}%`;
}

interface Window { limit: number; offset: number }

/** One type's page: its rows, how many match in all, and the offset of the next page (null at the end). */
export interface SearchGroup<T> { items: T[]; total: number; next: number | null }

function group<T>(rows: T[], total: number, w: Window): SearchGroup<T> {
  return { items: rows, total, next: w.offset + rows.length < total ? w.offset + rows.length : null };
}

const firstOr = (rows: { n: number }[]) => rows[0]?.n ?? 0;

// ── Facts: a match where every word starts a word first, then Wilson ──

async function searchFacts(q: string, w: Window, viewerId?: string) {
  const where = and(factPublic(), allTermsMatch(queryTerms(q), (p) => factFields(p)));
  const tagNames = sql`coalesce((SELECT string_agg(h.name, ' ') FROM fact_hashtags fh JOIN hashtags h ON h.id = fh.hashtag_id WHERE fh.fact_id = ${factsTable.id}), '')`;
  const words = queryWords(q);
  const startsEveryWord = words.length
    ? sql.join(words.map((x) => sql`((${factWords()} || ' ' || ${tagNames}) ~* ${wordStart(x)})`), sql` AND `)
    : sql`true`;
  const [rows, total] = await Promise.all([
    db.select().from(factsTable).where(where)
      .orderBy(sql`CASE WHEN ${startsEveryWord} THEN 0 ELSE 1 END`, desc(factsTable.wilsonScore), desc(factsTable.id))
      .limit(w.limit).offset(w.offset),
    db.select(COUNT).from(factsTable).where(where).then(firstOr),
  ]);
  return group(await buildFactSummaries(rows, viewerId), total, w);
}

// ── Creators: a handle starting with the first word first, then by handle ──

export interface SearchCreator { handle: string; displayName: string | null; avatarUrl: string | null }

async function searchCreators(q: string, w: Window): Promise<SearchGroup<SearchCreator>> {
  const where = and(publicPageShown(), allTermsMatch(queryTerms(q), (p) => [
    sql`${usersTable.handle} ILIKE ${p}`,
    sql`${usersTable.displayName} ILIKE ${p}`,
  ]));
  const first = queryWords(q)[0] ?? "";
  const [rows, total] = await Promise.all([
    db.select({ handle: usersTable.handle, displayName: usersTable.displayName, profileImageUrl: usersTable.profileImageUrl })
      .from(usersTable).where(where)
      .orderBy(sql`CASE WHEN ${usersTable.handle} ILIKE ${likePrefix(first)} THEN 0 ELSE 1 END`, asc(usersTable.handle), asc(usersTable.id))
      .limit(w.limit).offset(w.offset),
    db.select(COUNT).from(usersTable).where(where).then(firstOr),
  ]);
  return group(rows.map((r) => ({ handle: r.handle!, displayName: r.displayName, avatarUrl: profilePictureUrl(r.profileImageUrl) })), total, w);
}

// ── Tags: carried by a public fact; a name starting with the first word first, then public fact count ──

export interface SearchTag { name: string; factCount: number }

async function searchTags(q: string, w: Window): Promise<SearchGroup<SearchTag>> {
  const where = and(factPublic(), allTermsMatch(queryTerms(q), (p) => [sql`${hashtagsTable.name} ILIKE ${p}`]));
  const first = queryWords(q)[0] ?? "";
  const factCount = sql<number>`count(distinct ${factsTable.id})::int`;
  const base = () => db.select({ id: hashtagsTable.id, name: hashtagsTable.name, factCount })
    .from(hashtagsTable)
    .innerJoin(factHashtagsTable, eq(factHashtagsTable.hashtagId, hashtagsTable.id))
    .innerJoin(factsTable, eq(factsTable.id, factHashtagsTable.factId))
    .where(where)
    .groupBy(hashtagsTable.id, hashtagsTable.name);
  const [rows, total] = await Promise.all([
    base()
      .orderBy(sql`CASE WHEN ${hashtagsTable.name} ILIKE ${likePrefix(first)} THEN 0 ELSE 1 END`, desc(factCount), asc(hashtagsTable.id))
      .limit(w.limit).offset(w.offset),
    db.select(COUNT).from(base().as("t")).then(firstOr),
  ]);
  return group(rows.map((r) => ({ name: r.name, factCount: r.factCount })), total, w);
}

// ── Memes and Overhypes: their fact's words only, newest first ──

export interface SearchMeme { id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number }
export interface SearchOverhype { id: number; slug: string; imageUrl: string; factId: number; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number }

async function searchMemes(q: string, w: Window): Promise<SearchGroup<SearchMeme>> {
  // The meme's fact words, by its fact id: never its saved caption, which carries the name (Q8 part 1).
  const filter = allTermsMatch(queryTerms(q), (p) => [sql`EXISTS (SELECT 1 FROM facts cf WHERE cf.id = ${memesTable.factId} AND ${factWords(sql`cf.text`)} ILIKE ${p})`]);
  const where = and(publiclyListable(memesTable), filter);
  const [rows, total] = await Promise.all([
    db.select().from(memesTable).where(where).orderBy(desc(memesTable.id)).limit(w.limit).offset(w.offset),
    db.select(COUNT).from(memesTable).where(where).then(firstOr),
  ]);
  return group(rows.map((r) => ({
    id: r.id, permalinkSlug: r.permalinkSlug, imageUrl: r.imageUrl, factId: r.factId, aspectRatio: r.aspectRatio ?? "landscape",
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts as ReactionCounts, reactionTotal: r.reactionTotal,
  })), total, w);
}

async function searchOverhypes(q: string, w: Window): Promise<SearchGroup<SearchOverhype>> {
  const a = userAiImagesTable;
  // The fact is joined, so its words are read from the row; never the subject's name (Q8 part 1).
  const where = and(overhypeListable(), allTermsMatch(queryTerms(q), (p) => [sql`${factWords(factsTable.text)} ILIKE ${p}`]));
  const [rows, total] = await Promise.all([
    db.select({ id: a.id, slug: a.permalinkSlug, factId: a.factId, createdAt: a.createdAt, reactionCounts: a.reactionCounts, reactionTotal: a.reactionTotal })
      .from(a).innerJoin(factsTable, eq(factsTable.id, a.factId))
      .where(where).orderBy(desc(a.id)).limit(w.limit).offset(w.offset),
    db.select(COUNT).from(a).innerJoin(factsTable, eq(factsTable.id, a.factId)).where(where).then(firstOr),
  ]);
  return group(rows.map((r) => ({
    id: r.id, slug: r.slug!, imageUrl: overhypeImageUrl(r.slug!), factId: r.factId,
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts as ReactionCounts, reactionTotal: r.reactionTotal,
  })), total, w);
}

export type SearchGroups = Partial<{
  facts: SearchGroup<Awaited<ReturnType<typeof buildFactSummaries>>[number]>;
  creators: SearchGroup<SearchCreator>;
  tags: SearchGroup<SearchTag>;
  memes: SearchGroup<SearchMeme>;
  overhypes: SearchGroup<SearchOverhype>;
}>;

/**
 * The search: every type, or the one named, each its own page within the
 * window. A query with no words (blank, or only `#`) matches nothing rather
 * than everything. The viewer id only marks the viewer's own reactions on the
 * fact summaries; it never widens what is found.
 */
export async function globalSearch(q: string, opts: { types: readonly SearchType[]; limit: number; offset: number; viewerId?: string }): Promise<SearchGroups> {
  const out: SearchGroups = {};
  if (!queryWords(q).length) {
    for (const t of opts.types) (out as Record<string, SearchGroup<never>>)[t] = { items: [], total: 0, next: null };
    return out;
  }
  const w = { limit: opts.limit, offset: opts.offset };
  const run: Record<SearchType, () => Promise<unknown>> = {
    facts: () => searchFacts(q, w, opts.viewerId),
    creators: () => searchCreators(q, w),
    tags: () => searchTags(q, w),
    memes: () => searchMemes(q, w),
    overhypes: () => searchOverhypes(q, w),
  };
  const results = await Promise.all(opts.types.map((t) => run[t]()));
  opts.types.forEach((t, i) => { (out as Record<string, unknown>)[t] = results[i]; });
  return out;
}
