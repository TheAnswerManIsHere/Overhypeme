import { pgTable, varchar, text, integer, boolean, timestamp } from "drizzle-orm/pg-core";

/**
 * The looks a member can pick for an AI picture ("Stylize it"), and the
 * moderation bench's look choices. A chosen look is drawn on Nano Banana 2.1;
 * no look on GPT Image 2.6 (artifacts/api-server/src/lib/imageEngineRouting.ts).
 * The catalogue is David's short list (Issue #888); its copy lives in
 * artifacts/api-server/src/config/imageStyles.ts and is written here by
 * migration (0188), never by an admin screen.
 */
export const lookStylesTable = pgTable("look_styles", {
  id: varchar("id", { length: 64 }).primaryKey(),
  label: varchar("label", { length: 128 }).notNull(),
  description: text("description").notNull().default(""),
  /** The look's copy for a render drawn without a reference photo (`IMAGE_STYLES[*].promptSuffix`). */
  promptSuffix: text("prompt_suffix").notNull().default(""),
  /** The look's copy for a render drawn from a reference photo, a member's picture among them (`IMAGE_STYLES[*].promptSuffixReference`). */
  promptSuffixReference: text("prompt_suffix_reference").notNull().default(""),
  /** Object-storage path to a small preview image illustrating the look. Null while a style is awaiting content. */
  previewImagePath: text("preview_image_path"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  /**
   * Chosen only with Legendary (the grid feature `styled_looks`), or for the picture a member's free Hy pays
   * for (migration 0237; Phase 17 plan 3, L1; Q80: 3). Locked by default, so a look added later is
   * members-only until someone opens it. `config/imageStyles.ts` carries the code copy.
   */
  membersOnly: boolean("members_only").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type LookStyle = typeof lookStylesTable.$inferSelect;
export type InsertLookStyle = typeof lookStylesTable.$inferInsert;
