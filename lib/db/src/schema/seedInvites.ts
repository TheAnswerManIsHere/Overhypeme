/**
 * @purpose The Seed invites an admin sends (launch Phase 13, increment 4; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, migration 0209): one row per invite, holding only the hash of its link's token, its state and dates, and the invited address and name until the retention-windows job clears them.
 * @subsystem accounts-auth
 */
import { sql } from "drizzle-orm";
import { check, index, pgTable, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/** An invite's states. Kept in sync with the SQL CHECK. */
export const SEED_INVITE_STATUSES = ["sent", "opened", "joined", "revoked", "expired"] as const;
export type SeedInviteStatus = (typeof SEED_INVITE_STATUSES)[number];

/** The states in which an invite's link still works; one per address (the partial unique index). */
export const LIVE_SEED_INVITE_STATUSES = ["sent", "opened"] as const satisfies readonly SeedInviteStatus[];

export const seedInvitesTable = pgTable("seed_invites", {
  id: serial("id").primaryKey(),
  /** Normalised; null once the retention-windows job has cleared it. */
  email: varchar("email", { length: 320 }),
  /**
   * The invitee's names as the admin gave them (migration 0243, #1600): required on
   * every send since then, null on an invite sent before it, on an admission row,
   * and once the retention-windows job has cleared them with the address.
   */
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  /** sha256 (hex) of the link's 32 random bytes. */
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  status: varchar("status", { length: 16 }).notNull().$type<SeedInviteStatus>(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  joinedUserId: varchar("joined_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedBy: varchar("revoked_by").references(() => usersTable.id, { onDelete: "set null" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  sentBy: varchar("sent_by").references(() => usersTable.id, { onDelete: "set null" }),
  /** The email's "Don't send me these" credential; resolves to the address only while the address is kept. */
  blockToken: varchar("block_token", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("UQ_seed_invites_token_hash").on(t.tokenHash),
  uniqueIndex("UQ_seed_invites_block_token").on(t.blockToken),
  uniqueIndex("UQ_seed_invites_live_email").on(t.email).where(sql`((${t.status})::text = ANY (ARRAY['sent'::text, 'opened'::text]))`),
  index("idx_seed_invites_sent_at").on(t.sentAt),
  check("seed_invites_status_check", sql`((${t.status})::text = ANY (ARRAY['sent'::text, 'opened'::text, 'joined'::text, 'revoked'::text, 'expired'::text]))`),
  check("seed_invites_joined_check", sql`((((${t.status})::text = 'joined'::text) = (${t.joinedAt} IS NOT NULL)) AND ((${t.joinedUserId} IS NULL) OR ((${t.status})::text = 'joined'::text)))`),
  check("seed_invites_revoked_check", sql`(((${t.status})::text = 'revoked'::text) = (${t.revokedAt} IS NOT NULL))`),
  check("seed_invites_live_email_check", sql`((${t.email} IS NOT NULL) OR ((${t.status})::text <> ALL (ARRAY['sent'::text, 'opened'::text])))`),
]);

export type SeedInvite = typeof seedInvitesTable.$inferSelect;
