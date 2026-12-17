/**
 * @purpose The Activity feed's one insert (Phase 17 plan 1, increment 6), alone so that writers deep in moderation (the item status record) can record an entry without importing the rest of the Activity module and its visibility rules, which import moderation back.
 * @subsystem community
 */
import { sql } from "drizzle-orm";
import type { db, activityTypeEnum } from "@workspace/db";

export type ActivityKind = (typeof activityTypeEnum.enumValues)[number];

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

