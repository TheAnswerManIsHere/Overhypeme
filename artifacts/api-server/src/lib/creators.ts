/**
 * @purpose The public creator page `/@handle` (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): the handle a name links to, the page's header (name, chosen pronouns, member since, counts, reactions received) and its three lists — public memes, public Overhypes, approved facts — newest first, a page at a time. Every list reads the privacy rule's `publiclyListable` and nothing else; an Overhype also needs its fact public, and a fact must be live and not restricted by a report (`factPublic`), as the rule's per-row form says.
 * @subsystem studio
 */
import { and, desc, eq, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { factsTable, memesTable, userAiImagesTable, type ReactionCounts } from "@workspace/db/schema";
import { publicPageShown } from "./contentVisibility";
import { publiclyListable } from "./memeVisibility";
import { factPublic } from "./reports/restrictions";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { overhypeImageUrl } from "./overhypes";
import { profilePictureUrl } from "./profilePicture";

/** The public Overhypes, as SQL over user_ai_images joined to facts. */
function overhypeListable(): SQL {
  return and(
    eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
    isNotNull(userAiImagesTable.permalinkSlug),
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
  counts: { memes: number; overhypes: number; facts: number };
  /** The five counted reactions on everything listed; the 👎 never leaves the server. */
  reactionsReceived: number;
}

const tally = (sum: SQL) => ({ n: sql<number>`count(*)::int`, r: sql<number>`coalesce(sum(${sum}), 0)::int` });

/** The page's header, or null when the account's page is not shown. */
export async function loadCreatorHeader(userId: string): Promise<CreatorHeader | null> {
  const [[u], [m], [o], [f]] = await Promise.all([
    db.select({
      handle: usersTable.handle, displayName: usersTable.displayName, profileImageUrl: usersTable.profileImageUrl,
      pronouns: usersTable.pronouns, createdAt: usersTable.createdAt,
    }).from(usersTable).where(and(eq(usersTable.id, userId), publicPageShown())),
    db.select(tally(sql`${memesTable.reactionTotal}`)).from(memesTable)
      .where(and(eq(memesTable.createdById, userId), publiclyListable(memesTable))),
    db.select(tally(sql`${userAiImagesTable.reactionTotal}`)).from(userAiImagesTable)
      .innerJoin(factsTable, eq(factsTable.id, userAiImagesTable.factId))
      .where(and(eq(userAiImagesTable.userId, userId), overhypeListable())),
    // A fact's upvotes are the sum of its five counted reactions (0199); downvotes are the 👎.
    db.select(tally(sql`${factsTable.upvotes}`)).from(factsTable)
      .where(and(eq(factsTable.submittedById, userId), factPublic())),
  ]);
  if (!u) return null;
  return {
    handle: u.handle!,
    displayName: u.displayName,
    avatarUrl: profilePictureUrl(u.profileImageUrl),
    pronouns: u.pronouns,
    memberSince: u.createdAt.toISOString(),
    counts: { memes: m!.n, overhypes: o!.n, facts: f!.n },
    reactionsReceived: m!.r + o!.r + f!.r,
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

export async function listCreatorMemes(userId: string, cursor: number | null) {
  const rows = await db.select().from(memesTable)
    .where(and(eq(memesTable.createdById, userId), publiclyListable(memesTable), cursor ? lt(memesTable.id, cursor) : undefined))
    .orderBy(desc(memesTable.id)).limit(PAGE_SIZE + 1);
  return page(rows, (r) => ({
    id: r.id, permalinkSlug: r.permalinkSlug, imageUrl: r.imageUrl, factId: r.factId, aspectRatio: r.aspectRatio ?? "landscape",
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts as ReactionCounts, reactionTotal: r.reactionTotal,
  }));
}

export async function listCreatorOverhypes(userId: string, cursor: number | null) {
  const a = userAiImagesTable;
  const rows = await db
    .select({ id: a.id, slug: a.permalinkSlug, factId: a.factId, createdAt: a.createdAt, reactionCounts: a.reactionCounts, reactionTotal: a.reactionTotal })
    .from(a)
    .innerJoin(factsTable, eq(factsTable.id, a.factId))
    .where(and(eq(a.userId, userId), overhypeListable(), cursor ? lt(a.id, cursor) : undefined))
    .orderBy(desc(a.id)).limit(PAGE_SIZE + 1);
  return page(rows, (r) => ({
    id: r.id, slug: r.slug!, imageUrl: overhypeImageUrl(r.slug!), factId: r.factId,
    createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts, reactionTotal: r.reactionTotal,
  }));
}

/** Approved facts anyone may read (live and not restricted by a report), credited to their submitter: whole rows, for the fact summaries every fact list sends. */
export async function listCreatorFacts(userId: string, cursor: number | null) {
  const rows = await db.select().from(factsTable)
    .where(and(eq(factsTable.submittedById, userId), factPublic(), cursor ? lt(factsTable.id, cursor) : undefined))
    .orderBy(desc(factsTable.id)).limit(PAGE_SIZE + 1);
  return page(rows, (r) => r);
}
