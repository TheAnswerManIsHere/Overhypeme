import { sql } from "drizzle-orm";
import { pgTable, text, serial, timestamp, varchar, boolean, jsonb, pgEnum, index, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * Every kind an entry has ever had. The first eleven are the original set; three of them (`review_submitted`,
 * `comment_posted`, `vote_cast`) are a member's own just-done actions and are retired from the feed (Q55: 1).
 * Their rows stay stored and the feed leaves them out. The rest are the families of Phase 17 increment 6
 * (migration 0232): the outcome of something the member submitted, or something that happened to them or
 * their content.
 */
export const activityTypeEnum = pgEnum("activity_type", [
  "fact_submitted",
  "fact_approved",
  "duplicate_flagged",
  "review_submitted",
  "review_approved",
  "review_rejected",
  "comment_posted",
  "comment_approved",
  "comment_rejected",
  "vote_cast",
  "system_message",
  "report_received",
  "report_outcome",
  "reactions_received",
  "comment_on_your_fact",
  "made_from_your_fact",
  "ai_image_finished",
  "ai_image_failed",
  "credits_arrived",
  "credits_taken_back",
  "content_hidden",
  "content_restored",
  "content_removed",
  "ai_image_fact_off",
  "ai_image_fact_back",
  "membership_started",
  "membership_renewed",
  "membership_set_to_end",
  "membership_ending_undone",
  "membership_ended",
]);

export const activityFeedTable = pgTable("activity_feed", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id),
  actionType: activityTypeEnum("action_type").notNull(),
  /** The stored words of an entry written before migration 0232; null on one worded at read from its kind and metadata. */
  message: text("message"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  /** The occurrence identity: family plus the record that caused it, unique per member (migration 0232). */
  eventKey: text("event_key"),
  read: boolean("read").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("idx_activity_feed_user").on(table.userId, table.createdAt.desc()),
  uniqueIndex("uq_activity_feed_occurrence").on(table.userId, table.eventKey).where(sql`event_key IS NOT NULL`),
]);

export type ActivityFeedEntry = typeof activityFeedTable.$inferSelect;
export type InsertActivityFeedEntry = typeof activityFeedTable.$inferInsert;

