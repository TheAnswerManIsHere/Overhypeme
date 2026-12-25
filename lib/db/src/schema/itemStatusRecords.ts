import { pgTable, varchar, text, boolean, timestamp, primaryKey, uniqueIndex } from "drizzle-orm/pg-core";

/** Which kind of public item a status record is about. */
export type ItemStatusKind = "fact" | "overhype" | "ai_image";
/** Why the item is not available (Phase 17, increment 2; David's Q18–Q20). */
export type ItemStatusClassification = "maker_deleted" | "under_review" | "removed";
/** The one public reason a removal may give (Q20: 1): a copyright complaint, or breaking the Community Guidelines. */
export type ItemStatusReason = "copyright" | "guidelines";

/**
 * The item status record (migration 0229; launch Phase 17, increment 2, plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md): one row per public item address
 * that stopped being available for a reason, written by the code that made
 * that change (api-server `lib/itemStatus.ts`), and only when the item was
 * publicly available immediately before. It words the page for an address
 * the access rule has already refused; it decides nothing.
 *
 * Holds no member identity, no picture, no text and no free-text reason, so
 * it survives the media purge and the maker's account deletion unchanged. A
 * maker-delete row is dropped when the item is purged (Q60: 1); a removal's
 * row is kept. Cleared when the complete access rule permits the item again.
 */
export const itemStatusRecordsTable = pgTable("item_status_records", {
  itemKind: varchar("item_kind", { length: 16 }).$type<ItemStatusKind>().notNull(),
  /** The item's internal id, as text (the restriction key). */
  itemKey: text("item_key").notNull(),
  /** The public address: a fact's id, an Overhype's or an AI Image's slug. */
  address: text("address").notNull(),
  classification: varchar("classification", { length: 16 }).$type<ItemStatusClassification>().notNull(),
  /** A removal's public reason, when a report's outcome establishes one. */
  reason: varchar("reason", { length: 16 }).$type<ItemStatusReason>(),
  /** Whether the item was deleted, and by whom: its maker, or an admin's takedown. */
  deletedBy: varchar("deleted_by", { length: 16 }).$type<"maker" | "takedown">(),
  /** Whether the item was publicly available immediately before it was first hidden. */
  wasPublic: boolean("was_public").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.itemKind, t.itemKey] }),
  uniqueIndex("UQ_item_status_records_address").on(t.itemKind, t.address),
]);

export type ItemStatusRecord = typeof itemStatusRecordsTable.$inferSelect;
