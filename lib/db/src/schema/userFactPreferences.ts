import { pgTable, serial, integer, varchar, timestamp, uniqueIndex, index } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { factsTable } from "./facts";

export const userFactPreferencesTable = pgTable("user_fact_preferences", {
  id:                serial("id").primaryKey(),
  userId:            varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  factId:            integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
  /** Set when this fact was surfaced as the home page's random fact for the
   *  member. Nothing writes it since Issue #1616 removed that fact; it is
   *  kept, and read as "seen". */
  lastSeenAsHeroAt:  timestamp("last_seen_as_hero_at", { withTimezone: true }),
  /** When the fact's text was last shown to the member in a public fact card
   *  (Issue #1616, increment 3; Q10: 2). A row is seen when either this or
   *  `lastSeenAsHeroAt` is set; the latest value across a member's rows is
   *  their last visit. */
  lastDisplayedAt:   timestamp("last_displayed_at", { withTimezone: true }),
  updatedAt:         timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ufp_user_fact_unique").on(table.userId, table.factId),
  index("ufp_user_id_idx").on(table.userId),
  index("ufp_user_seen_hero_idx").on(table.userId, table.lastSeenAsHeroAt),
]);

export type UserFactPreference = typeof userFactPreferencesTable.$inferSelect;
