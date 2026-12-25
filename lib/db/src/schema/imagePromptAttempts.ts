import {
  pgTable, bigserial, integer, varchar, text, jsonb, timestamp, index, smallint, bigint, boolean,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { factsTable } from "./facts";
import { usersTable } from "./auth";
import { pendingReviewsTable } from "./reviews";
import { promptRecipeVersionsTable } from "./promptRecipes";

/**
 * Phase 2 — per-attempt image prompt generation metadata.
 *
 * Each row captures one render-time prompt-generation attempt: the inputs
 * (source-image analysis, identity policy, render controls), the snapshotted
 * fact enrichment, the engine-neutral visualPlan, the engine-specific
 * compiledPrompt, the subject/fact compatibility rating, and (when the
 * chained image_generation job completes) the path of the generated image.
 *
 * Lifecycle:
 *   1. `/overhypes/ai/:factId/generate-v2` inserts a row with `render_job_id`
 *      populated and `visual_plan` / `compiled_prompt` NULL.
 *   2. `image_prompt_generation` handler fills `visual_plan` +
 *      `compiled_prompt` + `subject_fact_compatibility` on success
 *      (or `error` on failure).
 *   3. `image_generation` handler (chained) fills
 *      `generated_image_object_path` once fal returns.
 *   4. The client polls `/overhypes/ai/renders/:render_job_id` which reads this
 *      row to surface status.
 *
 * See migration 0065.
 */
export const imagePromptAttemptsTable = pgTable("image_prompt_attempts", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  factId: integer("fact_id").notNull().references(() => factsTable.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  requestId: varchar("request_id", { length: 128 }),
  /**
   * A member's "make a picture" command identity (migration 0173, launch Phase 7
   * increment 2): unique per account, so a resent command returns the picture it
   * already made. Set only on a member's own picture; NULL on every other attempt.
   */
  memberRequestId: varchar("member_request_id", { length: 64 }),
  /** A hash of what that command asked for: a request id reused for a different picture is refused (migration 0173). */
  memberRequestFingerprint: varchar("member_request_fingerprint", { length: 64 }),
  /**
   * The name and pronouns a member's picture's Overhype caption was meant to carry
   * (migration 0176, plan PLAN_PHASE7_AI_PICTURE_FLOW.md): read back by the
   * picture's state so a picture returned to later hands the builder the right
   * name. NULL on every other attempt and on member pictures made before it.
   */
  memberCaption: jsonb("member_caption").$type<{ name: string; pronouns: string | null; chosen?: true }>(),
  /**
   * The visibility a member's picture is delivered with, frozen at admission
   * (migration 0178, plan PLAN_PHASE7_OVERHYPES.md §2). False for every one
   * admitted since 2026-12-24 (plan PLAN_ONE_BUILDER.md, Q6: 1); before then,
   * what the request chose, and NULL when it chose none: delivered private.
   */
  memberIsPublic: boolean("member_is_public"),
  /**
   * Who a member's AI Image draws, written by the server when the request is
   * admitted (migration 0179, plan PLAN_OVERHYPE_WHO.md): the full name and
   * pronouns, and whether it is the member, their pet or someone else. The
   * prompt identity is reduced from it. NULL on older attempts, which keep
   * their frozen prompt identity; `memberCaption` is never read in its place.
   */
  memberSubject: jsonb("member_subject").$type<{ kind: "me" | "pet" | "someone"; name: string; pronouns: string | null }>(),
  /** The Someone Else attestation the member gave: which wording, and when. */
  memberConsent: jsonb("member_consent").$type<{ wording: "person" | "pet"; at: string; version?: string }>(),
  /** The friend's photo (`upload_image_metadata.object_path`, purpose 'friend') this attempt draws from. */
  memberFriendUpload: text("member_friend_upload"),
  /**
   * Set only as the account is deleted, for a picture on a bought credit whose
   * cost is not recorded yet (migration 0245, Issue #2071): "returned" when it
   * failed and gave the credit back, else "paid". The credit rows that say so
   * go with the account, and the late cost still has to be counted correctly.
   */
  purgedSpend: varchar("purged_spend", { length: 8 }).$type<"paid" | "returned">(),
  /** The tracked engine copy of a stored photo drawn as Someone Else (migration 0181, plan PLAN_OVERHYPE_WHO_2.md). */
  memberReferenceUrl: text("member_reference_url"),
  memberReferenceCleanedAt: timestamp("member_reference_cleaned_at", { withTimezone: true }),
  memberReferenceCleanupError: text("member_reference_cleanup_error"),
  /** Whether the AI Image's marked copy carries "overhype.me" (Q41), frozen at admission; NULL on older attempts means drawn. */
  memberWatermark: boolean("member_watermark"),
  /** Parent client-poll handle (UUID). Set by /generate-v2 before enqueueing the prompt job. */
  renderJobId: varchar("render_job_id", { length: 64 }),
  /** "i2i" | "t2i" — derived from `subjectRenderMode`. */
  generationMode: varchar("generation_mode", { length: 8 }).notNull(),
  /** "human_identity_i2i" | "nonhuman_subject_i2i" | "t2i_fallback". */
  subjectRenderMode: varchar("subject_render_mode", { length: 32 }).notNull(),
  /** Non-null when the user explicitly overrode the analyzer's suggestion. */
  userSelectedSubjectRenderMode: varchar("user_selected_subject_render_mode", { length: 32 }),
  /** Populated when t2i_fallback was chosen despite a usable subject. */
  fallbackReason: text("fallback_reason"),
  targetEngine: varchar("target_engine", { length: 32 }).notNull(),
  sourceImageAnalysis: jsonb("source_image_analysis").notNull(),
  /** Denormalized for fast cache lookup against upload_image_metadata.arachnid_sha256_hex. */
  sourceImageSha256: varchar("source_image_sha256", { length: 64 }),
  identityPolicy: jsonb("identity_policy").notNull(),
  renderControls: jsonb("render_controls").notNull(),
  factEnrichmentSnapshot: jsonb("fact_enrichment_snapshot").notNull(),
  archetypeStrategyVersion: varchar("archetype_strategy_version", { length: 16 }).notNull(),
  /**
   * RENDERED fact text (subject/pronoun tokens resolved) the generator was
   * given. Frozen at insert time so a render is reproducible and never re-runs
   * the {NAME}/{SUBJ} template. NULL on rows created before migration 0070 —
   * the job handler renders those on the fly or fails with a clear legacy error.
   */
  renderedFactText: text("rendered_fact_text"),
  /** NULL until image_prompt_generation handler succeeds. */
  visualPlan: jsonb("visual_plan"),
  /** NULL until image_prompt_generation handler succeeds. */
  compiledPrompt: jsonb("compiled_prompt"),
  /** NULL until image_prompt_generation handler succeeds. */
  subjectFactCompatibility: jsonb("subject_fact_compatibility"),
  /** Non-null on failure — the safe, human-readable operational message. */
  error: text("error"),
  /**
   * Typed failure code for a DETERMINISTIC (terminal) prompt-generation
   * failure (§12) — e.g. `invalid_persisted_enrichment`, `style_snapshot_invalid`,
   * `required_budget_overflow`. NULL for a success or a transient/legacy failure
   * that carries only `error`. The poll payload returns this ALONGSIDE `error`
   * so the UI classifies by code instead of parsing a "code: message" string.
   * Both `error` and `error_code` are cleared when a later attempt succeeds.
   */
  errorCode: varchar("error_code", { length: 64 }),
  /** Populated by the image_generation handler when fal returns. */
  generatedImageObjectPath: text("generated_image_object_path"),
  // ── Moderation render-scenario metadata (migration 0076) ──────────────────
  // Non-null ONLY on moderation test-render attempts (the durable, server-side
  // source of truth for the Step-2 visual-review scenario grid). User-facing
  // render attempts leave all of these NULL. Presentation state (status, stale,
  // latest-for-scenario) is DERIVED at read time — never persisted — so it
  // can't drift from the current enrichment/config (see factRenderScenarios.ts).
  /** Links the attempt to the moderation review whose Step-2 grid owns it. */
  reviewId: integer("review_id").references(() => pendingReviewsTable.id, { onDelete: "set null" }),
  /** Scenario this attempt fulfils, e.g. "generic_t2i" | "i2i_male_default" | … (ScenarioKey). */
  reviewRenderScenarioKey: varchar("review_render_scenario_key", { length: 40 }),
  /** sha256 hex of the canonical render-affecting inputs — drives idempotency + staleness. */
  reviewRenderInputHash: varchar("review_render_input_hash", { length: 64 }),
  /** Version of the default reference asset used (for i2i scenarios), for stale detection. */
  reviewReferenceAssetVersion: varchar("review_reference_asset_version", { length: 32 }),
  /** Reference identity class used: "male" | "female" | "nonhuman_animal" (a pet). */
  reviewReferenceIdentityType: varchar("review_reference_identity_type", { length: 32 }),
  /** Groups the scenarios auto-enqueued in one default batch (debugging/audit). */
  reviewRenderBatchId: varchar("review_render_batch_id", { length: 64 }),
  // The eval harness's eight columns (migration 0081) were dropped by 0170.
  // ── Engine attribution (migration 0123, launch Phase 8) ───────────────────
  /**
   * The image engine that draws (or drew) this attempt, resolved once at
   * construction and never derived from today's configuration. Null only on a
   * row written by a release older than 0123 after it ran; such a release
   * routed by mode alone (see `legacyImageEngineIdForGenerationMode`). A
   * contract migration makes it NOT NULL once 0123's release is published.
   */
  actualImageEngineId: varchar("actual_image_engine_id", { length: 64 }),
  /**
   * The prompt recipe version this attempt compiles with (the prompt tuner;
   * migration 0134), chosen when it was queued so a later promotion never
   * changes queued work. Null is the baseline, today's wording.
   */
  recipeVersionId: bigint("recipe_version_id", { mode: "number" }).references(() => promptRecipeVersionsTable.id, { onDelete: "restrict" }),
  /** The endpoint settings the request builder chose (purpose, size, aspect), as sent. */
  requestSettings: jsonb("request_settings"),
  /**
   * The photoreal fallback (migration 0146; plan PLAN_NB_FALLBACK.md): set when
   * the routed engine refused this attempt on content grounds and it was
   * redrawn on the fallback engine. Written before the fallback runs and never
   * cleared, so it keeps the routed engine and the refusal after
   * `actual_image_engine_id` names the engine that drew the picture. Null when
   * the attempt never fell back.
   */
  engineFallback: jsonb("engine_fallback").$type<EngineFallbackRecord>(),
  /**
   * The gag this attempt drew (migration 0139). Null on every attempt made
   * before gags had their own table; those drew the fact's only gag, whose
   * content is in `fact_enrichment_snapshot`. The snapshot stays the exact
   * content rendered either way. A plain value, no foreign key: fact_gags
   * already points back here for its example, so a key both ways would make
   * the pair impossible to insert in either order. It can name a gag that no
   * longer exists: a removed gag's renders keep its id. Rejecting a
   * submission purges its never-approved fact, and these rows with it
   * (PLAN_RENDER_HISTORY.md D7); a rejected fact that does not qualify keeps
   * its renders, its gags discarded (PLAN_FACT_LIFECYCLE_REBUILD.md 1D).
   */
  gagId: bigint("gag_id", { mode: "number" }),
  /**
   * When a member's picture was delivered (migration 0180, plan
   * PLAN_DRAWING_SHOW.md): written once in the delivery transaction, never
   * moved. With `created_at` it is one timing sample for the engine the picture
   * was routed to. NULL on every other attempt, on undelivered ones, and on
   * pictures delivered before 0180. Never read from `updated_at`, which any
   * later write moves.
   */
  memberDeliveredAt: timestamp("member_delivered_at", { withTimezone: true }),
  /**
   * When the finished picture was looked at for its heads and bubbles
   * (migration 0256): written before the look is sent and never cleared, so a
   * recovered run does not ask, or pay, again. NULL when no look was made.
   */
  memberLookClaimedAt: timestamp("member_look_claimed_at", { withTimezone: true }),
  /**
   * What delivery actually did (migration 0231; Phase 17 plan 1, Amendment 1, D): publicly available at the
   * moment it was delivered, by the complete access rule, and the decided report under which it arrived
   * already removed (no foreign key: an audit reference). Written once in the delivery transaction. NULL on
   * every other attempt and on pictures delivered before 0231, read as "not recorded".
   */
  memberDeliveredPublic: boolean("member_delivered_public"),
  memberArrivalReportId: bigint("member_arrival_report_id", { mode: "number" }),
  /**
   * The typical time chosen for a member's picture when it was created
   * (migration 0180): the median and 90th percentile of its routed engine's
   * recent samples, in milliseconds. Written in the insert, never rewritten, so
   * the drawing screen's pacing cannot change under a picture in flight. NULL
   * when the engine had fewer than 10 samples, and on pictures made before 0180.
   */
  memberPacing: jsonb("member_pacing").$type<MemberPacing>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("IDX_ipa_fact_id").on(t.factId),
  index("IDX_ipa_member_reference_pending").on(t.id).where(sql`${t.memberReferenceUrl} IS NOT NULL AND ${t.memberReferenceCleanedAt} IS NULL`),
  index("IDX_ipa_member_friend_upload").on(t.memberFriendUpload).where(sql`${t.memberFriendUpload} IS NOT NULL`),
  index("IDX_ipa_user_id").on(t.userId),
  index("IDX_ipa_created_at").on(t.createdAt.desc()),
  // The Activity pass reads one span of deliveries at a time (migration 0233).
  index("IDX_ipa_member_delivered_at").on(t.memberDeliveredAt).where(sql`${t.memberDeliveredAt} IS NOT NULL`),
  index("IDX_ipa_subject_render_mode").on(t.subjectRenderMode),
  // Latest-attempt-per-scenario lookup for the moderation Step-2 grid.
  index("IDX_ipa_review_scenario_created").on(t.reviewId, t.reviewRenderScenarioKey, t.createdAt.desc()),
  // Idempotency lookup (has this exact input already been rendered for this review?).
  index("IDX_ipa_review_input_hash").on(t.reviewId, t.reviewRenderInputHash),
  // Latest attempt per gag and scenario (the per-gag render grid).
  index("IDX_ipa_gag_scenario_created").on(t.gagId, t.reviewRenderScenarioKey, t.createdAt.desc()),
  // Partial indexes for request_id / render_job_id (and the moderation-only
  // `WHERE review_id IS NOT NULL` partial) are declared in the migration SQL
  // only — drizzle-kit's partial-index detection is brittle.
]);

/**
 * `image_prompt_attempts.engine_fallback` (migration 0146). `preparing`: the
 * routed engine's refusal is recorded and the fallback prompt is being built;
 * `switched`: the attempt now draws on the fallback engine. No state returns
 * to the routed engine.
 */
/** A member picture's stored pacing (migration 0180): its routed engine's median and 90th-percentile wait, in milliseconds. */
export interface MemberPacing { medianMs: number; p90Ms: number }

export interface EngineFallbackRecord {
  state: "preparing" | "switched";
  routedEngineId: string;
  routedRecipeVersionId: number | null;
  refusedGenerationRequestId: number | null;
  refusedVendorRequestId: string | null;
  /** fal's own reason for the refusal. */
  reason: string;
  fallbackEngineId: string;
  fallbackRecipeVersionId: number | null;
  /** True when the attempt was queued before fallbacks were frozen at queue time, so they were resolved at the handover. */
  resolvedAtHandover: boolean;
  /** ISO time the refusal was recorded. */
  at: string;
}

export type ImagePromptAttempt = typeof imagePromptAttemptsTable.$inferSelect;
export type InsertImagePromptAttempt = typeof imagePromptAttemptsTable.$inferInsert;
