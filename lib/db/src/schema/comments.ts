import { pgTable, serial, text, integer, varchar, timestamp, index, jsonb } from "drizzle-orm/pg-core";
import type { ReactionCounts } from "./reactions";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import { factsTable } from "./facts";
import { usersTable } from "./auth";

export const commentsTable = pgTable("comments", {
  id: serial("id").primaryKey(),
  factId: integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
  authorId: varchar("author_id").references(() => usersTable.id),
  text: text("text").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  /** A comment an admin removed (`status = 'rejected'`): the note its author is shown. */
  flagReason: text("flag_reason"),
  /** The sum of the five counted reactions (👎 excluded), kept by lib/reactions.ts in the write's transaction (0199). */
  reactionTotal: integer("reaction_total").notNull().default(0),
  // People holding any of the five counted reactions (0223): what the "top" sort ranks by.
  reactionPeople: integer("reaction_people").notNull().default(0),
  /** The five counted reactions' counts (0199). */
  reactionCounts: jsonb("reaction_counts").$type<ReactionCounts>().notNull().default({}),
  /** When the author deleted their account (0119): the comment stays, credited to a former member. */
  authorDeletedAt: timestamp("author_deleted_at", { withTimezone: true }),
  /**
   * How a visible comment came to be visible (launch Phase 9, increment 1;
   * migration 0197): `human` — an admin approved it, the only kind that counts
   * toward the author's trust; `screened` — a trusted member's comment the AI
   * screen let through; `unattributed` — approved before this was recorded,
   * with no record of a human decision (Q11: 1). NULL while not visible.
   */
  approval: varchar("approval", { length: 20 }).$type<"human" | "screened" | "unattributed">(),
  /** The admin who approved it, for `approval = 'human'` from 0197 on. */
  approvedBy: varchar("approved_by").references(() => usersTable.id, { onDelete: "set null" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  /** Why a pending comment is waiting: a new member's, held by the screen, or the screen was unavailable. */
  holdReason: varchar("hold_reason", { length: 20 }).$type<"new_member" | "screen_held" | "screen_unavailable">(),
  /** The AI screen's suggestion, shown to the reviewer; it never moves the comment by itself. */
  aiSuggestion: varchar("ai_suggestion", { length: 10 }).$type<"publish" | "hold">(),
  aiReason: text("ai_reason"),
  aiAssessedAt: timestamp("ai_assessed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("idx_comments_author_human").on(t.authorId).where(sql`approval = 'human'`),
  index("idx_comments_author_pending").on(t.authorId, t.factId).where(sql`status = 'pending'`),
]);

export const insertCommentSchema = createInsertSchema(commentsTable).omit({ id: true, status: true, flagReason: true, reactionTotal: true, reactionPeople: true, reactionCounts: true, authorDeletedAt: true, approval: true, approvedBy: true, approvedAt: true, holdReason: true, aiSuggestion: true, aiReason: true, aiAssessedAt: true, createdAt: true });
export type InsertComment = z.infer<typeof insertCommentSchema>;
export type Comment = typeof commentsTable.$inferSelect;
