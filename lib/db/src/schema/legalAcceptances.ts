/**
 * @purpose The record of which version of the Terms and the Privacy page each account agreed to, and when (launch Phase 14, increment 4; plan S-b), and of each photo a member confirmed before it was sent anywhere (increment 5): one row per acceptance, never overwritten, so a re-acceptance after a version change keeps the earlier one as evidence. The verified-actor gate reads only "has a terms and a privacy row at a version that counts"; a photo's reuse reads only "has a photo row for this upload".
 * @subsystem accounts-auth
 */
import { sql } from "drizzle-orm";
import { index, pgTable, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * Append-only by convention: the code has no update or delete path for it
 * (only the account's own deletion, by cascade). Nothing in the database
 * refuses an UPDATE; that is said here rather than implied (plan, *Data
 * Model*).
 */
export const legalAcceptancesTable = pgTable("legal_acceptances", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  /** One of LEGAL_ACCEPTANCE_DOCUMENTS or PHOTO_CONFIRMATION_DOCUMENTS; a CHECK (0162, widened in 0182) keeps it so (declared there only, as support_requests' are). */
  document: varchar("document", { length: 20 }).notNull(),
  /** The document's `version` from `docs/legal/<document>.md`, which names exactly one text. */
  version: varchar("version", { length: 40 }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * For a photo confirmation, the stored object path of the photo it covers
   * (migration 0182); NULL for the Terms and the Privacy page. No foreign key:
   * it is written before the photo reaches any outside service, so an upload
   * the moderation scans refuse keeps its confirmation and never gets an
   * upload row. A CHECK in 0182 ties a photo document to a non-NULL path.
   */
  uploadObjectPath: text("upload_object_path"),
}, (t) => [
  // One row per (account, document, version) for the Terms and the Privacy
  // page: accepting a version twice adds nothing, and a new version is a new
  // row beside the old.
  uniqueIndex("idx_legal_acceptances_user_document").on(t.userId, t.document, t.version).where(sql`${t.uploadObjectPath} IS NULL`),
  // The lookup for every reader keyed by account: the per-request Terms
  // check names no upload condition, so it cannot use the partial index
  // above; nor can the cascade from users (migration 0182, PR #1371 round 3).
  index("idx_legal_acceptances_user_lookup").on(t.userId, t.document, t.version),
  // One confirmation per (photo, document, wording version).
  uniqueIndex("idx_legal_acceptances_upload").on(t.uploadObjectPath, t.document, t.version).where(sql`${t.uploadObjectPath} IS NOT NULL`),
]);

/** The documents an account accepts: it agrees to the Terms and acknowledges the Privacy page. Kept in sync with the CHECK in 0162. */
export const LEGAL_ACCEPTANCE_DOCUMENTS = ["terms", "privacy"] as const;
export type LegalAcceptanceDocument = (typeof LEGAL_ACCEPTANCE_DOCUMENTS)[number];

/**
 * A photo's confirmation (launch Phase 14, increment 5): `photo` for a
 * member's own photo (of themselves or their own pet), `friend_photo` for a
 * photo of someone else uploaded for one Overhype. Kept in sync with the CHECK
 * in 0182.
 */
export const PHOTO_CONFIRMATION_DOCUMENTS = ["photo", "friend_photo"] as const;
export type PhotoConfirmationDocument = (typeof PHOTO_CONFIRMATION_DOCUMENTS)[number];

export type LegalAcceptance = typeof legalAcceptancesTable.$inferSelect;
