import { pgTable, bigserial, bigint, integer, varchar, text, jsonb, timestamp, index, check, numeric } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Image tracing (plan docs/plans/PLAN_IMAGE_TRACING.md; #905). Two tables,
 * written by `artifacts/api-server/src/lib/provenance/`, read by the admin
 * "Trace an image" screen.
 *
 * Neither table has a foreign key, deliberately: every reference is a plain
 * value, so deleting an Overhype, an upload, an attempt, a fact or an account can
 * never cascade into a record or null it. A record outlives its picture
 * (plan, Settled Decision 2). Only the retention purge
 * (`image_provenance.retention_days`, 0 = never) removes records.
 */

/** Who started the work: a member, an admin, nobody signed in, or unattended work. */
export const PROVENANCE_ACTOR_KINDS = ["member", "admin", "anonymous", "system"] as const;
export type ProvenanceActorKind = (typeof PROVENANCE_ACTOR_KINDS)[number];

/** Which code path called the vendor. */
export const GENERATION_PRODUCERS = [
  "product_render",
  "review_render",
  "eval_render",
  "comparison_cell",
  "engine_workbench",
  // A member's "Max it" run (migration 0239): an upscale of their finished AI Image.
  "picture_enlargement",
] as const;
export type GenerationProducer = (typeof GENERATION_PRODUCERS)[number];

/**
 * What we last learned about a vendor request (migration 0150, plan PLAN_JOB_RESUME.md §C/§D).
 * REFUSED: never sent, because paid AI work was paused (launch Phase 11, increment 4); nothing
 * was paid, nothing is collected, and the receipt repair records nothing for it.
 */
export const VENDOR_REQUEST_STATUSES = ["IN_QUEUE", "IN_PROGRESS", "COMPLETED", "FAILED", "LOST", "REFUSED"] as const;
export type VendorRequestStatus = (typeof VENDOR_REQUEST_STATUSES)[number];

/** Where a member-photo request's cleanup at the engine stands (migration 0215). */
export const VENDOR_CLEANUP_STATES = ["pending", "cleaned", "not_sent", "untraceable"] as const;
export type VendorCleanupState = (typeof VENDOR_CLEANUP_STATES)[number];

/**
 * The exact request a vendor received, persisted BEFORE it was submitted
 * (plan, Proposed Design: "Execution context, before the vendor is called"),
 * with the vendor's request id added when it returns. A storage-only retry or
 * a recovery reads this row; it never rebuilds the request from today's
 * configuration.
 */
export const imageGenerationRequestsTable = pgTable("image_generation_requests", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  producer: varchar("producer", { length: 24 }).notNull().$type<GenerationProducer>(),
  engineId: varchar("engine_id", { length: 64 }),
  endpointId: text("endpoint_id").notNull(),
  /** The input object exactly as submitted to the endpoint. */
  request: jsonb("request").notNull(),
  vendorRequestId: text("vendor_request_id"),
  /**
   * What we last learned about the vendor request (migration 0150, Issue #1000):
   * fal's IN_QUEUE / IN_PROGRESS / COMPLETED, or FAILED (a known failure, never
   * collected again) or LOST (receipt lost, not matched; the step was re-run).
   */
  vendorStatus: varchar("vendor_status", { length: 16 }).$type<VendorRequestStatus>(),
  vendorStatusAt: timestamp("vendor_status_at", { withTimezone: true }),
  attemptId: bigint("attempt_id", { mode: "number" }),
  /** A "Max it" run's submission: its run (`picture_enlargements.id`, migration 0239), a plain value. Recovery finds the run's request by this. */
  enlargementId: bigint("enlargement_id", { mode: "number" }),
  comparisonCellId: bigint("comparison_cell_id", { mode: "number" }),
  factId: integer("fact_id"),
  actorKind: varchar("actor_kind", { length: 12 }).notNull().$type<ProvenanceActorKind>(),
  actorUserId: varchar("actor_user_id"),
  /** The account's contact address at the time (David, 2026-11-10, Question 1). */
  actorEmail: text("actor_email"),
  /** Full source commit the submitting process was built from; null = unversioned run. */
  sourceCommit: varchar("source_commit", { length: 40 }),
  /** The commit's date and subject (the pull request title, for a squash merge), captured at build. */
  sourceCommitAt: timestamp("source_commit_at", { withTimezone: true }),
  sourceCommitTitle: text("source_commit_title"),
  deploymentId: text("deployment_id"),
  /**
   * What fal billed for this request, from its Billing Events API (migration
   * 0175, Issue #1304 D5): null until a lookup finds a bill.
   */
  billedUsd: numeric("billed_usd", { precision: 10, scale: 4 }),
  /** When a lookup last succeeded whose window covered this request; null = not checked yet. */
  billingCheckedAt: timestamp("billing_checked_at", { withTimezone: true }),
  /**
   * Set, in the same transaction, when this request's submission entered the
   * AI cost record (launch Phase 11, migration 0187). Carries no amount and no
   * pointer to the cost row: it only says "already counted", so the receipt
   * repair never counts a request twice, even after the cost row's request id
   * was blanked at the account's deletion.
   */
  costRecordedAt: timestamp("cost_recorded_at", { withTimezone: true }),
  /**
   * Engine cleanup of a request made with a member's photo (migration 0215;
   * plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8): null for every other
   * request. `pending` until its payload and generated files are deleted at
   * fal (`cleaned`); `not_sent` when fal never accepted it; `untraceable` when
   * its receipt was lost and nothing of ours can name it (api-server
   * lib/vendorCleanup.ts). This row is never deleted, so the obligation
   * outlives the picture, the fact and the account.
   */
  vendorCleanup: varchar("vendor_cleanup", { length: 12 }).$type<VendorCleanupState>(),
  vendorCleanupAttempts: integer("vendor_cleanup_attempts").notNull().default(0),
  vendorCleanupTriedAt: timestamp("vendor_cleanup_tried_at", { withTimezone: true }),
  vendorCleanupError: text("vendor_cleanup_error"),
  vendorCleanedAt: timestamp("vendor_cleaned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_igr_vendor_cleanup_pending").on(t.vendorCleanupTriedAt.asc().nullsFirst(), t.id).where(sql`vendor_cleanup = 'pending'`),
  index("IDX_igr_attempt_id").on(t.attemptId),
  index("IDX_igr_enlargement_id").on(t.enlargementId).where(sql`enlargement_id IS NOT NULL`),
  index("IDX_igr_comparison_cell_id").on(t.comparisonCellId),
  index("IDX_igr_vendor_request_id").on(t.vendorRequestId),
  index("IDX_igr_created_at").on(t.createdAt),
  check("image_generation_requests_producer_check", sql`((producer)::text = ANY (ARRAY[('product_render'::character varying)::text, ('review_render'::character varying)::text, ('eval_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('engine_workbench'::character varying)::text, ('picture_enlargement'::character varying)::text]))`),
  check("image_generation_requests_actor_kind_check", sql`((actor_kind)::text = ANY (ARRAY[('member'::character varying)::text, ('admin'::character varying)::text, ('anonymous'::character varying)::text, ('system'::character varying)::text]))`),
]);

export type ImageGenerationRequest = typeof imageGenerationRequestsTable.$inferSelect;

/** What a picture is. */
export const PROVENANCE_KINDS = [
  "ai_render",
  "comparison_cell",
  "workbench",
  "upload",
  "overhype_bake",
  "overhype_live",
  "preview",
  "download",
  // An AI Image's marked copy: its engine picture with "Made with AI" and the watermark drawn in (migration 0181).
  "ai_marked",
  // An AI Image's larger original, made by "Max it" from its untouched original (migration 0239).
  "ai_enlarged",
  // A screen-size copy of a stored picture, chained to its source's record (migration 0241).
  "screen_copy",
] as const;
export type ProvenanceKind = (typeof PROVENANCE_KINDS)[number];

/**
 * One row per picture produced, committed with the hash of exactly the bytes
 * that are then stored or sent, and never edited afterwards. Its id is a
 * random 52-bit integer (not sequential, so one id says nothing about another
 * or about volume; within JavaScript's exact-integer range) and is the opaque
 * id a file carries.
 */
export const imageProvenanceTable = pgTable("image_provenance", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  kind: varchar("kind", { length: 24 }).notNull().$type<ProvenanceKind>(),
  generationRequestId: bigint("generation_request_id", { mode: "number" }),
  /** The record of the picture this one was made from (an Overhype's background upload). */
  sourceProvenanceId: bigint("source_provenance_id", { mode: "number" }),
  actorKind: varchar("actor_kind", { length: 12 }).notNull().$type<ProvenanceActorKind>(),
  actorUserId: varchar("actor_user_id"),
  actorEmail: text("actor_email"),
  /** Lookup keys that outlive their rows: a link resolves through these. */
  overhypeSlug: varchar("overhype_slug", { length: 16 }),
  objectPath: text("object_path"),
  attemptId: bigint("attempt_id", { mode: "number" }),
  comparisonCellId: bigint("comparison_cell_id", { mode: "number" }),
  factId: integer("fact_id"),
  engineId: varchar("engine_id", { length: 64 }),
  /** What was true when the picture was made, by kind (prompt, caption, options, ...). */
  snapshot: jsonb("snapshot").notNull().default({}),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  mime: varchar("mime", { length: 32 }).notNull(),
  byteSize: integer("byte_size").notNull(),
  width: integer("width"),
  height: integer("height"),
  /** The invisible-watermark scheme, when one was embedded (increment 2). */
  watermarkScheme: varchar("watermark_scheme", { length: 32 }),
  sourceCommit: varchar("source_commit", { length: 40 }),
  /** The commit's date and subject (the pull request title, for a squash merge), captured at build. */
  sourceCommitAt: timestamp("source_commit_at", { withTimezone: true }),
  sourceCommitTitle: text("source_commit_title"),
  deploymentId: text("deployment_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_image_provenance_sha256").on(t.sha256),
  index("IDX_image_provenance_object_path").on(t.objectPath),
  index("IDX_image_provenance_overhype_slug").on(t.overhypeSlug),
  index("IDX_image_provenance_attempt_id").on(t.attemptId),
  index("IDX_image_provenance_comparison_cell_id").on(t.comparisonCellId),
  index("IDX_image_provenance_created_at").on(t.createdAt),
  index("IDX_image_provenance_generation_request_id").on(t.generationRequestId),
  check("image_provenance_kind_check", sql`((kind)::text = ANY (ARRAY[('ai_render'::character varying)::text, ('comparison_cell'::character varying)::text, ('workbench'::character varying)::text, ('upload'::character varying)::text, ('overhype_bake'::character varying)::text, ('overhype_live'::character varying)::text, ('preview'::character varying)::text, ('download'::character varying)::text, ('ai_marked'::character varying)::text, ('ai_enlarged'::character varying)::text, ('screen_copy'::character varying)::text]))`),
  check("image_provenance_actor_kind_check", sql`((actor_kind)::text = ANY (ARRAY[('member'::character varying)::text, ('admin'::character varying)::text, ('anonymous'::character varying)::text, ('system'::character varying)::text]))`),
]);

export type ImageProvenance = typeof imageProvenanceTable.$inferSelect;
