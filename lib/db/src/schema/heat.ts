import { pgTable, serial, integer, varchar, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { factsTable } from "./facts";

/**
 * The record of what heated a fact (launch Phase 6, increment 4; migration
 * 0200): one row per credited event, unique per person, kind and item, so
 * switching a reaction, clearing and re-reacting, or sharing ten times adds
 * nothing. A fact's stored heat is derived from these rows and can be rebuilt
 * from them (lib/heat.ts).
 */
export const heatEventsTable = pgTable(
  "heat_events",
  {
    id: serial("id").primaryKey(),
    /** Null once the member has left on their own: their credit stays. An admin's removal deletes the row. */
    userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
    /** The fact credited: the item's own fact for an Overhype or an AI Image. */
    factId: integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 16 }).notNull(),
    /** For `made`, always `fact`: once per person per fact across Overhypes and AI Images (Q10). */
    itemKind: varchar("item_kind", { length: 16 }).notNull(),
    itemId: integer("item_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("UQ_heat_events_person_kind_item").on(t.userId, t.kind, t.itemKind, t.itemId),
    index("IDX_heat_events_fact").on(t.factId),
    index("IDX_heat_events_user").on(t.userId),
    check("heat_events_kind_check", sql`${t.kind} IN ('reaction','share','made')`),
    check("heat_events_item_kind_check", sql`${t.itemKind} IN ('fact','overhype','ai_image')`),
  ],
);

export type HeatEvent = typeof heatEventsTable.$inferSelect;

export const HEAT_EVENT_KINDS = ["reaction", "share", "made"] as const;
export type HeatEventKind = (typeof HEAT_EVENT_KINDS)[number];
export type HeatItemKind = "fact" | "overhype" | "ai_image";
