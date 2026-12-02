/**
 * @purpose A member's list-email choices (launch Phase 12, increment 1; plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md): the current on/off per (member, topic), the append-only history of every change, and the stored random tokens an email's unsubscribe link carries. The sign-up consent columns on `users` stay the record of one answer; these rows are the live state every list send reads.
 * @subsystem accounts-auth
 */
import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, primaryKey, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";
import { factsTable } from "./facts";

/** The list topics a member chooses (Q2: 1). Kept in sync with the SQL CHECKs. */
export const EMAIL_LIST_TOPICS = ["fact_of_the_day", "product_news"] as const;
export type EmailListTopic = (typeof EMAIL_LIST_TOPICS)[number];

/** Where a change of choice came from. Kept in sync with the SQL CHECK. */
export const EMAIL_CHOICE_SOURCES = [
  "signup",
  "profile",
  "unsubscribe_link",
  "mail_client_one_click",
  "complaint",
  "hard_bounce",
] as const;
export type EmailChoiceSource = (typeof EMAIL_CHOICE_SOURCES)[number];

/**
 * The current choice per (member, topic). A member with no row for a topic is
 * off: absence never means on.
 */
export const emailListChoicesTable = pgTable("email_list_choices", {
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  topic: varchar("topic", { length: 32 }).notNull(),
  subscribed: boolean("subscribed").notNull(),
  source: varchar("source", { length: 32 }).notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.topic] }),
  check("email_list_choices_topic_check", sql`(${t.topic})::text = ANY (ARRAY['fact_of_the_day'::text, 'product_news'::text])`),
  check("email_list_choices_source_check", sql`(${t.source})::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text])`),
  index("idx_email_list_choices_topic_on").on(t.topic).where(sql`${t.subscribed}`),
]);

/** Every change of a choice, append-only: what makes a list email's consent attributable. */
export const emailListChoiceHistoryTable = pgTable("email_list_choice_history", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  topic: varchar("topic", { length: 32 }).notNull(),
  subscribed: boolean("subscribed").notNull(),
  source: varchar("source", { length: 32 }).notNull(),
  /** The sign-up wording version, where the source is `signup`. */
  wordingVersion: varchar("wording_version", { length: 40 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("email_list_choice_history_topic_check", sql`(${t.topic})::text = ANY (ARRAY['fact_of_the_day'::text, 'product_news'::text])`),
  check("email_list_choice_history_source_check", sql`(${t.source})::text = ANY (ARRAY['signup'::text, 'profile'::text, 'unsubscribe_link'::text, 'mail_client_one_click'::text, 'complaint'::text, 'hard_bounce'::text])`),
  index("idx_email_list_choice_history_user").on(t.userId, t.createdAt),
  index("idx_email_list_choice_history_changed").on(t.createdAt),
]);

/** The token kinds. `member_list` is issued for one (member, address) association; `invite` (increment 4) for a bare address. */
export const EMAIL_TOKEN_KINDS = ["member_list", "invite"] as const;
export type EmailTokenKind = (typeof EMAIL_TOKEN_KINDS)[number];

/**
 * The stored random credential an email's unsubscribe link carries: one per
 * (kind, normalised address). A `member_list` token also names the member it
 * was issued for, and authorises only that member's list choices while the
 * address is still theirs; issuing for another member at the same address
 * replaces the token, so an old link stops working.
 */
export const emailAddressTokensTable = pgTable("email_address_tokens", {
  id: serial("id").primaryKey(),
  token: varchar("token", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  addressNormalized: varchar("address_normalized", { length: 320 }).notNull(),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("UQ_email_address_tokens_token").on(t.token),
  uniqueIndex("UQ_email_address_tokens_kind_address").on(t.kind, t.addressNormalized),
  check("email_address_tokens_kind_check", sql`(${t.kind})::text = ANY (ARRAY['member_list'::text, 'invite'::text])`),
  check("email_address_tokens_member_shape_check", sql`(${t.kind} = 'member_list') = (${t.userId} IS NOT NULL)`),
]);

export type EmailListChoice = typeof emailListChoicesTable.$inferSelect;

/**
 * Fact of the Day's send record (launch Phase 12, increment 2): one row per New
 * York send day, written in the transaction that queues the day's emails. The
 * picker reads it to leave out facts sent in the previous 30 days; its primary
 * key makes a second batch for the same day fail whole. Migration 0195.
 */
export const factOfTheDaySendsTable = pgTable("fact_of_the_day_sends", {
  /** The America/New_York calendar day of the send, as YYYY-MM-DD. */
  sendDay: date("send_day", { mode: "string" }).primaryKey(),
  /** Null once the fact is deleted: the day stays sent. */
  factId: integer("fact_id").references(() => factsTable.id, { onDelete: "set null" }),
  queued: integer("queued").notNull(),
  skipped: integer("skipped").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("idx_fact_of_the_day_sends_fact").on(t.factId, t.sendDay),
]);
