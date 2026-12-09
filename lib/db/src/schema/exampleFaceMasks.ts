/**
 * @purpose Where a moderator placed the "your face here" cut-out on one example picture: the oval's box, the label's box and the arrow's bend, relative to the picture (prototype, Issue #1733; migration 0226).
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK.md (prototype phase). Keyed by the render
 * attempt, so the placement belongs to the picture. `mask` is validated by the
 * API on write (`exampleFaceMaskSchema` in @workspace/api-zod).
 */
import { pgTable, bigint, jsonb, varchar, timestamp } from "drizzle-orm/pg-core";
import { imagePromptAttemptsTable } from "./imagePromptAttempts";
import { usersTable } from "./auth";

export interface StoredExampleFaceMask {
  oval: { x: number; y: number; w: number; h: number };
  label: { x: number; y: number; w: number; h: number } | null;
  bend: { x: number; y: number } | null;
}

export const exampleFaceMasksTable = pgTable("example_face_masks", {
  attemptId: bigint("attempt_id", { mode: "number" }).primaryKey().references(() => imagePromptAttemptsTable.id, { onDelete: "cascade" }),
  mask: jsonb("mask").notNull().$type<StoredExampleFaceMask>(),
  updatedBy: varchar("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ExampleFaceMaskRow = typeof exampleFaceMasksTable.$inferSelect;
