import { pgTable, text, serial, integer, varchar, timestamp, jsonb, boolean, index, numeric, check } from "drizzle-orm/pg-core";
import { isNotNull, isNull, sql } from "drizzle-orm";
import { factsTable } from "./facts";
import { usersTable } from "./auth";
import type { ReactionCounts } from "./reactions";

export const overhypesTable = pgTable("overhypes", {
  id: serial("id").primaryKey(),
  factId: integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
  templateId: varchar("template_id", { length: 50 }).notNull(),
  imageUrl: text("image_url").notNull(),
  permalinkSlug: varchar("permalink_slug", { length: 16 }).notNull().unique(),
  textOptions: jsonb("text_options"),
  /**
   * The background recipe the image route composes from (`stock` or `upload`).
   * Null means a stored image served from object storage: the Overhypes saved
   * before recipe rendering, including those once rendered on a gradient
   * template (deleted in Launch Phase 4, removal 5).
   */
  imageSource: jsonb("image_source"),
  /**
   * The Overhype embeds a Someone Else AI Image, so search engines are told not to
   * index it (migration 0204; plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
   * Decided at creation from the source's stored subject and kept with the Overhype,
   * so it outlives the source AI Image's deletion (Codex review, PR #1546).
   */
  searchExcluded: boolean("search_excluded").notNull().default(false),
  /**
   * User-specified background framing/pan transform for photo-backed Overhype
   * crops. Shape: `{ offsetX: number, offsetY: number }`. Persisted so
   * server-side renders, exports, and cached previews honor the creator's
   * chosen framing.
   */
  framingTransform: jsonb("framing_transform"),
  /**
   * The "include the Overhype.me watermark" choice the Overhype was saved with
   * (migration 0240; PLAN_PHASE17_MEME_MAXIT.md D6), written on every save
   * from that release. Null on an older Overhype, which "Max it" never redraws
   * (Q2: 1): its choice is not guessed.
   */
  watermark: boolean("watermark"),
  /** Whether this Overhype is visible in the public gallery. Non-legendary users always get true; legendary can set false. */
  isPublic: boolean("is_public").notNull().default(true),
  /** Flagged true if the uploaded image longest edge is below LOW_RES_THRESHOLD_PX (default 1500px). */
  isLowRes: boolean("is_low_res").notNull().default(false),
  /** Width in pixels of the processed/stored image (null for non-upload sources). */
  originalWidth: integer("original_width"),
  /** Height in pixels of the processed/stored image (null for non-upload sources). */
  originalHeight: integer("original_height"),
  /** File size in bytes of the processed/stored JPEG (null for non-upload sources). */
  uploadFileSizeBytes: integer("upload_file_size_bytes"),
  createdById: varchar("created_by_id").references(() => usersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** Soft-delete tombstone. NULL = live; non-NULL = deleted by creator. Row is kept for referential integrity. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /**
   * When an Overhype its owner deleted is destroyed: `deleted_at` + the restore
   * window (launch Phase 5, 0115). NULL on a live row, and on a tombstone from
   * before Phase 5, which is never restorable and never purged.
   */
  purgeAfter: timestamp("purge_after", { withTimezone: true }),
  /**
   * When the Overhype's JPEG was rendered from its recipe and stored at
   * `file_path` (0115, plan S16). NULL on a recipe Overhype not yet baked and
   * on a legacy Overhype stored as a file before recipes existed.
   */
  bakedAt: timestamp("baked_at", { withTimezone: true }),
  /**
   * Where its baked JPEG is in storage, `/objects/…` (0254). A file stored before the rename stays under the
   * old prefix, so its path is read here and never rebuilt from the slug. Always set on a baked row; NULL on
   * one with no file of its own yet, or a legacy one, whose file is looked for (`storedOverhypePath`).
   */
  filePath: text("file_path"),
  /** Aspect ratio of the Overhype canvas: "landscape" (16:9), "square" (1:1), or "portrait" (9:16). */
  aspectRatio: varchar("aspect_ratio", { length: 20 }).notNull().default("landscape"),
  /** Fact text as rendered at creation time (frozen — preserves the creator's name/pronouns forever). */
  renderedFactText: text("rendered_fact_text"),
  /** The sum of the five counted reactions (👎 excluded), kept by lib/reactions.ts in the write's transaction (0199). */
  reactionTotal: integer("reaction_total").notNull().default(0),
  // People holding any of the five counted reactions (0223): what the "top" sort ranks by.
  reactionPeople: integer("reaction_people").notNull().default(0),
  /** The five counted reactions' counts, `{ like, fire, laugh, love, mindblown }`, absent keys zero (0199). */
  reactionCounts: jsonb("reaction_counts").$type<ReactionCounts>().notNull().default({}),
  /** Moderation lifecycle: `live` (visible), `quarantined` (held back by automated checks), `rejected` (creation blocked). */
  status: varchar("status", { length: 20 }).notNull().default("live"),
  /** Free-form reason populated when status flips to `quarantined` (audit aid only). */
  quarantineReason: text("quarantine_reason"),
  /** Probability (0..1) returned by the NSFW classifier on the rendered output. */
  nsfwClassifierScore: numeric("nsfw_classifier_score", { precision: 6, scale: 4 }),
  /** The classifier's accept-and-tag flag; always false while the NSFW opt-in is withdrawn (launch Phase 5, S13). */
  isNsfw: boolean("is_nsfw").notNull().default(false),
  /** Who may see this once adult content exists (launch Phase 5, 0121): 'general' | 'adult'. Read by nothing yet. */
  audience: varchar("audience", { length: 10 }).notNull().default("general"),
  /**
   * Phase-3 analytics discriminant. Null = raw photo or stock or template.
   * 'pulid' = built from a PuLID-stylized image (face matched).
   * 'pulid_fallback_text' = PuLID was requested but no face was detected and the
   * builder fell through to the standard text-to-image generator.
   */
  imageTransform: varchar("image_transform", { length: 24 }),
  /**
   * Discriminator for the Overhype's primary artifact. Every live Overhype is "image";
   * "video" survives only on soft-deleted rows from before video was cut
   * (launch Phase 4, migration 0103, which also dropped the video columns).
   */
  artifactType: varchar("artifact_type", { length: 10 }).notNull().default("image"),
}, (table) => [
  index("IDX_overhypes_deleted_at").on(table.deletedAt).where(isNull(table.deletedAt)),
  index("IDX_overhypes_reaction_total").on(table.reactionTotal),
  index("IDX_overhypes_reaction_people").on(table.reactionPeople),
  index("IDX_overhypes_status").on(table.status),
  // A creator page's Overhypes, newest first (0203, launch Phase 6 increment 5).
  index("IDX_overhypes_created_by_id_id").on(table.createdById, table.id.desc()),
  index("IDX_overhypes_artifact_type").on(table.artifactType),
  index("IDX_overhypes_purge_after").on(table.purgeAfter).where(isNotNull(table.purgeAfter)),
  // The boot backfill's selection (lib/overhypeBake.ts): empty once every recipe Overhype is baked.
  index("IDX_overhypes_unbaked").on(table.id).where(sql`${table.bakedAt} IS NULL AND ${table.imageSource} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  // The Overhypes built on an AI Image (migration 0218; PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4).
  index("IDX_overhypes_image_source_ai_image").on(sql`(image_source->>'aiImageId')`).where(sql`image_source->>'aiImageId' IS NOT NULL`),
  // The Overhypes made from a photo (migration 0242; PLAN_PHASE17_MEME_MAXIT.md D5): a maxed photo's Overhypes.
  index("IDX_overhypes_image_source_upload_key").on(sql`(image_source->>'uploadKey')`).where(sql`image_source->>'uploadKey' IS NOT NULL`),
  check("overhypes_baked_file_check", sql`${table.bakedAt} IS NULL OR ${table.filePath} IS NOT NULL`),
  check("overhypes_audience_check", sql`${table.audience} IN ('general','adult')`),
  check(
    "overhypes_image_transform_chk",
    sql`${table.imageTransform} IS NULL OR ${table.imageTransform} IN ('pulid','pulid_fallback_text')`,
  ),
]);

export type Overhype = typeof overhypesTable.$inferSelect;

/** Metadata for user-uploaded images stored in object storage. */
export const uploadImageMetadataTable = pgTable("upload_image_metadata", {
  objectPath: text("object_path").primaryKey(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  isLowRes: boolean("is_low_res").notNull().default(false),
  fileSizeBytes: integer("file_size_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  /** Soft-delete by the owner (launch Phase 5, 0115). NULL = live. */
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /** When a deleted upload is destroyed: `deleted_at` + the restore window. NULL while live. */
  purgeAfter: timestamp("purge_after", { withTimezone: true }),
  /** Arachnid Shield classification (e.g. `csam`, `harmful-abusive-material`, `no-known-match`). */
  arachnidClassification: varchar("arachnid_classification", { length: 40 }),
  /** Match precision: `exact`, `near`, or null when no match. */
  arachnidMatchType: varchar("arachnid_match_type", { length: 10 }),
  /** SHA-1 base32 hash of the bytes Arachnid scanned. */
  arachnidSha1Base32: varchar("arachnid_sha1_base32", { length: 40 }),
  /** SHA-256 hex of the bytes Arachnid scanned. Doubles as a dedupe key for re-scans. */
  arachnidSha256Hex: varchar("arachnid_sha256_hex", { length: 64 }),
  /** When the Arachnid scan completed. NULL on rows uploaded before moderation shipped. */
  arachnidScannedAt: timestamp("arachnid_scanned_at", { withTimezone: true }),
  /** True when the user opted into nsfw mode and the classifier flagged the upload. */
  isNsfw: boolean("is_nsfw").notNull().default(false),
  /**
   * Task #507: when true, this upload is the user's current profile photo.
   * Enforced one-per-user via a partial unique index on (user_id) WHERE is_profile.
   * Set by POST /users/me/profile-image (which also updates users.profileImageUrl).
   */
  isProfile: boolean("is_profile").notNull().default(false),
  /**
   * Phase-3 lineage: 'pulid' for PuLID-stylized derivatives, 'pulid_fallback_text'
   * for derivatives produced when PuLID detected no face and fell through to the
   * standard text-to-image generator. NULL for raw user uploads.
   */
  transform: varchar("transform", { length: 24 }),
  /** For derivatives: the upload row this was generated from. NULL for raw uploads. */
  sourceObjectPath: text("source_object_path"),
  /** For derivatives: the fact this styling was tuned for. NULL for raw uploads. */
  factId: integer("fact_id"),
  /** For derivatives: stable hash of (model, params, prompt). Used as dedup key. */
  transformParamsHash: varchar("transform_params_hash", { length: 64 }),
  /**
   * Phase 2 — cached SourceImageAnalysis blob. Keyed by `arachnidSha256Hex`
   * (the natural per-byte hash already populated by the moderation scan).
   * Populated lazily by `analyzeSourceImage` on first call; invalidated
   * implicitly when `sourceImageAnalysisVersion` no longer matches
   * `SOURCE_IMAGE_ANALYZER_VERSION` from `@workspace/api-zod`.
   */
  sourceImageAnalysis: jsonb("source_image_analysis"),
  /** Analyzer version that produced `sourceImageAnalysis`. NULL when unanalyzed. */
  sourceImageAnalysisVersion: varchar("source_image_analysis_version", { length: 16 }),
  /**
   * The photo's subject check (migration 0177, plan PLAN_PHASE7_OVERHYPES.md
   * §1): 'pending' while it is queued or running, 'checked' once its verdict
   * is stored in `sourceImageAnalysis`, 'failed' when it could not run. NULL
   * when it was never asked. Written only by `lib/photoSubjectCheck.ts`.
   */
  subjectCheckState: varchar("subject_check_state", { length: 16 }),
  /** When the current check was asked: a `pending` older than the queue's limit reads as failed. */
  subjectCheckRequestedAt: timestamp("subject_check_requested_at", { withTimezone: true }),
  /**
   * When a check put back on purpose runs again: its account's AI work is
   * stopped until then (migration 0246, Issue #2071). Null for every other
   * check; a new request clears it.
   */
  subjectCheckDeferredUntil: timestamp("subject_check_deferred_until", { withTimezone: true }),
  /**
   * A friend's photo, uploaded for Someone Else (migration 0179, plan
   * PLAN_OVERHYPE_WHO.md): 'friend', or NULL for every other upload. A friend's
   * photo is used for that AI Image only, never listed, and cleaned up once it
   * closes. Written only by `lib/memberPictures/friendPhoto.ts`.
   */
  purpose: varchar("purpose", { length: 16 }).$type<"friend">(),
  friendDeadline: timestamp("friend_deadline", { withTimezone: true }),
  friendClosedAt: timestamp("friend_closed_at", { withTimezone: true }),
  friendLastAdmittedAt: timestamp("friend_last_admitted_at", { withTimezone: true }),
  friendReferenceUrl: text("friend_reference_url"),
  friendCleanedAt: timestamp("friend_cleaned_at", { withTimezone: true }),
  friendCleanupError: text("friend_cleanup_error"),
}, (t) => [
  index("IDX_uim_user_id").on(t.userId),
  index("IDX_uim_user_live").on(t.userId).where(isNull(t.deletedAt)),
  index("IDX_uim_purge_after").on(t.purgeAfter).where(isNotNull(t.purgeAfter)),
  index("IDX_uim_arachnid_sha256").on(t.arachnidSha256Hex),
  index("IDX_uim_user_transform_fact").on(t.userId, t.transform, t.factId),
  index("IDX_uim_pulid_dedup")
    .on(t.userId, t.factId, t.sourceObjectPath, t.transformParamsHash)
    .where(sql`${t.transform} = 'pulid'`),
  index("IDX_uim_friend_open").on(t.friendDeadline).where(sql`${t.purpose} = 'friend' AND ${t.friendCleanedAt} IS NULL`),
  check("uim_purpose_chk", sql`${t.purpose} IS NULL OR ${t.purpose} IN ('friend')`),
  check("uim_subject_check_state_chk", sql`${t.subjectCheckState} IS NULL OR ${t.subjectCheckState} IN ('pending','checked','failed')`),
  check(
    "uim_transform_chk",
    sql`${t.transform} IS NULL OR ${t.transform} IN ('pulid','pulid_fallback_text')`,
  ),
  // Self-FK source_object_path → object_path and fact_id → facts.id are
  // declared in the migration SQL only (drizzle's TS-side self-FK helper is
  // brittle and is not required for runtime queries).
]);

export type UploadImageMetadata = typeof uploadImageMetadataTable.$inferSelect;
export type InsertUploadImageMetadata = typeof uploadImageMetadataTable.$inferInsert;
