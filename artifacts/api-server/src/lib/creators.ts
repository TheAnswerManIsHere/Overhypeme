/**
 * @purpose The public creator page `/@handle` (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): which accounts have a page, the page's header (name, chosen pronouns, member since, counts, reactions received) and its three lists — public memes, public Overhypes, approved facts — newest first, a page at a time. Every list reads the privacy rule's `publiclyListable` and nothing else; an Overhype also needs its fact live, as the rule's per-row form says.
 * @subsystem studio
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { factsTable, memesTable, userAiImagesTable, type ReactionCounts } from "@workspace/db/schema";
import { ownerLeaving } from "./contentVisibility";
import { publiclyListable } from "./memeVisibility";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { profilePictureUrl } from "./profilePicture";

/**
 * An account has a shown page when it has a handle, is active, is not
 * suspended and is not being deleted. A purged account has no row. Anything
 * else answers not found, exactly as an unknown handle does.
 */
export function pageShown(): SQL {
  return and(
    isNotNull(usersTable.handle),
    eq(usersTable.isActive, true),
    isNull(usersTable.suspendedAt),
    sql`NOT ${ownerLeaving(usersTable.id)}`,
  )!;
}

/**
 * Handles for name links (account id → handle), only for accounts whose page
 * is shown, so a link never leads to "not found". Accounts with none are absent.
 */
export async function handlesFor(userIds: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: usersTable.id, handle: usersTable.handle }).from(usersTable).where(and(inArray(usersTable.id, ids), pageShown()));
  return new Map(rows.map((r) => [r.id, r.handle!]));
}

/** Whether an account's page is shown. */
export async function isPageShown(userId: string): Promise<boolean> {
  const [row] = await db.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.id, userId), pageShown())).limit(1);
  return !!row;
}

/** One account's link handle, or null. */
export async function handleFor(userId: string | null | undefined): Promise<string | null> {
  return (await handlesFor([userId])).get(userId ?? "") ?? null;
}

/** The public Overhypes of an account, as SQL over user_ai_images joined to facts. */
function overhypeListable(): SQL {
  return and(
    eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
    isNotNull(userAiImagesTable.permalinkSlug),
    publiclyListable(userAiImagesTable),
    eq(factsTable.isActive, true),
  )!;
}

/** An approved fact on the site, credited to its submitter. */
function factListable(): SQL {
  return eq(factsTable.isActive, true);
}

export interface CreatorHeader {
  userId: string;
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

export async function loadCreatorHeader(userId: string): Promise<CreatorHeader | null> {
  const [u] = await db
    .select({
      id: usersTable.id, handle: usersTable.handle, displayName: usersTable.displayName,
      profileImageUrl: usersTable.profileImageUrl, pronouns: usersTable.pronouns, createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(and(eq(usersTable.id, userId), pageShown()))
    .limit(1);
  if (!u) return null;
  const [m] = await db
    .select({ n: sql<number>`count(*)::int`, r: sql<number>`coalesce(sum(${memesTable.reactionTotal}), 0)::int` })
    .from(memesTable)
    .where(and(eq(memesTable.createdById, userId), publiclyListable(memesTable)));
  const [o] = await db
    .select({ n: sql<number>`count(*)::int`, r: sql<number>`coalesce(sum(${userAiImagesTable.reactionTotal}), 0)::int` })
    .from(userAiImagesTable)
    .innerJoin(factsTable, eq(factsTable.id, userAiImagesTable.factId))
    .where(and(eq(userAiImagesTable.userId, userId), overhypeListable()));
  // A fact's upvotes are the sum of its five counted reactions (0199); downvotes are the 👎.
  const [f] = await db
    .select({ n: sql<number>`count(*)::int`, r: sql<number>`coalesce(sum(${factsTable.upvotes}), 0)::int` })
    .from(factsTable)
    .where(and(eq(factsTable.submittedById, userId), factListable()));
  return {
    userId: u.id,
    handle: u.handle!,
    displayName: u.displayName,
    avatarUrl: profilePictureUrl(u.profileImageUrl),
    pronouns: u.pronouns,
    memberSince: u.createdAt.toISOString(),
    counts: { memes: m?.n ?? 0, overhypes: o?.n ?? 0, facts: f?.n ?? 0 },
    reactionsReceived: (m?.r ?? 0) + (o?.r ?? 0) + (f?.r ?? 0),
  };
}

export type CreatorListKind = "memes" | "overhypes" | "facts";
export const CREATOR_PAGE_SIZE = 24;

/**
 * A position in a newest-first list: the last id shown. Ids are serial, so id
 * order is creation order; a timestamp cursor would round Postgres's
 * microseconds to a JavaScript millisecond and skip rows.
 */
export function parseCursor(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^\d{1,12}$/.test(raw)) return null;
  return Number(raw);
}

export interface CreatorMemeItem {
  id: number; permalinkSlug: string; imageUrl: string; factId: number; aspectRatio: string;
  createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number;
}
export interface CreatorOverhypeItem {
  id: number; slug: string; imageUrl: string; factId: number; createdAt: string;
  reactionCounts: ReactionCounts; reactionTotal: number;
}
export interface CreatorFactItem {
  id: number; text: string; createdAt: string; reactionCounts: ReactionCounts; reactionTotal: number;
}

export type CreatorList =
  | { kind: "memes"; items: CreatorMemeItem[]; next: string | null }
  | { kind: "overhypes"; items: CreatorOverhypeItem[]; next: string | null }
  | { kind: "facts"; items: CreatorFactItem[]; next: string | null };

/** One page of one list, newest first; `next` is null when the list is exhausted. */
export async function listCreatorItems(userId: string, kind: CreatorListKind, cursor: number | null, limit = CREATOR_PAGE_SIZE): Promise<CreatorList> {
  const take = limit + 1;
  if (kind === "memes") {
    const rows = await db
      .select({
        id: memesTable.id, slug: memesTable.permalinkSlug, imageUrl: memesTable.imageUrl, factId: memesTable.factId,
        aspectRatio: memesTable.aspectRatio, createdAt: memesTable.createdAt, reactionCounts: memesTable.reactionCounts, reactionTotal: memesTable.reactionTotal,
      })
      .from(memesTable)
      .where(and(eq(memesTable.createdById, userId), publiclyListable(memesTable), cursor ? lt(memesTable.id, cursor) : undefined))
      .orderBy(desc(memesTable.id))
      .limit(take);
    const page = rows.slice(0, limit);
    return {
      kind,
      items: page.map((r) => ({
        id: r.id, permalinkSlug: r.slug, imageUrl: r.imageUrl, factId: r.factId, aspectRatio: r.aspectRatio ?? "landscape",
        createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts, reactionTotal: r.reactionTotal,
      })),
      next: rows.length > limit ? String(page[page.length - 1]!.id) : null,
    };
  }
  if (kind === "overhypes") {
    const a = userAiImagesTable;
    const rows = await db
      .select({ id: a.id, slug: a.permalinkSlug, factId: a.factId, createdAt: a.createdAt, reactionCounts: a.reactionCounts, reactionTotal: a.reactionTotal })
      .from(a)
      .innerJoin(factsTable, eq(factsTable.id, a.factId))
      .where(and(eq(a.userId, userId), overhypeListable(), cursor ? lt(a.id, cursor) : undefined))
      .orderBy(desc(a.id))
      .limit(take);
    const page = rows.slice(0, limit);
    return {
      kind,
      items: page.map((r) => ({
        id: r.id, slug: r.slug!, imageUrl: `/api/overhypes/${r.slug}/image`, factId: r.factId,
        createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts, reactionTotal: r.reactionTotal,
      })),
      next: rows.length > limit ? String(page[page.length - 1]!.id) : null,
    };
  }
  const rows = await db
    .select({ id: factsTable.id, text: factsTable.text, createdAt: factsTable.createdAt, reactionCounts: factsTable.reactionCounts, upvotes: factsTable.upvotes })
    .from(factsTable)
    .where(and(eq(factsTable.submittedById, userId), factListable(), cursor ? lt(factsTable.id, cursor) : undefined))
    .orderBy(desc(factsTable.id))
    .limit(take);
  const page = rows.slice(0, limit);
  return {
    kind,
    items: page.map((r) => ({ id: r.id, text: r.text, createdAt: r.createdAt.toISOString(), reactionCounts: r.reactionCounts, reactionTotal: r.upvotes })),
    next: rows.length > limit ? String(page[page.length - 1]!.id) : null,
  };
}
