import { pgTable, bigserial, bigint, varchar, text, timestamp, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * A member's permission for an administrator to look at their account as
 * them (migration 0221; plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md,
 * increment 5, "Sign in as a member"). Asked by one admin from Admin → Users,
 * open 7 days; the member's Allow, submitted from the emailed link's page,
 * opens 24 hours of access; the Stop link in the confirmation ends it. A newer
 * request replaces an older unanswered one. Its rows are History's record of
 * the ask, the approval, the stop and the expiry (lib/adminMemberSupport.ts).
 *
 * Tokens are stored as SHA-256 hashes, never raw. Removed with the member's
 * account (cascade) and explicitly by the purge.
 */
export const supportAccessGrantsTable = pgTable("support_access_grants", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  memberId: varchar("member_id", { length: 255 }).notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  /** The admin who asked; the grant is bound to them. Null once that admin's account is gone. */
  adminId: varchar("admin_id", { length: 255 }).references(() => usersTable.id, { onDelete: "set null" }),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  /** The request is answerable until then (7 days). */
  requestExpiresAt: timestamp("request_expires_at", { withTimezone: true }).notNull(),
  /** SHA-256 of the Allow link's token. */
  allowTokenHash: text("allow_token_hash").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  /** Access lasts until then (24 hours from approval). */
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }),
  /** SHA-256 of the Stop link's token, minted at approval. */
  stopTokenHash: text("stop_token_hash"),
  stoppedAt: timestamp("stopped_at", { withTimezone: true }),
  /** `member` (the Stop link) or `replaced` (a newer request replaced this unanswered one). */
  stoppedBy: varchar("stopped_by", { length: 16 }),
}, (t) => [
  index("IDX_support_access_grants_member").on(t.memberId, t.requestedAt),
  uniqueIndex("UQ_support_access_grants_allow_token").on(t.allowTokenHash),
  uniqueIndex("UQ_support_access_grants_stop_token").on(t.stopTokenHash),
]);

/**
 * One viewing of a member's account by an administrator under a grant
 * (migration 0221; plan increment 5). Created pending when the admin starts
 * it, with a support credential (hash stored) separate from any session;
 * live once a request carrying that credential is answered as the member,
 * at which moment the admin's authorising session is parked here, out of
 * `sessions`, so it authenticates nothing until Exit restores it. Ends at
 * `hard_end_at` (30 minutes) or earlier, with `end_reason`.
 */
export const supportViewingsTable = pgTable("support_viewings", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  grantId: bigint("grant_id", { mode: "number" }).notNull().references(() => supportAccessGrantsTable.id, { onDelete: "cascade" }),
  memberId: varchar("member_id", { length: 255 }).notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  operatorId: varchar("operator_id", { length: 255 }).references(() => usersTable.id, { onDelete: "set null" }),
  /** SHA-256 of the session id of the admin session that started it. */
  authorisingSessionHash: text("authorising_session_hash").notNull(),
  /** SHA-256 of the support credential. */
  credentialHash: text("credential_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** When it went live: the first request with the credential was answered as the member. */
  startedAt: timestamp("started_at", { withTimezone: true }),
  hardEndAt: timestamp("hard_end_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  endReason: varchar("end_reason", { length: 32 }),
  /** The parked admin session's data and expiry, held here while live; cleared when restored or destroyed. */
  parkedSession: jsonb("parked_session"),
  parkedExpire: timestamp("parked_expire"),
  restoredAt: timestamp("restored_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("UQ_support_viewings_credential").on(t.credentialHash),
  index("IDX_support_viewings_member").on(t.memberId, t.createdAt),
  index("IDX_support_viewings_operator").on(t.operatorId),
]);

export type SupportAccessGrant = typeof supportAccessGrantsTable.$inferSelect;
export type SupportViewing = typeof supportViewingsTable.$inferSelect;
