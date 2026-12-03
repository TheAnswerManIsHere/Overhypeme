import { pgTable, serial, integer, varchar, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";

/**
 * The reaction row (launch Phase 6, increment 4; migration 0199): one row per
 * person per item, holding one of six reactions, on a fact, a meme, an
 * Overhype or a comment. Switching replaces the row; clearing deletes it.
 * Each target stores the counts derived from these rows (lib/reactions.ts).
 */
export const reactionsTable = pgTable(
  "reactions",
  {
    id: serial("id").primaryKey(),
    // Null once the member has left (0119): their reaction stays in the
    // totals without their name. An admin's removal deletes the row instead.
    userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
    targetType: varchar("target_type", { length: 16 }).notNull(),
    targetId: integer("target_id").notNull(),
    reactionType: varchar("reaction_type", { length: 16 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("UQ_reactions_user_target").on(t.userId, t.targetType, t.targetId),
    index("IDX_reactions_target").on(t.targetType, t.targetId),
    index("IDX_reactions_user").on(t.userId),
    check("reactions_target_type_check", sql`${t.targetType} IN ('fact','meme','overhype','comment')`),
  ],
);

export type Reaction = typeof reactionsTable.$inferSelect;
export type InsertReaction = typeof reactionsTable.$inferInsert;

export const REACTION_TARGET_TYPES = ["fact", "meme", "overhype", "comment"] as const;
export type ReactionTargetType = (typeof REACTION_TARGET_TYPES)[number];

/** The five counted reactions, in the row's order: 👍 🔥 😂 ❤️ 🤯. */
export const COUNTED_REACTIONS = ["like", "fire", "laugh", "love", "mindblown"] as const;
export type CountedReaction = (typeof COUNTED_REACTIONS)[number];
/** The six a person may hold: the five, and the small uncounted 👎. */
export const REACTION_TYPES = [...COUNTED_REACTIONS, "dislike"] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];

/** A target's stored counts of the five; an absent key is zero. */
export type ReactionCounts = Partial<Record<CountedReaction, number>>;
