import { pgTable, varchar, text, integer, boolean, timestamp, serial, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

export const adminConfigTable = pgTable("admin_config", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: text("value").notNull(),
  /** Human-friendly label for the current value (dropdown rows only). */
  valueLabel: text("value_label"),
  dataType: varchar("data_type", { length: 20 }).notNull().default("integer"),
  label: varchar("label", { length: 200 }).notNull(),
  description: text("description"),
  minValue: integer("min_value"),
  maxValue: integer("max_value"),
  /** If true, this value is returned by GET /api/config (no auth required). */
  isPublic: boolean("is_public").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedById: varchar("updated_by_id").references(() => usersTable.id, { onDelete: "set null" }),
});

export type AdminConfig = typeof adminConfigTable.$inferSelect;

/**
 * The archive of every settings row and entitlement-grid row retired when
 * settings moved into code (launch Phase 13, increment 6; migration 0222).
 * Each row is the original row as JSON, the value code now holds where there
 * is one, and how it was retired. Recovery evidence: the restore script
 * (`artifacts/api-server/scripts/restore-retired-settings.ts`) re-creates rows
 * from it. Nothing at runtime reads it.
 */
export const retiredSettingsCaptureTable = pgTable(
  "retired_settings_capture",
  {
    id: serial("id").primaryKey(),
    /** The table the row came from: admin_config, tier_feature_permissions or tier_feature_permission_audit. */
    source: varchar("source", { length: 40 }).notNull(),
    /** The row's key in that table: a setting key, "tier/feature", or an audit row's id. */
    itemKey: varchar("item_key", { length: 200 }).notNull(),
    /** matched (equal to code, deleted), retired (nothing reads it, deleted), dev_value (a known non-production value, deleted), history (kept in place, copied here). */
    state: varchar("state", { length: 20 }).notNull(),
    storedValue: text("stored_value"),
    codeValue: text("code_value"),
    row: jsonb("row").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("retired_settings_capture_source_item_key").on(t.source, t.itemKey)],
);
