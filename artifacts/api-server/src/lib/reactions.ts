/**
 * @purpose The reaction row's one write path and its reads: sets, switches or clears a person's one reaction on a fact, meme, Overhype or comment, holding the target's row so no two writers on one target interleave, and derives the target's stored counts (and, on a fact, Wilson's up and down by Q8) from the reaction rows in the same transaction, and credits a first counted reaction to the fact's heat (lib/heat.ts); bulk-reads a viewer's reactions for list responses.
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

/**
 * Wilson score lower bound (95%) for `up` successes in `up + down` trials:
 * the all-time ranking's one definition (the Facts page's G.O.A.T, a fact's rank, related
 * facts). Up is any of the five counted reactions and down is 👎 (Q8).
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
  meme: "memes",
  overhype: "user_ai_images",
  comment: "comments",
};

function isReactionType(v: unknown): v is ReactionType {
  return typeof v === "string" && (REACTION_TYPES as readonly string[]).includes(v);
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

/**
 * Recompute and persist a target's stored counts from its reaction rows. It
 * holds the target first (a row lock is re-entrant within a transaction, so a
 * caller that already holds it pays nothing), and counts in a later statement.
 * A caller recounting several targets holds them all first, in
 * `lockReactionTargets`'s order. On a fact it also writes Wilson's inputs: up is the sum of
 * the five, down is 👎 (Q8). The 👎 count is stored for Wilson only.
 */
export async function refreshTargetCounts(tx: Tx, targetType: ReactionTargetType, targetId: number): Promise<{ counts: Required<ReactionCounts>; total: number }> {
  await lockReactionTarget(tx, targetType, targetId);
  const rows = await tx
    .select({ type: reactionsTable.reactionType, n: sql<number>`count(*)::int` })
    .from(reactionsTable)
    .where(and(eq(reactionsTable.targetType, targetType), eq(reactionsTable.targetId, targetId)))
    .groupBy(reactionsTable.reactionType);
  const counts = fullCounts(Object.fromEntries(rows.filter((r) => r.type !== "dislike").map((r) => [r.type, r.n])) as ReactionCounts);
  const total = sumCounts(counts);
  const dislikes = rows.find((r) => r.type === "dislike")?.n ?? 0;
  const table = sql.identifier(TARGET_TABLE[targetType]);
  const json = JSON.stringify(counts);
  if (targetType === "fact") {
    await tx.execute(sql`
      UPDATE facts SET reaction_counts = ${json}::jsonb, upvotes = ${total}, downvotes = ${dislikes},
             score = ${total - dislikes}, wilson_score = ${computeWilsonScore(total, dislikes)}
       WHERE id = ${targetId}`);
  } else {
    await tx.execute(sql`UPDATE ${table} SET reaction_counts = ${json}::jsonb, reaction_total = ${total} WHERE id = ${targetId}`);
  }
  return { counts, total };
}

export interface ReactionState {
  counts: Required<ReactionCounts>;
  total: number;
  viewerReaction: ReactionType | null;
}

/**
 * Set, switch or clear `userId`'s one reaction on a target. The target must
 * exist (the caller has already decided the person may view it); returns null
 * when it vanished meanwhile. Switching replaces the row, so a count moves
 * rather than adds; clearing deletes it. A first counted reaction on a fact,
 * meme or Overhype credits the fact's heat in the same transaction; a switch,
 * a clear and a re-reaction credit nothing more (one event per person per item).
 */
export async function setReaction(
  userId: string,
  targetType: ReactionTargetType,
  targetId: number,
  reaction: ReactionType | null,
): Promise<ReactionState | null> {
  return db.transaction(async (tx) => {
    // A first counted reaction to a fact, a meme or an Overhype heats the fact
    // (lib/heat.ts); a 👎 and a comment reaction heat nothing (Q11, Q12). The
    // heat lock and the fact's row are taken before the target's, the order
    // every holder of both keeps.
    const heated = reaction !== null && reaction !== "dislike" && targetType !== "comment";
    const factId = heated ? await factOfItem(tx, targetType, targetId) : null;
    if (factId !== null) await holdHeatFact(tx, factId);
    if (!(await lockReactionTarget(tx, targetType, targetId))) return null;
    if (reaction === null) {
      await tx.delete(reactionsTable).where(and(
        eq(reactionsTable.userId, userId),
        eq(reactionsTable.targetType, targetType),
        eq(reactionsTable.targetId, targetId),
      ));
    } else {
      await tx
        .insert(reactionsTable)
        .values({ userId, targetType, targetId, reactionType: reaction })
        .onConflictDoUpdate({
          target: [reactionsTable.userId, reactionsTable.targetType, reactionsTable.targetId],
          set: { reactionType: reaction, createdAt: new Date() },
        });
    }
    if (factId !== null) {
      await creditHeat(tx, { userId, factId, kind: "reaction", itemKind: targetType as HeatItemKind, itemId: targetId });
    }
    const { counts, total } = await refreshTargetCounts(tx, targetType, targetId);
    return { counts, total, viewerReaction: reaction };
  });
}

/**
 * Bulk lookup: the viewer's reaction on each of the given targets, for list
 * responses without N+1 queries.
 */
export async function getViewerReactions(
  userId: string | undefined,
  targetType: ReactionTargetType,
  targetIds: number[],
): Promise<Map<number, ReactionType>> {
  const map = new Map<number, ReactionType>();
  if (!userId || !targetIds.length) return map;
  const rows = await db
    .select({ targetId: reactionsTable.targetId, reactionType: reactionsTable.reactionType })
    .from(reactionsTable)
    .where(and(
      eq(reactionsTable.userId, userId),
      eq(reactionsTable.targetType, targetType),
      inArray(reactionsTable.targetId, targetIds),
    ));
  for (const r of rows) if (isReactionType(r.reactionType)) map.set(r.targetId, r.reactionType);
  return map;
}

/** The reaction fields every item response carries: the five counts, their total, and the viewer's own. The 👎 count is never among them. */
export function reactionFields(stored: ReactionCounts | null | undefined, viewerReaction: ReactionType | null | undefined) {
  const reactionCounts = fullCounts(stored);
  return {
    reactionCounts,
    reactionTotal: sumCounts(reactionCounts),
    viewerReaction: viewerReaction ?? null,
  };
}
