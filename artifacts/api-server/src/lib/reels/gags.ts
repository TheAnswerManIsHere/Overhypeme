/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): a fact's video gags, at most three at a time, saved as an admin directs them. A save names the version it started from, so an older window can never write over newer words.
 * @subsystem visual-pipeline
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, pendingReviewsTable, reelGagsTable, reelTakesTable } from "@workspace/db/schema";
import { REEL_GAGS_MAX, emptyReelDirection, type ReelDirection, type ReelGagView, type ReelStar, type ReelTakeStatus } from "@workspace/api-zod/reelDirection";
import type { ReelFinish } from "@workspace/api-zod/reelVoice";
import { approvedFact } from "../factAttention";
import { ReelRefused } from "./takes";

const columns = {
  id: reelGagsTable.id, factId: reelGagsTable.factId, star: reelGagsTable.star, direction: reelGagsTable.direction, version: reelGagsTable.version,
  chosenTakeId: reelGagsTable.chosenTakeId, finish: reelGagsTable.finish, removedAt: reelGagsTable.removedAt,
  takes: sql<number>`(SELECT count(*)::int FROM ${reelTakesTable} t WHERE t.gag_id = "reel_gags"."id")`,
  latest: sql<ReelTakeStatus | null>`(SELECT t.status FROM ${reelTakesTable} t WHERE t.gag_id = "reel_gags"."id" ORDER BY t.id DESC LIMIT 1)`,
};
type Row = Awaited<ReturnType<typeof rowsOf>>[number];
const rowsOf = (where: ReturnType<typeof eq>) => db.select(columns).from(reelGagsTable).where(where).orderBy(asc(reelGagsTable.id));

const view = ({ factId: _fact, removedAt, star, direction, finish, ...r }: Row): ReelGagView =>
  ({ ...r, star: star as ReelStar, direction: direction as ReelDirection, finish: finish as ReelFinish | null, removed: removedAt != null });

export const listGags = async (factId: number): Promise<ReelGagView[]> => (await rowsOf(eq(reelGagsTable.factId, factId))).map(view);

/** One video gag with the fact it belongs to, or null. */
export async function readGag(id: number): Promise<{ factId: number; gag: ReelGagView } | null> {
  const [row] = await rowsOf(eq(reelGagsTable.id, id));
  return row ? { factId: row.factId, gag: view(row) } : null;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Holds the fact, so two presses at once cannot both take the last place; refuses when the places are full. */
async function takePlace(tx: Tx, factId: number): Promise<boolean> {
  const [fact] = await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, factId)).for("update");
  if (!fact) return false;
  const live = await tx.select({ id: reelGagsTable.id }).from(reelGagsTable).where(and(eq(reelGagsTable.factId, factId), isNull(reelGagsTable.removedAt)));
  if (live.length >= REEL_GAGS_MAX) throw new ReelRefused(`A fact can have ${REEL_GAGS_MAX} video gags. Remove one first.`);
  return true;
}

/** Add an empty video gag. Null when the fact is gone. */
export async function addGag(factId: number): Promise<ReelGagView | null> {
  const id = await db.transaction(async (tx) => {
    if (!(await takePlace(tx, factId))) return null;
    const [made] = await tx.insert(reelGagsTable).values({ factId, direction: emptyReelDirection() }).returning({ id: reelGagsTable.id });
    return made!.id;
  });
  return id === null ? null : (await readGag(id))!.gag;
}

/** Save the words. `conflict` when another window saved different ones first; the answer holds those. */
export async function saveGag(id: number, from: number, star: ReelStar, direction: ReelDirection): Promise<{ gag: ReelGagView; conflict: boolean } | null> {
  const [saved] = await db.update(reelGagsTable).set({ star, direction, version: from + 1, updatedAt: new Date() })
    .where(and(eq(reelGagsTable.id, id), eq(reelGagsTable.version, from))).returning({ id: reelGagsTable.id });
  const now = await readGag(id);
  if (!now) return null;
  if (saved) return { gag: now.gag, conflict: false };
  // The same words are already there: an earlier save whose answer was lost.
  const [same] = await db.select({ id: reelGagsTable.id }).from(reelGagsTable)
    .where(and(eq(reelGagsTable.id, id), eq(reelGagsTable.star, star), sql`${reelGagsTable.direction} = ${JSON.stringify(direction)}::jsonb`));
  return { gag: now.gag, conflict: !same };
}

/** Remove a video gag, or bring a removed one back. Its takes stay either way. */
export async function setRemoved(id: number, removed: boolean): Promise<ReelGagView | null> {
  const found = await readGag(id);
  if (!found) return null;
  await db.transaction(async (tx) => {
    if (!removed && found.gag.removed) await takePlace(tx, found.factId);
    await tx.update(reelGagsTable).set({ removedAt: removed ? new Date() : null }).where(eq(reelGagsTable.id, id));
  });
  return (await readGag(id))!.gag;
}

/** Pick the take that is this gag's clip, or none. It publishes nothing. */
export async function chooseTake(id: number, takeId: number | null): Promise<ReelGagView | null> {
  if (takeId !== null) {
    const [take] = await db.select({ id: reelTakesTable.id }).from(reelTakesTable)
      .where(and(eq(reelTakesTable.id, takeId), eq(reelTakesTable.gagId, id), eq(reelTakesTable.status, "done")));
    if (!take) throw new ReelRefused("Only a finished take of this video gag can be chosen.");
  }
  await db.update(reelGagsTable).set({ chosenTakeId: takeId }).where(eq(reelGagsTable.id, id));
  return (await readGag(id))?.gag ?? null;
}

/** Save the announcer's marks and pacing and the captions' look. The last save wins. */
export async function saveFinish(id: number, finish: ReelFinish): Promise<ReelGagView | null> {
  await db.update(reelGagsTable).set({ finish }).where(eq(reelGagsTable.id, id));
  return (await readGag(id))?.gag ?? null;
}

/** Where the old Reels page's address leads now: the fact's own screen, in Facts or in Moderation. */
export async function whereIsFact(factId: number): Promise<string | null> {
  const [fact] = await db.select({ approved: sql<boolean>`(${approvedFact})` }).from(factsTable).where(eq(factsTable.id, factId)).limit(1);
  if (!fact) return null;
  if (fact.approved) return `/admin/facts?focus=${factId}&tab=gags`;
  const [review] = await db.select({ id: pendingReviewsTable.id }).from(pendingReviewsTable).where(eq(pendingReviewsTable.stagingFactId, factId)).limit(1);
  return review ? `/admin/moderation?review=${review.id}` : null;
}
