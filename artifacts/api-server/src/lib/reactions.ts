/**
 * @purpose The reaction row's one write path and its reads: turns one reaction on or off in a person's set on a fact, Overhype, AI Image or comment (any of the five together, 👎 alone; Issue #1625), holding the target's row so no two writers on one target interleave, and derives the target's stored numbers from the rows in the same transaction — each emoji's count and their sum (what is shown), and the people holding any of the five (what ranks: Wilson's up on a fact, the top sort's key on an Overhype or comment) — and credits a counted reaction to the fact's heat once per person per item (lib/heat.ts); bulk-reads a viewer's sets for list responses.
 * @subsystem community
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  reactionsTable,
  COUNTED_REACTIONS,
  REACTION_TYPES,
  type ReactionCounts,
  type ReactionTargetType,
  type ReactionType,
  type HeatItemKind,
} from "@workspace/db/schema";
import { creditHeat, factOfItem, holdHeatFact } from "./heat";
import { recordReaction } from "./activity";

/**
 * Wilson score lower bound (95%) for `up` successes in `up + down` trials:
 * the all-time ranking's one definition (the Facts page's G.O.A.T, a fact's rank, related
 * facts). Up is a person holding any of the five counted reactions and down a
 * person holding 👎 (Q8 of Phase 6; a person counts once since #1625).
 */
export function computeWilsonScore(upvotes: number, downvotes: number): number {
  const n = upvotes + downvotes;
  if (n === 0) return 0;
  const z = 1.96;
  const pHat = upvotes / n;
  const numerator = pHat + (z * z) / (2 * n) - z * Math.sqrt((pHat * (1 - pHat)) / n + (z * z) / (4 * n * n));
  const denominator = 1 + (z * z) / n;
  return numerator / denominator;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const TARGET_TABLE: Record<ReactionTargetType, string> = {
  fact: "facts",
  overhype: "overhypes",
  ai_image: "user_ai_images",
  comment: "comments",
};

function isReactionType(v: unknown): v is ReactionType {
  return typeof v === "string" && (REACTION_TYPES as readonly string[]).includes(v);
}

/** A stored set, as the six in the row's order; anything else is dropped. */
export function normalizeSet(stored: readonly unknown[] | null | undefined): ReactionType[] {
  const held = new Set((stored ?? []).filter(isReactionType));
  return REACTION_TYPES.filter((r) => held.has(r));
}

/**
 * The set after turning `reaction` on or off (Q8, Q9 of #1625): any of the
 * five may be held together; turning on 👎 leaves only 👎, and turning on any
 * of the five removes 👎. Repeating a request changes nothing.
 */
export function nextSet(current: readonly ReactionType[], reaction: ReactionType, on: boolean): ReactionType[] {
  if (!on) return current.filter((r) => r !== reaction);
  if (reaction === "dislike") return ["dislike"];
  return normalizeSet([...current.filter((r) => r !== "dislike"), reaction]);
}

/**
 * Hold the target's row until the transaction ends. Every writer to a
 * target's reactions and every recount of it takes this first, so a reaction
 * change and its recount cannot interleave with another on the same target:
 * the count is read by a later statement, which under READ COMMITTED sees
 * whatever the previous holder committed. Held FOR NO KEY UPDATE, the
 * repository's rule for rows others refer to (lib/reviewLocks.ts): it
 * serialises reaction writers and does not block, or deadlock with, a
 * foreign-key insert referring to the target. Returns false when the target
 * row does not exist.
 */
export async function lockReactionTarget(tx: Tx, targetType: ReactionTargetType, targetId: number): Promise<boolean> {
  const rows = await tx.execute(sql`SELECT 1 FROM ${sql.identifier(TARGET_TABLE[targetType])} WHERE id = ${targetId} FOR NO KEY UPDATE`);
  return rows.rows.length > 0;
}

/** Hold several targets, in one fixed order, so two multi-target holders cannot deadlock. */
export async function lockReactionTargets(tx: Tx, targets: { type: ReactionTargetType; id: number }[]): Promise<void> {
  const sorted = [...targets].sort((a, b) => (a.type === b.type ? a.id - b.id : a.type < b.type ? -1 : 1));
  for (const t of sorted) await lockReactionTarget(tx, t.type, t.id);
}

/** The sum of the five counted reactions: a target's reaction total. */
export const sumCounts = (c: Required<ReactionCounts>): number => COUNTED_REACTIONS.reduce((s, k) => s + c[k], 0);

/** The counts a target shows, as stored: the five, each present. */
export function fullCounts(stored: ReactionCounts | null | undefined): Required<ReactionCounts> {
  const out = {} as Required<ReactionCounts>;
  for (const k of COUNTED_REACTIONS) out[k] = Math.max(0, Number(stored?.[k] ?? 0));
  return out;
}

const COUNTED_ARRAY = sql.raw(`ARRAY[${COUNTED_REACTIONS.map((r) => `'${r}'`).join(", ")}]::varchar(16)[]`);

/** A reaction row whose set holds any of the five counted reactions: the person "liked" the item. */
export const holdsCounted = () => sql<boolean>`${reactionsTable.reactionTypes} && ${COUNTED_ARRAY}`;

/**
 * Recompute and persist a target's stored numbers from its reaction rows. It
 * holds the target first (a row lock is re-entrant within a transaction, so a
 * caller that already holds it pays nothing), and counts in a later statement.
 * A caller recounting several targets holds them all first, in
 * `lockReactionTargets`'s order. A row is one person (a departed member's
 * nameless row included), counted once for each reaction in its set:
 *   - each emoji's count and their sum, the total, are what is shown;
 *   - the people holding any of the five are what ranks: a fact's upvotes
 *     (Wilson's up), an Overhype's or comment's reaction_people (its top sort);
 *   - the people holding 👎 are a fact's downvotes, stored for Wilson only.
 * Migration 0223 applies the same definition.
 */
export async function refreshTargetCounts(tx: Tx, targetType: ReactionTargetType, targetId: number): Promise<{ counts: Required<ReactionCounts>; total: number }> {
  await lockReactionTarget(tx, targetType, targetId);
  const rows = await tx.select({ types: reactionsTable.reactionTypes }).from(reactionsTable)
    .where(and(eq(reactionsTable.targetType, targetType), eq(reactionsTable.targetId, targetId)));
  const counts = fullCounts(null);
  let up = 0, down = 0;
  for (const { types } of rows) {
    const set = normalizeSet(types);
    for (const r of set) if (r !== "dislike") counts[r]++;
    if (set.some((r) => r !== "dislike")) up++;
    if (set.includes("dislike")) down++;
  }
  const total = sumCounts(counts);
  const json = JSON.stringify(counts);
  if (targetType === "fact") {
    await tx.execute(sql`
      UPDATE facts SET reaction_counts = ${json}::jsonb, upvotes = ${up}, downvotes = ${down},
             score = ${up - down}, wilson_score = ${computeWilsonScore(up, down)}
       WHERE id = ${targetId}`);
  } else {
    // An AI Image is not ranked, so it stores no people count.
    const people = targetType === "ai_image" ? sql`` : sql`, reaction_people = ${up}`;
    await tx.execute(sql`UPDATE ${sql.identifier(TARGET_TABLE[targetType])} SET reaction_counts = ${json}::jsonb, reaction_total = ${total}${people} WHERE id = ${targetId}`);
  }
  return { counts, total };
}

export interface ReactionState {
  counts: Required<ReactionCounts>;
  total: number;
  viewerReactions: ReactionType[];
}

/**
 * Turn one reaction on or off in `userId`'s set on a target (`nextSet`). The
 * target must exist (the caller has already decided the person may view it);
 * returns null when it vanished meanwhile. The row is the person, so it keeps
 * its id while its set changes (the Liked list's place) and is deleted when
 * the set empties. Turning on a counted reaction on a fact, Overhype or AI Image
 * credits the fact's heat in the same transaction; heat_events' unique index
 * keeps that to one credit per person per item, whatever else they turn on.
 * Returns the person's whole resulting set, so any write corrects a stale client.
 */
export async function toggleReaction(
  userId: string,
  targetType: ReactionTargetType,
  targetId: number,
  reaction: ReactionType,
  on: boolean,
  /**
   * The item's owner and its address, to tell them in this transaction (Phase 17 plan 1, increment 6; Q59: 1):
   * only for a fact, an Overhype or an AI Image someone else owns, and only when a counted reaction is added.
   */
  notify?: { ownerId: string | null; href: string },
): Promise<ReactionState | null> {
  return db.transaction(async (tx) => {
    // A counted reaction to a fact, an Overhype or an AI Image heats the fact
    // (lib/heat.ts); a 👎 and a comment reaction heat nothing (Q11, Q12). The
    // heat lock and the fact's row are taken before the target's, the order
    // every holder of both keeps.
    const heated = on && reaction !== "dislike" && targetType !== "comment";
    const factId = heated ? await factOfItem(tx, targetType, targetId) : null;
    if (factId !== null) await holdHeatFact(tx, factId);
    if (!(await lockReactionTarget(tx, targetType, targetId))) return null;
    const mine = and(
      eq(reactionsTable.userId, userId),
      eq(reactionsTable.targetType, targetType),
      eq(reactionsTable.targetId, targetId),
    );
    const [row] = await tx.select({ types: reactionsTable.reactionTypes }).from(reactionsTable).where(mine).limit(1);
    const next = nextSet(normalizeSet(row?.types), reaction, on);
    if (next.length === 0) {
      if (row) await tx.delete(reactionsTable).where(mine);
    } else if (row) {
      await tx.update(reactionsTable).set({ reactionTypes: next }).where(mine);
    } else {
      await tx.insert(reactionsTable).values({ userId, targetType, targetId, reactionTypes: next });
    }
    if (factId !== null) {
      await creditHeat(tx, { userId, factId, kind: "reaction", itemKind: targetType as HeatItemKind, itemId: targetId });
    }
    // A counted emotion this person did not already hold (👎 is uncounted and never told).
    const added = on && reaction !== "dislike" && !normalizeSet(row?.types).includes(reaction);
    if (added && targetType !== "comment" && notify?.ownerId && notify.ownerId !== userId) {
      await recordReaction(tx, { ownerId: notify.ownerId, reactorId: userId, item: { kind: targetType, id: targetId, href: notify.href } });
    }
    const { counts, total } = await refreshTargetCounts(tx, targetType, targetId);
    return { counts, total, viewerReactions: next };
  });
}

/**
 * Bulk lookup: the viewer's set on each of the given targets, for list
 * responses without N+1 queries. A target they hold nothing on is absent.
 */
export async function getViewerReactions(
  userId: string | undefined,
  targetType: ReactionTargetType,
  targetIds: number[],
): Promise<Map<number, ReactionType[]>> {
  const map = new Map<number, ReactionType[]>();
  if (!userId || !targetIds.length) return map;
  const rows = await db
    .select({ targetId: reactionsTable.targetId, types: reactionsTable.reactionTypes })
    .from(reactionsTable)
    .where(and(
      eq(reactionsTable.userId, userId),
      eq(reactionsTable.targetType, targetType),
      inArray(reactionsTable.targetId, targetIds),
    ));
  for (const r of rows) {
    const set = normalizeSet(r.types);
    if (set.length) map.set(r.targetId, set);
  }
  return map;
}

/**
 * Whether the viewer owns an item, the one ownership rule for reactions (Phase
 * 17, increment 3; F53, Q57: 1): nobody reacts to their own fact, Overhype,
 * AI Image or comment. The owner is the fact's submitter, the Overhype's maker, the
 * AI Image's owner, the comment's author; a fact with no submitter, and a
 * departed member's item, have no owner, and a signed-out viewer owns nothing.
 * The write route refuses by it and every item response reports it, so the row
 * shows counts only exactly where a write would be refused.
 */
export function ownsItem(ownerId: string | null | undefined, viewerId: string | null | undefined): boolean {
  return !!ownerId && !!viewerId && ownerId === viewerId;
}

/**
 * The reaction fields every item response carries: the five counts, their
 * total, the viewer's own set, and whether the viewer owns the item (`ownsItem`),
 * in which case the row shows counts only. The 👎 count is never among them.
 */
export function reactionFields(stored: ReactionCounts | null | undefined, viewerReactions: readonly ReactionType[] | null | undefined, viewerOwns: boolean) {
  const reactionCounts = fullCounts(stored);
  return {
    reactionCounts,
    reactionTotal: sumCounts(reactionCounts),
    viewerReactions: [...(viewerReactions ?? [])],
    viewerOwns,
  };
}
