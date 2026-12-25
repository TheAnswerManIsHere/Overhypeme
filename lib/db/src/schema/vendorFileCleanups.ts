import { pgTable, bigserial, bigint, text, varchar, integer, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** What an engine copy is a copy of: a friend's photo, a member's own photo, or a finished AI Image sent to be enlarged ("Max it", migration 0239). */
export const VENDOR_FILE_KINDS = ["friend_photo", "member_photo", "ai_image"] as const;
export type VendorFileKind = (typeof VENDOR_FILE_KINDS)[number];

/**
 * One copy of a member's photo handed to the image engine (migration 0215;
 * plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, product intent 8; Issue
 * #1365). Written BEFORE the photo's bytes are sent, as soon as the engine
 * has named the address it will live at, so no copy exists at the engine
 * without a row here (a crash between the two leaves a row whose delete finds
 * nothing, which counts as cleaned).
 *
 * The row outlives the content it describes: the account, the upload and the
 * attempt are plain values, never foreign keys, so no purge or takedown
 * cascades into it. A row ends only by being cleaned (api-server
 * lib/vendorCleanup.ts); a failed delete keeps its error and is retried.
 */
export const vendorFileCleanupsTable = pgTable("vendor_file_cleanups", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** The engine's address for the copy. */
  fileUrl: text("file_url").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().$type<VendorFileKind>(),
  /** The account the photo belongs to; a plain value. */
  userId: varchar("user_id", { length: 255 }),
  /** The stored photo it was copied from (`upload_image_metadata.object_path`); a plain value. */
  uploadObjectPath: text("upload_object_path"),
  /** The picture drawing from it, once known (`image_prompt_attempts.id`); a plain value. */
  attemptId: bigint("attempt_id", { mode: "number" }),
  /** The "Max it" run that uploaded it (`picture_enlargements.id`, migration 0247); a plain value. Kept while that run is queued or running, due once it has ended. */
  enlargementId: bigint("enlargement_id", { mode: "number" }),
  /**
   * Kept at least until this time; after it, kept only while `attemptId`
   * names a picture still being drawn. A copy with an `enlargementId` follows
   * its run instead. Set to now() when its use ends early
   * (the friend's photo cleaned, the account purged, the photo taken down).
   */
  holdUntil: timestamp("hold_until", { withTimezone: true }).notNull(),
  /** `recorded` (written before the upload) or `backfill` (found afterwards, migration 0215 or the sweep). */
  source: varchar("source", { length: 12 }).notNull().default("recorded"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set once the engine has deleted it, or reported it already gone. */
  cleanedAt: timestamp("cleaned_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("UQ_vendor_file_cleanups_file_url").on(t.fileUrl),
  index("IDX_vendor_file_cleanups_outstanding").on(t.lastAttemptAt.asc().nullsFirst(), t.id).where(sql`cleaned_at IS NULL`),
  index("IDX_vendor_file_cleanups_attempt").on(t.attemptId).where(sql`attempt_id IS NOT NULL`),
  index("IDX_vendor_file_cleanups_enlargement").on(t.enlargementId).where(sql`enlargement_id IS NOT NULL`),
  index("IDX_vendor_file_cleanups_user").on(t.userId).where(sql`user_id IS NOT NULL`),
  index("IDX_vendor_file_cleanups_upload").on(t.uploadObjectPath).where(sql`cleaned_at IS NULL`),
]);

export type VendorFileCleanup = typeof vendorFileCleanupsTable.$inferSelect;
