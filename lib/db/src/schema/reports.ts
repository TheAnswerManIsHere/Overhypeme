import { pgTable, bigserial, bigint, text, varchar, boolean, integer, timestamp, jsonb, index, uniqueIndex, check, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";

/**
 * Reports and restrictions (launch Phase 9, increment 2; migration 0202).
 *
 * A target is named by (kind, key), never by a foreign key to the content
 * row: reports, restrictions, claims and handling copies outlive the content
 * they name (Q13). The key is the content's own key as text — an Overhype's id, an
 * AI Image's `user_ai_images.id`, an upload's object path, a fact's id, a
 * comment's id.
 */
export const REPORT_TARGET_KINDS = ["overhype", "ai_image", "photo", "fact", "comment"] as const;
export type ReportTargetKind = typeof REPORT_TARGET_KINDS[number];

/** David's seven categories (Q2: 1). */
export const REPORT_CATEGORIES = ["spam", "harassment", "sexual_violent", "minor", "about_me", "copyright", "other"] as const;
export type ReportCategory = typeof REPORT_CATEGORIES[number];

/** Anyone may report in these, signed in or not, behind Turnstile (Q4: 2). */
export const LEGAL_REPORT_CATEGORIES = ["minor", "about_me", "copyright"] as const satisfies readonly ReportCategory[];

export const REPORT_STATUSES = ["open", "awaiting_handoff", "closed"] as const;
export type ReportStatus = typeof REPORT_STATUSES[number];

/** `same_photo`: the uploader's other pictures from a photo file an upheld "that's me" report refused (migration 0218, Q51: 1). */
export const RESTRICTION_CAUSES = ["report", "member_threshold", "known_copy", "child_safety", "same_photo"] as const;
export type RestrictionCause = typeof RESTRICTION_CAUSES[number];

export const contentReportsTable = pgTable("content_reports", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  targetKind: varchar("target_kind", { length: 10 }).notNull().$type<ReportTargetKind>(),
  targetKey: text("target_key").notNull(),
  /** Who owned the item and what it showed, as of intake. */
  targetSnapshot: jsonb("target_snapshot").notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  category: varchar("category", { length: 20 }).notNull().$type<ReportCategory>(),
  /** "It's a picture of me": the "intimate or sexual" tick. */
  intimate: boolean("intimate").notNull().default(false),
  intake: varchar("intake", { length: 10 }).notNull().$type<"member" | "legal">(),
  reporterUserId: varchar("reporter_user_id").references(() => usersTable.id, { onDelete: "set null" }),
  /** Legal reporters' contact details; cleared 3 years after closure (Q13). */
  reporterName: text("reporter_name"),
  reporterEmail: text("reporter_email"),
  reporterContactClearedAt: timestamp("reporter_contact_cleared_at", { withTimezone: true }),
  /** Keyed hashes of the reporter's address and network, never the address. */
  reporterAddressHash: varchar("reporter_address_hash", { length: 64 }),
  reporterNetworkHash: varchar("reporter_network_hash", { length: 64 }),
  details: text("details"),
  form: jsonb("form").notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  status: varchar("status", { length: 20 }).notNull().default("open").$type<ReportStatus>(),
  /** Intimate image only: 48 clock hours from receipt (Q3: 1, Q6: 1). */
  deadlineAt: timestamp("deadline_at", { withTimezone: true }),
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
  realertsSent: integer("realerts_sent").notNull().default(0),
  knownCopies: jsonb("known_copies").notNull().default(sql`'[]'::jsonb`).$type<KnownCopy[]>(),
  /**
   * Intimate image only: whether its match hashes are recorded (#1635). NULL
   * is pending, retried inside the copy-matching boundary; `unmatchable`
   * means no stored file of its target has a recoverable hash.
   */
  hashState: varchar("hash_state", { length: 12 }).$type<ReportHashState | null>(),
  /** Involves a minor: the one audited "view to assess". */
  assessedAt: timestamp("assessed_at", { withTimezone: true }),
  assessedBy: varchar("assessed_by").references(() => usersTable.id, { onDelete: "set null" }),
  /** The child-safety case this report was handed to. */
  quarantineId: bigint("quarantine_id", { mode: "number" }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closedBy: varchar("closed_by").references(() => usersTable.id, { onDelete: "set null" }),
  resolution: varchar("resolution", { length: 30 }).$type<ReportResolution>(),
  resolutionNote: text("resolution_note"),
  reporterNotifiedAt: timestamp("reporter_notified_at", { withTimezone: true }),
  ownerNotifiedAt: timestamp("owner_notified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("content_reports_target_kind_chk", sql`${t.targetKind} IN ('overhype','ai_image','photo','fact','comment')`),
  check("content_reports_category_chk", sql`${t.category} IN ('spam','harassment','sexual_violent','minor','about_me','copyright','other')`),
  check("content_reports_intake_chk", sql`${t.intake} IN ('member','legal')`),
  check("content_reports_status_chk", sql`${t.status} IN ('open','awaiting_handoff','closed')`),
  uniqueIndex("uq_content_reports_member_once").on(t.reporterUserId, t.targetKind, t.targetKey, t.category).where(sql`reporter_user_id IS NOT NULL`),
  index("idx_content_reports_target").on(t.targetKind, t.targetKey),
  index("idx_content_reports_open").on(t.createdAt).where(sql`status <> 'closed'`),
  index("idx_content_reports_address").on(t.reporterAddressHash).where(sql`reporter_address_hash IS NOT NULL`),
  check("content_reports_hash_state_chk", sql`${t.hashState} IS NULL OR ${t.hashState} IN ('recorded','unmatchable')`),
  index("idx_content_reports_hash_pending").on(t.id).where(sql`hash_state IS NULL AND category = 'about_me' AND intimate`),
  index("idx_content_reports_intimate_copies").using("gin", sql`${t.knownCopies} jsonb_path_ops`).where(sql`category = 'about_me' AND intimate`),
]);

export type ReportHashState = "recorded" | "unmatchable";

/**
 * The sha256 of each stored file of an intimate-image report's target,
 * recorded at intake (#1635; migration 0220): what an arriving upload or Overhype
 * is matched on, after the original is gone as before.
 */
export const reportMatchHashesTable = pgTable("report_match_hashes", {
  reportId: bigint("report_id", { mode: "number" }).notNull().references(() => contentReportsTable.id, { onDelete: "cascade" }),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.reportId, t.sha256] }),
  index("idx_report_match_hashes_sha256").on(t.sha256),
]);

export interface KnownCopy {
  kind: ReportTargetKind;
  key: string;
  /**
   * `exact` — the same picture; `embeds` — an Overhype or AI Image built on it;
   * `source` — the Someone Else AI Image a reported Overhype was built on
   * (increment 4 of PLAN_FRIEND_PHOTO_PROTECTIONS.md).
   */
  why: "exact" | "embeds" | "source";
  /**
   * When it was found (#1635): at intake, while the report was open, or
   * after it was upheld. Absent on entries written before #1635, which read
   * as `receipt`.
   */
  found?: "receipt" | "before_decision" | "after_decision";
  foundAt?: string;
}

/**
 * How David closed a report. `upheld` keeps its restriction (nothing is
 * destroyed); `dismissed` lifts it; `child_safety` handed it to the
 * manual child-safety path; `not_child_safety` released the hold.
 */
export const REPORT_RESOLUTIONS = ["upheld", "dismissed", "child_safety", "not_child_safety"] as const;
export type ReportResolution = typeof REPORT_RESOLUTIONS[number];

export const contentRestrictionsTable = pgTable("content_restrictions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  targetKind: varchar("target_kind", { length: 10 }).notNull().$type<ReportTargetKind>(),
  targetKey: text("target_key").notNull(),
  cause: varchar("cause", { length: 20 }).notNull().$type<RestrictionCause>(),
  reportId: bigint("report_id", { mode: "number" }).references(() => contentReportsTable.id, { onDelete: "set null" }),
  placedBy: varchar("placed_by").references(() => usersTable.id, { onDelete: "set null" }),
  placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
  liftedAt: timestamp("lifted_at", { withTimezone: true }),
  liftedBy: varchar("lifted_by").references(() => usersTable.id, { onDelete: "set null" }),
  liftReason: text("lift_reason"),
}, (t) => [
  check("content_restrictions_target_kind_chk", sql`${t.targetKind} IN ('overhype','ai_image','photo','fact','comment')`),
  check("content_restrictions_cause_chk", sql`${t.cause} IN ('report','member_threshold','known_copy','child_safety','same_photo')`),
  index("idx_content_restrictions_active").on(t.targetKind, t.targetKey).where(sql`lifted_at IS NULL`),
  index("idx_content_restrictions_report_active").on(t.reportId).where(sql`lifted_at IS NULL`),
  uniqueIndex("uq_content_restrictions_active").on(t.targetKind, t.targetKey, t.cause, sql`(COALESCE(report_id, 0))`).where(sql`lifted_at IS NULL`),
]);

export const preservationClaimsTable = pgTable("preservation_claims", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  targetKind: varchar("target_kind", { length: 10 }).notNull().$type<ReportTargetKind>(),
  targetKey: text("target_key").notNull(),
  reportId: bigint("report_id", { mode: "number" }).references(() => contentReportsTable.id, { onDelete: "set null" }),
  /** `copy`: satisfied by a handling copy. `hold`: involves a minor; released only by David. */
  kind: varchar("kind", { length: 10 }).notNull().$type<"copy" | "hold">(),
  /** Where the claimed material lives, recorded at intake; still names it after the row is gone. */
  material: jsonb("material").notNull().default(sql`'{}'::jsonb`).$type<ClaimMaterial>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  satisfiedAt: timestamp("satisfied_at", { withTimezone: true }),
  /** The material was verifiably gone when the claim was placed. */
  unavailableAt: timestamp("unavailable_at", { withTimezone: true }),
  lastError: text("last_error"),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  releasedBy: varchar("released_by").references(() => usersTable.id, { onDelete: "set null" }),
}, (t) => [
  check("preservation_claims_kind_chk", sql`${t.kind} IN ('copy','hold')`),
  index("idx_preservation_claims_blocking").on(t.targetKind, t.targetKey)
    .where(sql`released_at IS NULL AND satisfied_at IS NULL AND unavailable_at IS NULL`),
]);

export interface ClaimMaterial {
  /** Every stored file of the item: a picture, its marked copy. */
  objectPaths?: string[];
  /** A fact's or comment's text. */
  text?: string;
  ownerId?: string | null;
}

export const handlingCopiesTable = pgTable("handling_copies", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  claimId: bigint("claim_id", { mode: "number" }).notNull().references(() => preservationClaimsTable.id, { onDelete: "restrict" }),
  reportId: bigint("report_id", { mode: "number" }).references(() => contentReportsTable.id, { onDelete: "set null" }),
  targetKind: varchar("target_kind", { length: 10 }).notNull().$type<ReportTargetKind>(),
  targetKey: text("target_key").notNull(),
  /** Picture bytes under the restricted prefix, or the text itself. */
  objectPath: text("object_path"),
  /** The stored file this copy was made from (migration 0239): a maxed AI Image's two versions stay distinct evidence. Null on copies made before it. */
  sourcePath: text("source_path"),
  contentType: varchar("content_type", { length: 60 }),
  textContent: text("text_content"),
  ownerSnapshot: jsonb("owner_snapshot").notNull().default(sql`'{}'::jsonb`).$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Empty while the matter is open; set at closure on the Q13 schedule. */
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  /** Child safety governs this copy; no ordinary path reads or releases it. */
  childSafetyQuarantineId: bigint("child_safety_quarantine_id", { mode: "number" }),
  destroyedAt: timestamp("destroyed_at", { withTimezone: true }),
}, (t) => [
  check("handling_copies_has_material", sql`${t.destroyedAt} IS NOT NULL OR ${t.objectPath} IS NOT NULL OR ${t.textContent} IS NOT NULL`),
  index("idx_handling_copies_target").on(t.targetKind, t.targetKey),
  index("idx_handling_copies_due").on(t.expiresAt).where(sql`destroyed_at IS NULL AND expires_at IS NOT NULL`),
]);

export type ContentReport = typeof contentReportsTable.$inferSelect;
export type ContentRestriction = typeof contentRestrictionsTable.$inferSelect;
export type PreservationClaim = typeof preservationClaimsTable.$inferSelect;
export type HandlingCopy = typeof handlingCopiesTable.$inferSelect;

/**
 * The keys of a legal report's `form` that identify the reporter, beside its
 * `reporter_name` and `reporter_email` columns: the typed signature (a full
 * name), whom they act for, the account they were signed in as, and a
 * copyright complainant's postal address and telephone (launch Phase 9,
 * increment 3). Cleared
 * with the name and email (Q13: 3 years after the report closes), and the
 * account link when that account is deleted (Codex, PR #1517 round 7).
 */
export const REPORTER_IDENTITY_FORM_KEYS = ["signature", "onBehalfOf", "signedInAs", "address", "phone"] as const;
