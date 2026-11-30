/**
 * @purpose The record of which version of the Terms and the Privacy page each account agreed to, and when (launch Phase 14, increment 4; plan S-b), and of each photo confirmation, against the upload it covers (increment 5): one row per acceptance, never overwritten, so a re-acceptance after a version change keeps the earlier one as evidence. The verified-actor gate reads only "has a row at the current version"; a photo's use reads "has a row for this upload".
 * @subsystem accounts-auth
 */
import { isNotNull, isNull } from "drizzle-orm";
import { pgTable, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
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
  /** One of LEGAL_ACCEPTANCE_DOCUMENTS or PHOTO_CONFIRMATION_DOCUMENTS; a CHECK (0162, widened by 0180) keeps it so (declared there only, as support_requests' are). */
  document: varchar("document", { length: 20 }).notNull(),
  /** The document's `version` from `docs/legal/<document>.md`, which names exactly one text. */
  version: varchar("version", { length: 40 }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * The upload a photo confirmation covers (`/objects/<subPath>`); null for
   * the Terms and Privacy. A plain string, not a foreign key: it is written
   * before the photo is stored, stays when the upload is rejected, and
   * outlives the photo (migration 0180). A CHECK there ties it to the photo
   * document kinds.
   */
  uploadPath: varchar("upload_path", { length: 512 }),
}, (t) => [
  // One row per (account, document, version) for the Terms and Privacy:
  // accepting a version twice adds nothing, and a new version is a new row.
  uniqueIndex("idx_legal_acceptances_user_document").on(t.userId, t.document, t.version).where(isNull(t.uploadPath)),
  // One row per (account, photo, document, version) for photo confirmations.
  uniqueIndex("idx_legal_acceptances_user_upload").on(t.userId, t.uploadPath, t.document, t.version).where(isNotNull(t.uploadPath)),
]);

/** The documents an account accepts: it agrees to the Terms and acknowledges the Privacy page. Kept in sync with the CHECK in 0162. */
export const LEGAL_ACCEPTANCE_DOCUMENTS = ["terms", "privacy"] as const;
export type LegalAcceptanceDocument = (typeof LEGAL_ACCEPTANCE_DOCUMENTS)[number];

/** A photo confirmation's kinds: a photo of the member (or their own pet), or of someone else with permission. Kept in sync with the CHECK in 0180. */
export const PHOTO_CONFIRMATION_DOCUMENTS = ["photo_self", "photo_friend"] as const;
export type PhotoConfirmationDocument = (typeof PHOTO_CONFIRMATION_DOCUMENTS)[number];

export type LegalAcceptance = typeof legalAcceptancesTable.$inferSelect;
