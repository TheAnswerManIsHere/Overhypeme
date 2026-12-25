import { pgTable, serial, integer, bigint, varchar, text, timestamp, boolean, index, uniqueIndex, check, jsonb } from "drizzle-orm/pg-core";
import type { ReactionCounts } from "./reactions";
import { isNotNull, isNull, sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { factsTable } from "./facts";

/**
 * Tracks every AI-generated Overhype background image per user.
 * Used to enforce the paid storage limit (1000 images total per user,
 * combining both AI-generated images and uploaded photos).
 */
export const userAiImagesTable = pgTable("user_ai_images", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  factId: integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
  gender: varchar("gender", { length: 10 }).notNull(),
  storagePath: text("storage_path").notNull(),
  imageType: varchar("image_type", { length: 20 }).notNull().default("generic"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Soft-delete by the owner (launch Phase 5, 0115). NULL = live. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** When a deleted image is destroyed: `deleted_at` + the restore window. NULL while live. */
  purgeAfter: timestamp("purge_after", { withTimezone: true }),
  /** Who may see this once adult content exists (launch Phase 5, 0121): 'general' | 'adult'. Read by nothing yet. */
  audience: varchar("audience", { length: 10 }).notNull().default("general"),
  /**
   * The member's picture this row delivers (migration 0173, launch Phase 7
   * increment 2): unique, so a picture is delivered once; a picture whose credit
   * was returned can never get one (trigger). NULL on rows that predate it.
   */
  attemptId: bigint("attempt_id", { mode: "number" }),
  /** The gag and the look it drew (migration 0173). NULL on rows that predate them. */
  gagId: bigint("gag_id", { mode: "number" }),
  lookStyleId: varchar("look_style_id", { length: 64 }),
  /**
   * An AI Image's permalink, `/i/:slug` (migration 0177, plan
   * PLAN_PHASE7_OVERHYPES.md §2): set on every member picture, NULL on other
   * image types. Same alphabet and length as an Overhype's.
   */
  permalinkSlug: varchar("permalink_slug", { length: 16 }),
  /** Whether others may open the AI Image (migration 0177). Private unless chosen otherwise (Q23: 1). */
  isPublic: boolean("is_public").notNull().default(false),
  /**
   * The marked copy every member and public read serves (migration 0181, plan
   * PLAN_OVERHYPE_WHO_2.md): "Made with AI" and, unless removed (Q41),
   * "overhype.me", drawn in. `storagePath` stays the untouched engine original,
   * read only by the Overhype renderer and admin provenance. NULL on rows made
   * before it, which serve the original.
   */
  markedPath: text("marked_path"),
  /**
   * Where the finished picture's heads and speech bubbles are, as fractions of
   * it (migration 0256, plan PLAN_ONE_BUILDER.md, increment 7), so its caption
   * opens clear of them; an empty list, none were found. NULL, not known: drawn
   * before it, or the look failed, and the caption opens as it did before.
   */
  boxes: jsonb("boxes").$type<Array<{ kind: "star" | "head" | "bubble"; x: number; y: number; w: number; h: number }>>(),
  /**
   * When an Overhype was first saved from this picture (migration 0250, plan
   * PLAN_ONE_BUILDER.md, PI-10); null, never. Set with the save and never
   * cleared, whatever becomes of that Overhype: it takes the bare picture off
   * its maker's public page and out of search.
   */
  usedInOverhypeAt: timestamp("used_in_overhype_at", { withTimezone: true }),
  /** An AI Image's reactions (0199): the sum of the five counted ones, and each one's count. */
  reactionTotal: integer("reaction_total").notNull().default(0),
  reactionCounts: jsonb("reaction_counts").$type<ReactionCounts>().notNull().default({}),
}, (table) => [
  uniqueIndex("UQ_uai_permalink_slug").on(table.permalinkSlug).where(isNotNull(table.permalinkSlug)),
  uniqueIndex("UQ_uai_attempt").on(table.attemptId).where(isNotNull(table.attemptId)),
  check("user_ai_images_audience_check", sql`${table.audience} IN ('general','adult')`),
  index("IDX_uai_user_id").on(table.userId),
  index("IDX_uai_user_live").on(table.userId).where(isNull(table.deletedAt)),
  index("IDX_uai_purge_after").on(table.purgeAfter).where(isNotNull(table.purgeAfter)),
  index("IDX_uai_fact_id").on(table.factId),
  index("IDX_uai_storage_path").on(table.storagePath),
]);

export type UserAiImage = typeof userAiImagesTable.$inferSelect;
