import { pgTable, serial, varchar, integer, timestamp, index, check, date } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { overhypesTable } from "./overhypes";
import { usersTable } from "./auth";
import { factsTable } from "./facts";
import { userAiImagesTable } from "./userAiImages";

/**
 * The share log: one row each time a signed-in member shares a fact, an Overhype
 * or an AI Image (launch Phase 6, increment 2; migration 0196 widened it from
 * Overhypes alone). `item_kind` names which, and exactly that one of `overhype_id`,
 * `ai_image_id` and `fact_id` is set (`share_intents_target_check`). The row
 * is written when the share is handed off: after a successful copy, after the
 * share sheet resolves, on opening a platform's window, after an invite email
 * is accepted. The actual
 * share happens off-platform (the OS share sheet, a Twitter/X composer, the
 * user's mail client, the clipboard) and we cannot observe whether it was
 * completed — this table records *intent*, not confirmed shares. The Web
 * Share API in particular swallows which app the user picked; a row with
 * `platform = 'web_share'` only tells us the native flow was invoked.
 *
 * Insert-only; no soft-delete. Cascade on user/overhype deletion so we never
 * orphan rows but keep references intact while the parents are live.
 */
export const shareIntentsTable = pgTable("share_intents", {
  id: serial("id").primaryKey(),
  /** 'Overhype' | 'ai_image' | 'fact' (`SHARE_ITEM_KINDS`). */
  itemKind: varchar("item_kind", { length: 10 }).notNull().default("overhype"),
  overhypeId: integer("overhype_id").references(() => overhypesTable.id, { onDelete: "cascade" }),
  /** An AI Image is a `user_ai_images` row. */
  aiImageId: integer("ai_image_id").references(() => userAiImagesTable.id, { onDelete: "cascade" }),
  factId: integer("fact_id").references(() => factsTable.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  /**
   * The button the user clicked. Constrained at the DB level (CHECK in the
   * migration) so values stay stable for downstream analytics.
   *   - 'copy_link'  — the link written to the clipboard
   *   - 'web_share'  — navigator.share() resolved; the app picked is unknown
   *   - 'twitter'    — the X composer opened (the value keeps X's old name)
   *   - 'facebook' | 'whatsapp' | 'telegram' | 'linkedin' — that site's share window opened
   *   - 'email'      — an invite email accepted by POST /share/invite
   */
  platform: varchar("platform", { length: 20 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_share_intents_overhype_created").on(table.overhypeId, table.createdAt),
  index("idx_share_intents_user_platform_created").on(table.userId, table.platform, table.createdAt),
  index("idx_share_intents_platform_created").on(table.platform, table.createdAt),
  index("idx_share_intents_ai_image_created").on(table.aiImageId, table.createdAt).where(sql`${table.aiImageId} IS NOT NULL`),
  index("idx_share_intents_fact_created").on(table.factId, table.createdAt).where(sql`${table.factId} IS NOT NULL`),
  check("share_intents_target_check", sql`(${table.itemKind} = 'overhype' AND ${table.overhypeId} IS NOT NULL AND ${table.aiImageId} IS NULL AND ${table.factId} IS NULL)
    OR (${table.itemKind} = 'ai_image' AND ${table.aiImageId} IS NOT NULL AND ${table.overhypeId} IS NULL AND ${table.factId} IS NULL)
    OR (${table.itemKind} = 'fact' AND ${table.factId} IS NOT NULL AND ${table.overhypeId} IS NULL AND ${table.aiImageId} IS NULL)`),
  check("share_intents_platform_check", sql`(${table.platform})::text = ANY (ARRAY[('copy_link'::character varying)::text, ('web_share'::character varying)::text, ('twitter'::character varying)::text, ('facebook'::character varying)::text, ('whatsapp'::character varying)::text, ('telegram'::character varying)::text, ('linkedin'::character varying)::text, ('email'::character varying)::text])`),
]);

export type ShareIntent = typeof shareIntentsTable.$inferSelect;
export type InsertShareIntent = typeof shareIntentsTable.$inferInsert;

/** The set of valid `platform` values. Kept in sync with `share_intents_platform_check` (0196). */
export const SHARE_INTENT_PLATFORMS = ["copy_link", "web_share", "twitter", "facebook", "whatsapp", "telegram", "linkedin", "email"] as const;
export type ShareIntentPlatform = (typeof SHARE_INTENT_PLATFORMS)[number];

/** What a share names. Kept in sync with `share_intents_target_check` (0196). */
export const SHARE_ITEM_KINDS = ["overhype", "ai_image", "fact"] as const;
export type ShareItemKind = (typeof SHARE_ITEM_KINDS)[number];

/**
 * How many times a shared link was opened, per UTC day (launch Phase 13,
 * increment 1; migration 0201). A shared link carries a fixed marker (`s=1`);
 * the page it lands on sends one beacon per browser session, which adds one
 * here. Nothing about the visitor is stored: it counts opens, not people. A day
 * with no row had no open, or was before counting began (`firstDay` of the
 * table, read by the dashboard to say "not yet collected").
 */
export const shareLinkOpenDaysTable = pgTable("share_link_open_days", {
  day: date("day", { mode: "string" }).primaryKey(),
  opens: integer("opens").notNull().default(0),
}, (table) => [
  check("share_link_open_days_opens_check", sql`${table.opens} >= 0`),
]);
