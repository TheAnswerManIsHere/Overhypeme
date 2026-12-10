import { pgTable, bigserial, varchar, timestamp, jsonb, index } from "drizzle-orm/pg-core";

/** One part of the operational-health verdict that failed or could not be judged. */
export interface HealthTransitionPart {
  /** The part's name in the verdict: lanes, tasks, jobs, payments or reconciliation. */
  part: string;
  state: "unhealthy" | "unjudgeable";
  /** Why, in a few plain words (a stalled lane, an overdue task, a read that failed). */
  reason: string;
}

/**
 * The health-transition record (migration 0227; launch Phase 18, increment 2,
 * plan docs/plans/PLAN_PHASE18_SEED.md): one row each time the overall
 * operational-health verdict changes, or the failed parts change while it
 * stays unhealthy. Appended by the evaluation that saw the change
 * (api-server `lib/healthTransitions.ts`), never updated. Admin → Operations
 * lists the last 30 days; the `retention-windows` job deletes older rows.
 * Holds nothing personal.
 */
export const healthTransitionsTable = pgTable("health_transitions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  verdict: varchar("verdict", { length: 16 }).$type<"healthy" | "unhealthy" | "unjudgeable">().notNull(),
  failedParts: jsonb("failed_parts").$type<HealthTransitionPart[]>().notNull().default([]),
}, (t) => [index("IDX_health_transitions_recorded_at").on(t.recordedAt)]);

export type HealthTransition = typeof healthTransitionsTable.$inferSelect;
