/**
 * @purpose The public creator page `/@handle` (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): the handle a name links to, the page's header (name, chosen pronouns, member since, counts, reactions received) and its three lists — public Overhypes, public AI Images, approved facts — newest first, a page at a time. Every list reads the privacy rule's `publiclyListable` and nothing else; an AI Image also needs its fact public, and a fact must be live and not restricted by a report (`factPublic`), as the rule's per-row form says.
 * @subsystem studio
 */
import { overhypeMadeWithAi } from "./madeWithAi";
import { and, desc, eq, isNotNull, isNull, lt, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { factsTable, overhypesTable, userAiImagesTable, type ReactionCounts } from "@workspace/db/schema";
import { legendaryMarkOf, publicPageShown } from "./contentVisibility";
import { publiclyListable } from "./overhypeVisibility";
import { factPublic } from "./reports/restrictions";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { COUNT, allTermsMatch, factMatches, factWords, matchCount, queryTerms } from "./textMatch";
import { aiImageUrl } from "./aiImages";
import { maxedSql } from "./enlargements/files";
import { profilePictureUrl } from "./profilePicture";
import { overhypeDisplayUrl } from "./pictureCopies/overhypeFile";

/** The public AI Images, as SQL over user_ai_images joined to facts: not one already made into an Overhype, which stands in its place (plan PLAN_ONE_BUILDER.md, PI-10). */
export function aiImageListable(): SQL {
  return and(
    eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
    isNotNull(userAiImagesTable.permalinkSlug),
    isNull(userAiImagesTable.usedInOverhypeAt),
    publiclyListable(userAiImagesTable),
    factPublic(),
  )!;
}

export interface CreatorHeader {
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** Only when the member chose a set; null otherwise. */
  pronouns: string | null;
  memberSince: string;
  counts: { overhypes: number; "ai-images": number; facts: number };
  /** The five counted reactions on everything listed; the 👎 never leaves the server. */
  reactionsReceived: number;
  /** The Legendary mark beside the name (Phase 17, increment 5). */
  legendary: boolean;
}

const tally = (sum: SQL) => ({ n: sql<number>`count(*)::int`, r: sql<number>`coalesce(sum(${sum}), 0)::int` });

/** The page's header, or null when the account's page is not shown. */
export async function loadCreatorHeader(userId: string): Promise<CreatorHeader | null> {
  const [[u], [m], [o], [f]] = await Promise.all([
    db.select({
      handle: usersTable.handle, displayName: usersTable.displayName, profileImageUrl: usersTable.profileImageUrl,
      pronouns: usersTable.pronouns, createdAt: usersTable.createdAt, legendary: legendaryMarkOf(),
    }).from(usersTable).where(and(eq(usersTable.id, userId), publicPageShown())),
    db.select(tally(sql`${overhypesTable.reactionTotal}`)).from(overhypesTable)
      .where(and(eq(overhypesTable.createdById, userId), publiclyListable(overhypesTable))),
    db.select(tally(sql`${userAiImagesTable.reactionTotal}`)).from(userAiImagesTable)
      .innerJoin(factsTable, eq(factsTable.id, userAiImagesTable.factId))
      .where(and(eq(userAiImagesTable.userId, userId), aiImageListable())),
    // Reactions received count emotions, as everywhere they are shown: the sum
    // of a fact's five counts. Its upvotes count people (Issue #1625).
    db.select(tally(sql`(SELECT coalesce(sum(v::int), 0) FROM jsonb_each_text(${factsTable.reactionCounts}) AS c(k, v))`)).from(factsTable)
      .where(and(eq(factsTable.submittedById, userId), factPublic())),
  ]);
  if (!u) return null;
  return {
    handle: u.handle!,
    displayName: u.displayName,
    avatarUrl: profilePictureUrl(u.profileImageUrl),
    pronouns: u.pronouns,
    memberSince: u.createdAt.toISOString(),
    counts: { overhypes: m!.n, "ai-images": o!.n, facts: f!.n },
    reactionsReceived: m!.r + o!.r + f!.r,
    legendary: u.legendary,
  };
}

const PAGE_SIZE = 24;

/**
 * A position in a newest-first list: the last id shown. Ids are serial, so id
 * order is creation order; a timestamp cursor would round Postgres's
 * microseconds to a JavaScript millisecond and skip rows.
 */
export function parseCursor(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,12}$/.test(raw)) return null;
  return Number(raw);
}

/** One page from a newest-first query fetched one row long: the page, and the cursor for the next, null at the end. */
function page<T extends { id: number }, U>(rows: T[], map: (r: T) => U): { items: U[]; next: string | null } {
  const shown = rows.slice(0, PAGE_SIZE);
  return { items: shown.map(map), next: rows.length > PAGE_SIZE ? String(shown[shown.length - 1]!.id) : null };
}

// ── The filter (plan PLAN_SEARCH_AND_FILTER.md §2–3) ─────────────────
//
// A public surface: an Overhype or an AI Image matches on its fact's words only,
// never on the name of whoever it is about (David, Q8 part 1); a fact on its
// words and its tags. The filter only narrows each list's own rule above, and
// a filtered first page also says how many items match.

/** An Overhype's or an AI Image's fact words, by the row's fact id. */
function factWordsOf(factId: AnyColumn, q: string | undefined): SQL | undefined {
  return allTermsMatch(queryTerms(q), (p) => [sql`EXISTS (SELECT 1 FROM facts cf WHERE cf.id = ${factId} AND ${factWords(sql`cf.text`)} ILIKE ${p})`]);
}

export async function listCreatorOverhypes(userId: string, cursor: number | null, q?: string) {
  const filter = factWordsOf(overhypesTable.factId, q);
  const scope = and(eq(overhypesTable.createdById, userId), publiclyListable(overhypesTable), filter);
  const [rows, matches] = await Promise.all([
    db.select().from(overhypesTable)
      .where(and(scope, cursor ? lt(overhypesTable.id, cursor) : undefined))
      .orderBy(desc(overhypesTable.id)).limit(PAGE_SIZE + 1),
    matchCount(filter, cursor, () => db.select(COUNT).from(overhypesTable).where(scope)),
  ]);
  return { ...page(rows, (r) => ({
    id: r.id, permalinkSlug: r.permalinkSlug, imageUrl: overhypeDisplayUrl(r), factId: r.factId, aspectRatio: r.aspectRatio ?? "landscape",
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts as ReactionCounts, reactionTotal: r.reactionTotal,
    madeWithAi: overhypeMadeWithAi(r.imageSource),
  })), matches };
}

export async function listCreatorAiImages(userId: string, cursor: number | null, q?: string) {
  const a = userAiImagesTable;
  // The fact is joined here, so its words are read from the row itself.
  const filter = allTermsMatch(queryTerms(q), (p) => [sql`${factWords(factsTable.text)} ILIKE ${p}`]);
  const scope = and(eq(a.userId, userId), aiImageListable(), filter);
  const [rows, matches] = await Promise.all([
    db
      .select({ id: a.id, slug: a.permalinkSlug, factId: a.factId, createdAt: a.createdAt, reactionCounts: a.reactionCounts, reactionTotal: a.reactionTotal, maxed: maxedSql })
      .from(a)
      .innerJoin(factsTable, eq(factsTable.id, a.factId))
      .where(and(scope, cursor ? lt(a.id, cursor) : undefined))
      .orderBy(desc(a.id)).limit(PAGE_SIZE + 1),
    matchCount(filter, cursor, () => db.select(COUNT).from(a).innerJoin(factsTable, eq(factsTable.id, a.factId)).where(scope)),
  ]);
  return { ...page(rows, (r) => ({
    id: r.id, slug: r.slug!, imageUrl: aiImageUrl(r.slug!), factId: r.factId,
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts, reactionTotal: r.reactionTotal,
    // The "Maxed" indication wherever the AI Image is presented (Phase 17 plan 3, M7).
    maxed: r.maxed,
  })), matches };
}

/** Approved facts anyone may read (live and not restricted by a report), credited to their submitter: whole rows, for the fact summaries every fact list sends. */
export async function listCreatorFacts(userId: string, cursor: number | null, q?: string) {
  const filter = factMatches(q);
  const scope = and(eq(factsTable.submittedById, userId), factPublic(), filter);
  const [rows, matches] = await Promise.all([
    db.select().from(factsTable)
      .where(and(scope, cursor ? lt(factsTable.id, cursor) : undefined))
      .orderBy(desc(factsTable.id)).limit(PAGE_SIZE + 1),
    matchCount(filter, cursor, () => db.select(COUNT).from(factsTable).where(scope)),
  ]);
  return { ...page(rows, (r) => r), matches };
}
