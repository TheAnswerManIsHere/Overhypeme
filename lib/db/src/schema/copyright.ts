import { pgTable, bigserial, bigint, text, varchar, timestamp, jsonb, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { contentReportsTable } from "./reports";

/**
 * Copyright notices, counter-notices and strikes (launch Phase 9, increment 3;
 * migration 0207). A notice is a copyright report (`content_reports`,
 * category `copyright`) plus when it was truly received and how: the report
 * carries its target, the complainant, the preservation claim and David's
 * decision (`resolution` `upheld` = accepted, `dismissed` = rejected), so the
 * notice row records only what a report does not.
 */
export const COPYRIGHT_CHANNELS = ["form", "email", "post"] as const;
export type CopyrightChannel = typeof COPYRIGHT_CHANNELS[number];

export const copyrightNoticesTable = pgTable("copyright_notices", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  reportId: bigint("report_id", { mode: "number" }).notNull().references(() => contentReportsTable.id, { onDelete: "cascade" }),
  /** When it reached us: the form's submission, or the true date of an email or letter David enters later. */
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  channel: varchar("channel", { length: 10 }).notNull().$type<CopyrightChannel>(),
  /** The admin who entered a notice that came by email or post; null for the form. */
  enteredBy: varchar("entered_by").references(() => usersTable.id, { onDelete: "set null" }),
  /**
   * The SHA-256 of the random token the poster's removal mail carries, issued
   * when David accepts the notice: the counter-notice link, single-purpose and
   * bound to this notice, needing no session (so a suspended member can use it).
   */
  counterTokenHash: varchar("counter_token_hash", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("copyright_notices_channel_chk", sql`${t.channel} IN ('form','email','post')`),
  uniqueIndex("uq_copyright_notices_report").on(t.reportId),
  uniqueIndex("uq_copyright_notices_counter_token").on(t.counterTokenHash).where(sql`counter_token_hash IS NOT NULL`),
]);

export const COUNTER_NOTICE_STATUSES = ["received", "accepted", "rejected"] as const;
export type CounterNoticeStatus = typeof COUNTER_NOTICE_STATUSES[number];

export const copyrightCounterNoticesTable = pgTable("copyright_counter_notices", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  noticeId: bigint("notice_id", { mode: "number" }).notNull().references(() => copyrightNoticesTable.id, { onDelete: "cascade" }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  channel: varchar("channel", { length: 10 }).notNull().$type<CopyrightChannel>(),
  enteredBy: varchar("entered_by").references(() => usersTable.id, { onDelete: "set null" }),
  /** The sender's contact details and signature; cleared 3 years after the matter closes (Q13). */
  name: text("name"),
  email: text("email"),
  address: text("address"),
  phone: text("phone"),
  signature: text("signature"),
  contactClearedAt: timestamp("contact_cleared_at", { withTimezone: true }),
  /** What the counter-notice says: the material, the statements affirmed. */
  statement: jsonb("statement").notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  status: varchar("status", { length: 20 }).notNull().default("received").$type<CounterNoticeStatus>(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  decidedBy: varchar("decided_by").references(() => usersTable.id, { onDelete: "set null" }),
  decisionNote: text("decision_note"),
  /** When it was sent to the complainant; null until then (by email at acceptance, or recorded as sent by post). */
  forwardedAt: timestamp("forwarded_at", { withTimezone: true }),
  forwardedHow: varchar("forwarded_how", { length: 10 }).$type<"email" | "post">(),
  /** The restoration window: not before 10, not after 14 US federal business days from receipt. */
  restoreAfter: timestamp("restore_after", { withTimezone: true }),
  restoreBy: timestamp("restore_by", { withTimezone: true }),
  /** "Court action reported": cancels the restoration. */
  courtActionAt: timestamp("court_action_at", { withTimezone: true }),
  courtActionBy: varchar("court_action_by").references(() => usersTable.id, { onDelete: "set null" }),
  courtActionNote: text("court_action_note"),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
  /** What restoration found: e.g. the owner had since deleted the item. */
  restoreNote: text("restore_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("copyright_counter_notices_channel_chk", sql`${t.channel} IN ('form','email','post')`),
  check("copyright_counter_notices_status_chk", sql`${t.status} IN ('received','accepted','rejected')`),
  check("copyright_counter_notices_window_chk", sql`${t.status} <> 'accepted' OR (${t.restoreAfter} IS NOT NULL AND ${t.restoreBy} IS NOT NULL)`),
  index("idx_copyright_counter_notices_notice").on(t.noticeId),
  /** One accepted counter-notice per notice: it alone schedules the restoration. */
  uniqueIndex("uq_copyright_counter_notices_accepted").on(t.noticeId).where(sql`status = 'accepted'`),
  index("idx_copyright_counter_notices_due").on(t.restoreAfter)
    .where(sql`status = 'accepted' AND restored_at IS NULL AND court_action_at IS NULL`),
]);

export const copyrightStrikesTable = pgTable("copyright_strikes", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  noticeId: bigint("notice_id", { mode: "number" }).notNull().references(() => copyrightNoticesTable.id, { onDelete: "cascade" }),
  /** The member whose material was removed; null once their account is deleted. */
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  struckAt: timestamp("struck_at", { withTimezone: true }).notNull().defaultNow(),
  /** Restoration after a counter-notice voids the strike. */
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidReason: text("void_reason"),
}, (t) => [
  uniqueIndex("uq_copyright_strikes_notice").on(t.noticeId),
  index("idx_copyright_strikes_active").on(t.userId, t.struckAt).where(sql`voided_at IS NULL`),
]);

export type CopyrightNotice = typeof copyrightNoticesTable.$inferSelect;
export type CopyrightCounterNotice = typeof copyrightCounterNoticesTable.$inferSelect;
export type CopyrightStrike = typeof copyrightStrikesTable.$inferSelect;
