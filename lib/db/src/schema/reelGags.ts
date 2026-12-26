import { pgTable, serial, integer, varchar, jsonb, timestamp, index } from "drizzle-orm/pg-core";

/**
 * PROTOTYPE (Issue #2235; plan docs/plans/PLAN_FACT_GAG_WORKSPACE.md): a
 * fact's video gags, at most three at a time, with the words an admin is
 * working on (migration 0256). Dev site only. `version` goes up with every
 * saved change, so a window holding older words cannot write over newer ones.
 *
 * `fact_id` has no foreign key on purpose, as on `reel_takes`: a deleted
 * fact's paid takes stay. A removed gag keeps its row, so it can be brought
 * back with its takes.
 */
export const reelGagsTable = pgTable(
  "reel_gags",
  {
    id: serial("id").primaryKey(),
    factId: integer("fact_id").notNull(),
    star: varchar("star", { length: 20 }).notNull().default("male"),
    /** The parts as directed (`ReelDirection` in @workspace/api-zod/reelDirection). */
    direction: jsonb("direction").notNull(),
    version: integer("version").notNull().default(1),
    /** The take David picked as this gag's clip. It publishes nothing. */
    chosenTakeId: integer("chosen_take_id"),
    /** The announcer's marks and pacing and the captions' look (`ReelFinish` in @workspace/api-zod/reelVoice; migration 0258). */
    finish: jsonb("finish"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("IDX_reel_gags_fact").on(t.factId, t.id)],
);

export type ReelGag = typeof reelGagsTable.$inferSelect;
