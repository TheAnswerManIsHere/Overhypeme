/**
 * @purpose The Activity feed's one writer (Phase 17 plan 1, increment 6; Q55: 1, Q59: 1). An entry is the outcome of something a member submitted for a decision, or something that happened to them or their content, recorded once per occurrence (family plus the record that caused it, unique per member), with structured data and no stored words: the feed words it when it is read (lib/activityFormat.ts).
 * @subsystem community
 *
 * Two ways in, by the plan's capture rule:
 * - **Written with the event** (`recordActivity`, `recordReaction`): inside the transition's own transaction,
 *   so the entry is durable exactly when the transition is. A failing entry write fails that transaction; it
 *   is one local insert that tolerates a duplicate, and never runs in a payment or rendering transaction.
 * - **After commit** (`recordActivityAfterCommit`): the approval and rejection of a submitted fact, written
 *   once the decision has committed; a failure is logged and swallowed, never undoing the decision.
 *
 * Activity decides nothing: no caller reads an entry to gate moderation, payment, credit, membership or
 * rendering.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, activityTypeEnum, factsTable, memesTable } from "@workspace/db";
import { logger } from "./logger";
import { factPublic, rowRestricted } from "./reports/restrictions";
import { liveContent } from "./contentVisibility";

export type ActivityKind = (typeof activityTypeEnum.enumValues)[number];

/** A member's own just-done actions (Q55: 1): kept in storage, left out of the feed, its totals and its unread count. */
export const RETIRED_ACTIVITY_KINDS = ["review_submitted", "comment_posted", "vote_cast"] as const satisfies readonly ActivityKind[];

type Executor = Pick<typeof db, "execute">;

export interface ActivityOccurrence {
  /** Who the entry is for. */
  userId: string;
  kind: ActivityKind;
  /** The occurrence identity: family plus the causing record, e.g. `report:41:outcome`. */
  key: string;
  /** What the feed words the entry from. Never shown raw. */
  data: Record<string, unknown>;
  /** When it happened; now when omitted. */
  at?: Date;
}

/**
 * Record one occurrence in `exec` (the transition's transaction). A second delivery of the same occurrence
 * writes nothing. Returns whether a row was written.
 */
export async function recordActivity(exec: Executor, o: ActivityOccurrence): Promise<boolean> {
  const r = await exec.execute(sql`
    INSERT INTO activity_feed (user_id, action_type, event_key, metadata, created_at)
    VALUES (${o.userId}, ${o.kind}::activity_type, ${o.key}, ${JSON.stringify(o.data)}::jsonb, ${(o.at ?? new Date()).toISOString()}::timestamptz)
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING
    RETURNING id`);
  return r.rows.length > 0;
}

/** Record one occurrence once its decision has committed: logged and swallowed on failure, never thrown. */
export async function recordActivityAfterCommit(o: ActivityOccurrence): Promise<void> {
  try {
    await recordActivity(db, o);
  } catch (err) {
    logger.error({ err, kind: o.kind, key: o.key }, "[activity] could not record an entry");
  }
}

/** The UTC day an occurrence falls on, as the reaction group's day. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * Someone else added a counted reaction to a member's fact, meme or Overhype (Q59: 1): one entry per item per
 * UTC day, counting the distinct people who added one that day. A later removal never reduces it; the entry
 * is unread again, and moves to the latest addition's time, only when the number grows. Who reacted is kept
 * only to count them once and never leaves the server.
 */
export async function recordReaction(exec: Executor, r: {
  ownerId: string;
  reactorId: string;
  item: { kind: "fact" | "meme" | "overhype"; id: number; href: string };
  at?: Date;
}): Promise<void> {
  const at = r.at ?? new Date();
  const key = `reactions:${r.item.kind}:${r.item.id}:${utcDay(at)}`;
  const data = { itemKind: r.item.kind, itemId: r.item.id, href: r.item.href, reactors: [r.reactorId] };
  await exec.execute(sql`
    INSERT INTO activity_feed (user_id, action_type, event_key, metadata, created_at)
    VALUES (${r.ownerId}, 'reactions_received'::activity_type, ${key}, ${JSON.stringify(data)}::jsonb, ${at.toISOString()}::timestamptz)
    ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO UPDATE
      SET metadata = jsonb_set(activity_feed.metadata, '{reactors}', (activity_feed.metadata->'reactors') || to_jsonb(${r.reactorId}::text)),
          read = false,
          created_at = EXCLUDED.created_at
      WHERE NOT ((activity_feed.metadata->'reactors') ? ${r.reactorId}::text)`);
}

/**
 * Someone else's meme or Overhype on a member's fact went live publicly (Phase 17 plan 1, increment 6): the
 * fact's submitter is told once per item. The caller has already established that the item is genuinely
 * public (its requested visibility, its fact, any restriction on arrival); a private item is never told.
 */
export async function recordMadeFromFact(exec: Executor & Pick<typeof db, "select">, m: {
  factId: number;
  makerId: string | null;
  item: { kind: "meme" | "overhype"; id: number; href: string };
  at?: Date;
}): Promise<void> {
  const [f] = await exec.select({ submitter: factsTable.submittedById }).from(factsTable).where(eq(factsTable.id, m.factId)).limit(1);
  if (!f?.submitter || f.submitter === m.makerId) return;
  await recordActivity(exec, {
    userId: f.submitter, kind: "made_from_your_fact", key: `made:${m.item.kind}:${m.item.id}`,
    data: { itemKind: m.item.kind, itemId: m.item.id, href: m.item.href, factId: m.factId }, at: m.at,
  });
}

/**
 * A meme just went live publicly, at creation or on a switch to public: its fact's submitter is told, once per
 * meme, when the meme is genuinely open to everyone (public, not deleted, not restricted, its fact on the
 * site) and its maker is someone else. The one place that rule is read, in the caller's transaction.
 */
export async function recordMemeMadeFromFact(exec: Executor & Pick<typeof db, "select">, memeId: number): Promise<void> {
  const [m] = await exec
    .select({ factId: memesTable.factId, makerId: memesTable.createdById, slug: memesTable.permalinkSlug, submitter: factsTable.submittedById })
    .from(memesTable).innerJoin(factsTable, eq(factsTable.id, memesTable.factId))
    .where(and(eq(memesTable.id, memeId), eq(memesTable.isPublic, true), liveContent(memesTable), sql`NOT (${rowRestricted("meme")})`, factPublic()))
    .limit(1);
  if (!m?.submitter || m.submitter === m.makerId) return;
  await recordActivity(exec, {
    userId: m.submitter, kind: "made_from_your_fact", key: `made:meme:${memeId}`,
    data: { itemKind: "meme", itemId: memeId, href: `/m/${m.slug}`, factId: m.factId },
  });
}
