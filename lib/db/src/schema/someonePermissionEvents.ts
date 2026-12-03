import { pgTable, bigserial, bigint, varchar, timestamp, index } from "drizzle-orm/pg-core";

/**
 * One Someone Else permission event (migration 0203; plan
 * docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, product intent 6; Q47: 1): the
 * member ticked "I know them personally, I have their permission, and they're
 * 18 or older" (or the pet-owner wording) for one Overhype. Written at
 * admission, in the transaction that admits the picture.
 *
 * Its one home. The account and the picture are plain values, never foreign
 * keys, so the event survives the account's purge and the deletion of the
 * picture and its fact. Never the photo, the friend's name or an email.
 * Deleted 3 years after `created_at` by the `retention-windows` job, and by
 * nothing else.
 */
export const someonePermissionEventsTable = pgTable("someone_permission_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** The account that ticked; a plain value, kept after the account is purged. */
  userId: varchar("user_id", { length: 255 }).notNull(),
  /** The picture (`image_prompt_attempts.id`) it was ticked for; a plain value. */
  attemptId: bigint("attempt_id", { mode: "number" }).notNull(),
  /** Which tick: "person" or "pet". */
  wording: varchar("wording", { length: 16 }).notNull(),
  /** The wording version the page showed (`SOMEONE_TICK.version`). */
  wordingVersion: varchar("wording_version", { length: 40 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_someone_permission_events_created_at").on(t.createdAt),
  index("IDX_someone_permission_events_attempt").on(t.attemptId),
]);

export type SomeonePermissionEvent = typeof someonePermissionEventsTable.$inferSelect;
