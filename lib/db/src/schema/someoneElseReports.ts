import { pgTable, bigserial, bigint, varchar, text, timestamp, uniqueIndex, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { contentReportsTable } from "./reports";

/**
 * Someone Else switched off for one account because a "that's me" report
 * about one of its pictures was upheld (migration 0217; plan
 * docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, product intent 9; Q46: 1). The
 * account is restricted while it has an unlifted row; only David's audited
 * restore lifts one. A sibling of Phase 9's `content_restrictions`, which
 * names reportable items, never accounts.
 */
export const someoneElseAccountRestrictionsTable = pgTable("someone_else_account_restrictions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  reportId: bigint("report_id", { mode: "number" }).references(() => contentReportsTable.id, { onDelete: "set null" }),
  placedBy: varchar("placed_by").references(() => usersTable.id, { onDelete: "set null" }),
  placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
  liftedAt: timestamp("lifted_at", { withTimezone: true }),
  liftedBy: varchar("lifted_by").references(() => usersTable.id, { onDelete: "set null" }),
  liftReason: text("lift_reason"),
}, (t) => [
  uniqueIndex("uq_someone_else_account_restrictions_active").on(t.userId).where(sql`lifted_at IS NULL`),
]);

/**
 * One upheld "that's me" report's refusal of a photo file for Someone Else,
 * from any account (migration 0217; product intent 10). The file is the stored
 * file's SHA-256 (`upload_image_metadata.arachnid_sha256_hex`, copied to
 * `image_prompt_attempts.source_image_sha256`), never a path or an image, so a
 * second upload of the same file and a stored photo's use are the same photo.
 * A file is refused while any row for it exists; reversing an upheld report
 * deletes that report's row only (PR #1656, round 1).
 */
export const someoneElseRefusedPhotosTable = pgTable("someone_else_refused_photos", {
  sha256: varchar("sha256", { length: 64 }).notNull(),
  reportId: bigint("report_id", { mode: "number" }).notNull().references(() => contentReportsTable.id, { onDelete: "cascade" }),
  refusedBy: varchar("refused_by").references(() => usersTable.id, { onDelete: "set null" }),
  refusedAt: timestamp("refused_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.sha256, t.reportId] })]);
