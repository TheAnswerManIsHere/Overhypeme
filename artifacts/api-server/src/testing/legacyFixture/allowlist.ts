/**
 * The legacy fixture's allowlist (Launch Phase 2, increment 5; #631; plan
 * `docs/plans/PLAN_PHASE2_INC5_LEGACY_FIXTURE.md`, D1–D2).
 *
 * Every table the schema exports is classified here, by Drizzle table object.
 * An included table names a rule for EVERY one of its columns — the mapped
 * type below is a full `Record`, so a column added to the schema fails the
 * typecheck until it is classified here, and a jsonb column can only carry a
 * `shape:` rule (or be dropped), so no unshaped JSON can be exported. An
 * excluded table names its class and is never queried. The exporter builds
 * its `SELECT` from these maps, addresses `public.<table>` only, and reads
 * nothing else.
 *
 * The schema index exports 58 tables; the two dead declarations in
 * `lib/db/src/schema/conversations.ts` / `messages.ts` are not exported, so no
 * code path — this one included — can read or write them.
 */
import * as schema from "@workspace/db/schema";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import { PgTable as PgTableClass } from "drizzle-orm/pg-core";

import type { ShapeName } from "./shapes";

/** Why a whole table never leaves the source. */
export type ExclusionClass =
  | "auth-state"
  | "job-state"
  | "child-safety"
  | "payment-obligation"
  | "runtime-state"
  | "telemetry"
  | "not-catalogue";

/** Synthetic generators the exporter knows (scrub.ts). */
export type SyntheticKind =
  | "email"
  | "first-name"
  | "last-name"
  | "display-name"
  | "true"
  | "verified-at-created"
  | "onboarded-at-created"
  | "adult-birth-date"
  | "stripe-customer"
  | "stripe-provider-ref"
  | "stripe-price"
  | "stripe-id"
  | "opaque-id"
  | "vendor-error"
  | "fixture-url"
  | "fixture-title"
  | "config-value";

/**
 * What happens to one column's value.
 *
 * - `keep` — copied as stored (structural values, counts, enums, timestamps).
 * - `map-user` — a user id, rewritten through the run's identity map (D3).
 * - `ref:<table>` — a pointer to another exported row, kept as stored (integer
 *   keys carry no identity); the exporter refuses a pointer whose target is
 *   absent from the export (D4, app-managed links).
 * - `fact-text` — template text, kept only on rows whose text is the live text
 *   of an active fact, placeholder otherwise (D4).
 * - `fact-derived` — `split_token_index` / `has_pronouns`: kept for a kept-text
 *   fact, recomputed from the placeholder otherwise (the real normaliser).
 * - `prose` — free text: a content-keyed placeholder; blank stays blank (D4).
 * - `rendered:overhype` / `rendered:attempt` — personalised text, re-rendered from
 *   the row's scrubbed template and its synthetic identity (D4).
 * - `embedding-if-kept` — kept for a kept-text fact, null otherwise.
 * - `rekey` — a hash of private bytes, re-keyed so equal inputs stay equal.
 * - `predicate-hash` — written by the exporter as a re-key, restored by the
 *   loader so the reader's freshness predicate answers as it did on the source.
 * - `media` — a storage reference, rewritten through the run's media map (D5).
 * - `overhype-route-url` — `/api/overhypes/<slug>/image`, built from the kept slug
 *   (createOverhypeRecord.ts:410); kept, and refused when it is anything else.
 * - `admin-label` — a human-readable actor label, rewritten to the mapped
 *   admin's synthetic name (D3).
 * - `synthetic:<kind>` — a generated value (scrub.ts).
 * - `null` — written as null.
 * - `drop` — not selected at all; the column takes its default on load.
 */
export type ScalarRule =
  | "keep"
  | "map-user"
  | `ref:${string}`
  | "fact-text"
  | "fact-derived"
  | "prose"
  | "rendered:overhype"
  | "rendered:attempt"
  | "embedding-if-kept"
  | "rekey"
  | "predicate-hash"
  | "media"
  | "overhype-route-url"
  | "admin-label"
  | `synthetic:${SyntheticKind}`
  | "null"
  | "drop";

export type JsonRule = `shape:${ShapeName}` | "null" | "drop";

type ColumnsOf<T extends PgTable> = T["_"]["columns"];
type RuleFor<C> = C extends { _: { columnType: "PgJsonb" } } ? JsonRule : ScalarRule;
type ColumnRules<T extends PgTable> = { [K in keyof ColumnsOf<T>]: RuleFor<ColumnsOf<T>[K]> };

export interface IncludedTable<T extends PgTable = PgTable> {
  kind: "include";
  table: T;
  columns: ColumnRules<T>;
  /** A SQL predicate over the source row (aliased `t`) that a row must satisfy to leave the source. */
  rowFilter?: string;
  /** One line on why the filter exists. */
  rowFilterReason?: string;
}

export interface ExcludedTable {
  kind: "exclude";
  table: PgTable;
  class: ExclusionClass;
  reason: string;
}

export type TableClassification = IncludedTable | ExcludedTable;

function include<T extends PgTable>(
  table: T,
  columns: ColumnRules<T>,
  filter?: { rowFilter: string; reason: string },
): IncludedTable {
  return {
    kind: "include",
    table,
    columns,
    ...(filter ? { rowFilter: filter.rowFilter, rowFilterReason: filter.reason } : {}),
  } as unknown as IncludedTable;
}

function exclude(table: PgTable, cls: ExclusionClass, reason: string): ExcludedTable {
  return { kind: "exclude", table, class: cls, reason };
}

const s = schema;

/**
 * The classification. Order is load order (foreign keys before their
 * dependants); excluded tables are listed after.
 */
export const LEGACY_FIXTURE_ALLOWLIST: readonly TableClassification[] = [
  // ── Catalogue configuration: product settings, kept verbatim ──────────────
  include(s.featureFlagsTable, { key: "keep", displayName: "keep", description: "keep", createdAt: "keep" }),
  include(s.tierFeaturePermissionsTable, { tier: "keep", featureKey: "ref:feature_flags", enabled: "keep", updatedAt: "keep" }),
  include(s.entitlementGridRevisionTable, { id: "keep", revision: "keep" }),
  include(s.lookStylesTable, {
    id: "keep", label: "keep", description: "keep", promptSuffix: "keep", promptSuffixReference: "keep",
    previewImagePath: "media", sortOrder: "keep", isActive: "keep",
    // Newer than the stored export (migration 0237): not read from it; the column takes its default, locked.
    membersOnly: "drop", createdAt: "keep", updatedAt: "keep",
  }),
  include(s.falPricingCacheTable, {
    endpointId: "keep", unitPrice: "keep", unit: "keep", currency: "keep", fetchedAt: "keep",
    createdAt: "keep", updatedAt: "keep",
  }),

  // ── People: identities become synthetic (D3) ─────────────────────────────
  include(s.usersTable, {
    id: "map-user",
    email: "synthetic:email",
    pendingEmail: "drop",
    firstName: "synthetic:first-name",
    lastName: "synthetic:last-name",
    displayName: "synthetic:display-name",
    // 0203: derived from the synthetic display name by 0203's backfill, replayed at load.
    handle: "drop",
    profileImageUrl: "media",
    // 0164: can record an admin's takedown of a real person's photo; the
    // fixture's people take the default (Google's picture allowed).
    noAutoPicture: "drop",
    // 0166: the page a sign-up came from, cleared at verification; per-account state.
    signupReturnTo: "drop",
    passwordHash: "drop",
    googleLinked: "keep",
    appleLinked: "keep",
    isAdmin: "keep",
    adminNotifications: "keep",
    disputeNotifications: "keep",
    mayTestPurchase: "keep",
    isActive: "keep",
    // 0120: a suspension is an admin's judgement about a real person, not catalogue data.
    suspendedAt: "null",
    suspendedReason: "null",
    suspendedBy: "map-user",
    // 0162: a refusal records a real person's under-age answer; the fixture's people are adults.
    ageRefusedAt: "null",
    adultVerifiedAt: "null",
    stripeCustomerId: "synthetic:stripe-customer",
    membershipTier: "keep",
    membershipValidUntil: "keep",
    // 0236: the redo's anniversary; not invented — the first recompute starts it.
    legendarySince: "null",
    pronouns: "keep",
    emailVerifiedAt: "synthetic:verified-at-created",
    // 0219: when they last signed in with a password; not invented.
    lastPasswordSignInAt: "null",
    // Launch Phase 5 (0114). The fixture's people are established accounts, so
    // each reads as onboarded at creation with an adult date of birth (a
    // synthetic one: a real date is personal data). No consent is invented.
    onboardingCompletedAt: "synthetic:onboarded-at-created",
    onboardingDraft: "null",
    // 0118: the fixture's people are established accounts, never abandoned registrations.
    registeredUnderOnboarding: "null",
    dateOfBirth: "synthetic:adult-birth-date",
    marketingConsentAt: "null",
    marketingConsentMethod: "null",
    marketingConsentWordingVersion: "null",
    monthlyGenerationLimitOverrideUsd: "keep",
    createdAt: "keep",
    updatedAt: "keep",
  }),
  include(s.adminConfigTable, {
    // Settings are kept verbatim, except that an address in one (the sender and reply-to settings) becomes synthetic.
    key: "keep", value: "synthetic:config-value", valueLabel: "keep",
    dataType: "keep", label: "keep", description: "keep", minValue: "keep", maxValue: "keep",
    isPublic: "keep", updatedAt: "keep", updatedById: "map-user",
  }),

  // ── The catalogue (D4) ───────────────────────────────────────────────────
  include(s.factsTable, {
    id: "keep",
    text: "fact-text",
    submittedById: "map-user",
    submitterDeletedAt: "keep",
    upvotes: "keep",
    downvotes: "keep",
    score: "keep",
    wilsonScore: "keep",
    commentCount: "keep",
    shareCount: "keep",
    // 0199: derived from the reaction rows, by 0199's replay at load.
    reactionCounts: "drop",
    // 0200: heat starts at zero; the fixture predates heat_events, so none is credited.
    heat: "drop",
    heatAt: "drop",
    hasPronouns: "fact-derived",
    isActive: "keep",
    // 0152: whether the fact was ever approved. The committed fixture predates
    // it; the loader derives it with 0152's own backfill after the rows land.
    approvedAt: "drop",
    approvedById: "map-user",
    approvalSource: "drop",
    // Launch Phase 5 (0121): left to its default, 'general', since the
    // committed fixture predates the column and nothing reads it yet.
    audience: "drop",
    canonicalText: "fact-text",
    splitTokenIndex: "fact-derived",
    visualConceptCandidates: "shape:visualConceptCandidatesBlob",
    visualConceptStatus: "keep",
    // 0140: which generation owns the candidates; null (no owner) is how every
    // fact read before the column existed, and the committed fixture predates it.
    visualConceptOwner: "drop",
    // 0155: the reading run an approved note was written from; the committed fixture predates readings.
    humorNoteReadingId: "drop",
    // 0137: the approved humor note is moderator prose about the joke; its approver maps like any user.
    // Prose, like the blob's jokeRead and humorNoteUsed: the same text gets the same placeholder, so
    // a note equal to either still reads equal after a scrub and the gags keep their freshness.
    humorNote: "prose",
    humorNoteApprovedBy: "map-user",
    humorNoteApprovedAt: "keep",
    legacyAiImages: "shape:legacyAiImages",
    enrichment: "shape:factEnrichment",
    enrichmentAiDerived: "shape:factEnrichment",
    enrichmentStatus: "keep",
    embedding: "embedding-if-kept",
    createdAt: "keep",
    updatedAt: "keep",
  }),
  include(s.hashtagsTable, { id: "keep", name: "keep", factCount: "keep" }),
  include(s.factHashtagsTable, { factId: "ref:facts", hashtagId: "ref:hashtags" }),
  include(s.pendingReviewsTable, {
    id: "keep",
    submittedText: "fact-text",
    submittedById: "map-user",
    submitterDeletedAt: "keep",
    matchingFactId: "ref:facts",
    matchingSimilarity: "keep",
    hashtags: "shape:reviewHashtags",
    enrichment: "shape:factEnrichment",
    enrichmentStatus: "keep",
    status: "keep",
    workflowStage: "keep",
    stagingFactId: "ref:facts",
    reason: "keep",
    adminNote: "prose",
    reviewedById: "map-user",
    approvedFactId: "ref:facts",
    productionRejectedAt: "keep",
    productionRejectedById: "map-user",
    productionRejectionNote: "prose",
    visualRenderApprovalWaiver: "shape:visualRenderApprovalWaiver",
    // 0141: triage wording edits; the committed fixture predates them.
    submittedTextOriginal: "drop",
    wordingEditedBy: "map-user",
    wordingEditedAt: "drop",
    // 0149: the duplicate verdict; the committed fixture predates it, so every
    // loaded review reads "not checked yet".
    duplicateOutcome: "drop",
    matchingReviewId: "drop",
    duplicateCheckedAt: "drop",
    createdAt: "keep",
    reviewedAt: "keep",
  }),
  include(s.imagePromptAttemptsTable, {
    id: "keep",
    factId: "ref:facts",
    userId: "map-user",
    requestId: "synthetic:opaque-id",
    // 0173: a member's picture command identity; the fixture predates member pictures.
    memberRequestId: "drop",
    memberRequestFingerprint: "drop",
    // 0176: the caption a member's picture was meant to carry (a person's name).
    memberCaption: "drop",
    memberIsPublic: "drop", // 0178: the requested visibility; the fixture predates it.
    // 0179: who was drawn, the Someone Else attestation and its friend's photo; the fixture predates them.
    memberSubject: "drop",
    memberConsent: "drop",
    memberFriendUpload: "drop",
    purgedSpend: "drop",
    // 0181: a stored photo's tracked engine copy and the watermark choice; the fixture predates them.
    memberReferenceUrl: "drop",
    memberReferenceCleanedAt: "drop",
    memberReferenceCleanupError: "drop",
    memberWatermark: "drop",
    memberDeliveredAt: "drop",
    memberLookClaimedAt: "drop",
    memberDeliveredPublic: "drop",
    memberArrivalReportId: "drop",
    memberPacing: "drop",
    renderJobId: "synthetic:opaque-id",
    generationMode: "keep",
    subjectRenderMode: "keep",
    userSelectedSubjectRenderMode: "keep",
    fallbackReason: "prose",
    targetEngine: "keep",
    // 0123: the engine that drew the attempt (structural); the request
    // builder's settings are dropped (the fixture predates them).
    actualImageEngineId: "keep",
    requestSettings: "drop",
    // 0146: the photoreal fallback's record (engine ids, a vendor request id
    // and fal's refusal text); dropped, as the fixture predates it.
    engineFallback: "drop",
    // 0134: the prompt recipe version it compiled with; the recipe tables are
    // not copied, so it reads as the baseline.
    recipeVersionId: "null",
    sourceImageAnalysis: "shape:sourceImageAnalysis",
    sourceImageSha256: "rekey",
    identityPolicy: "shape:identityPolicy",
    renderControls: "shape:renderControls",
    factEnrichmentSnapshot: "shape:factEnrichment",
    archetypeStrategyVersion: "keep",
    renderedFactText: "rendered:attempt",
    visualPlan: "shape:visualPlan",
    compiledPrompt: "shape:compiledPrompt",
    subjectFactCompatibility: "shape:subjectFactCompatibility",
    error: "synthetic:vendor-error",
    errorCode: "keep",
    generatedImageObjectPath: "media",
    reviewId: "ref:pending_reviews",
    reviewRenderScenarioKey: "keep",
    reviewRenderInputHash: "predicate-hash",
    reviewReferenceAssetVersion: "keep",
    reviewReferenceIdentityType: "keep",
    reviewRenderBatchId: "synthetic:opaque-id",
    // 0139: the gag the attempt drew (a plain value; fact_gags is exported below).
    gagId: "keep",
    createdAt: "keep",
    updatedAt: "keep",
  }),
  // 0139: a fact's gags. Loaded after the attempts their examples point at.
  include(s.factGagsTable, {
    id: "keep",
    factId: "ref:facts",
    slot: "keep",
    approvedContent: "shape:visualStrategyOverride",
    approvedExampleAttemptId: "ref:image_prompt_attempts",
    approvedCarriedOver: "keep",
    // 0143: left to its default, false; the committed fixture predates it, and
    // its gags are carried over (approvedCarriedOver), which grandfathers them too.
    approvedBeforeExampleSets: "drop",
    approvedBy: "map-user",
    approvedAt: "keep",
    // 0157: left to its default, false; the committed fixture predates it.
    draftRemoved: "drop",
    prefilledFrom: "drop",
    pendingContent: "shape:visualStrategyOverride",
    pendingExampleAttemptId: "ref:image_prompt_attempts",
    pendingBy: "map-user",
    pendingAt: "keep",
    removedAt: "keep",
    removedBy: "map-user",
    createdBy: "map-user",
    createdAt: "keep",
    updatedAt: "keep",
  }),
  include(s.factGagExamplesTable, {
    id: "keep",
    gagId: "ref:fact_gags",
    subjectKind: "keep",
    stage: "keep",
    attemptId: "ref:image_prompt_attempts",
    approvedBy: "map-user",
    createdAt: "keep",
  }),
  // 0176: a gag's one-line descriptions, one per content fingerprint.
  include(s.factGagDescriptionsTable, {
    id: "keep",
    gagId: "ref:fact_gags",
    contentFingerprint: "keep",
    text: "keep",
    origin: "keep",
    reviewedBy: "map-user",
    reviewedAt: "keep",
    attempts: "keep",
    lastError: "keep",
    createdAt: "keep",
    updatedAt: "keep",
  }),

  // ── What users made (D2, D5) ─────────────────────────────────────────────
  include(
    s.overhypesTable,
    {
      id: "keep",
      factId: "ref:facts",
      templateId: "keep",
      imageUrl: "overhype-route-url",
      permalinkSlug: "keep",
      textOptions: "shape:textOptions",
      imageSource: "shape:imageSource",
      // 0204: the fixture predates Someone Else, so every Overhype takes the default (false).
      searchExcluded: "drop",
      // 0240: the fixture predates the recorded watermark choice, so every Overhype takes null (Q2: 1).
      watermark: "drop",
      framingTransform: "shape:framingTransform",
      isPublic: "keep",
      isLowRes: "keep",
      originalWidth: "keep",
      originalHeight: "keep",
      uploadFileSizeBytes: "keep",
      createdById: "map-user",
      createdAt: "keep",
      deletedAt: "keep",
      purgeAfter: "keep",
      // Launch Phase 5 (0115, S16). The target has no baked files (its media
      // are placeholders), so every recipe Overhype arrives unbaked and the
      // target's boot backfill bakes it from the placeholder photo.
      bakedAt: "null",
      filePath: "null",
      aspectRatio: "keep",
      renderedFactText: "rendered:overhype",
      // 0199, 0223: derived from the reaction rows, by their replay at load.
      reactionTotal: "drop", reactionPeople: "drop", reactionCounts: "drop",
      status: "keep",
      quarantineReason: "drop",
      nsfwClassifierScore: "keep",
      isNsfw: "keep",
      audience: "drop", // 0121: its default, 'general' (see facts)
      imageTransform: "keep",
      artifactType: "keep",
    },
    {
      rowFilter: "t.status <> 'quarantined' AND t.artifact_type <> 'video'",
      reason: "a quarantined Overhype is child-safety-adjacent; a video one is a soft-deleted row of a feature cut in launch Phase 4 (migration 0103)",
    },
  ),
  include(
    s.uploadImageMetadataTable,
    {
      objectPath: "media",
      width: "keep",
      height: "keep",
      isLowRes: "keep",
      fileSizeBytes: "keep",
      createdAt: "keep",
      userId: "map-user",
      deletedAt: "keep",
      purgeAfter: "keep",
      arachnidClassification: "drop",
      arachnidMatchType: "drop",
      arachnidSha1Base32: "drop",
      arachnidSha256Hex: "drop",
      arachnidScannedAt: "drop",
      isNsfw: "keep",
      isProfile: "keep",
      transform: "keep",
      sourceObjectPath: "media",
      factId: "ref:facts",
      transformParamsHash: "keep",
      sourceImageAnalysis: "drop",
      sourceImageAnalysisVersion: "drop",
      // 0177: the photo's subject check; the fixture predates it.
      subjectCheckState: "drop",
      subjectCheckRequestedAt: "drop",
      subjectCheckDeferredUntil: "drop",
      // 0179: a friend's photo and its lifecycle; the fixture predates them.
      purpose: "drop",
      friendDeadline: "drop",
      friendClosedAt: "drop",
      friendLastAdmittedAt: "drop",
      friendReferenceUrl: "drop",
      friendCleanedAt: "drop",
      friendCleanupError: "drop",
    },
    {
      rowFilter: "t.arachnid_match_type IS NULL",
      reason: "an Arachnid match is child-safety evidence",
    },
  ),
  include(s.userAiImagesTable, {
    id: "keep", userId: "map-user", factId: "ref:facts", gender: "keep", storagePath: "media",
    imageType: "keep", createdAt: "keep", deletedAt: "keep", purgeAfter: "keep",
    audience: "drop", // 0121: its default, 'general' (see facts)
    // 0173: what a member's picture delivered and drew; the fixture predates them.
    attemptId: "drop", gagId: "drop", lookStyleId: "drop",
    // 0177: an AI Image's permalink and visibility; is_public takes its default (private).
    permalinkSlug: "drop", isPublic: "drop", markedPath: "drop",
    reactionTotal: "drop", usedInOverhypeAt: "drop", reactionCounts: "drop", boxes: "drop",
  }),
  include(s.commentsTable, {
    id: "keep", factId: "ref:facts", authorId: "map-user", text: "prose", status: "keep",
    flagReason: "prose", reactionTotal: "drop", reactionPeople: "drop", reactionCounts: "drop", authorDeletedAt: "keep", createdAt: "keep",
    // 0197: how a comment became visible, why it waits, the screen's suggestion;
    // the fixture predates them (its approvals are unattributed).
    approval: "drop", approvedBy: "map-user", approvedAt: "drop", holdReason: "drop",
    aiSuggestion: "drop", aiReason: "drop", aiAssessedAt: "drop",
  }),
  include(
    s.reactionsTable,
    // The set (0223) travels as it is. The committed fixture predates it and
    // carries the single reaction_type instead, which the loader takes through
    // an era column and converts by replaying 0199, 0223 and 0225 (load.ts).
    { id: "keep", userId: "map-user", targetType: "keep", targetId: "keep", reactionTypes: "keep", createdAt: "keep" },
    {
      rowFilter:
        "(t.target_type <> 'overhype' OR EXISTS (SELECT 1 FROM public.overhypes m WHERE m.id = t.target_id AND m.status <> 'quarantined' AND m.artifact_type <> 'video'))",
      reason: "a reaction on an Overhype the export leaves out would point at nothing",
    },
  ),
  include(s.externalLinksTable, {
    id: "keep", factId: "ref:facts", url: "synthetic:fixture-url", title: "synthetic:fixture-title",
    platform: "keep", addedById: "map-user", createdAt: "keep",
  }),

  // ── Money, with the eligibility predicate (D2, C5) ───────────────────────
  include(
    s.membershipEntitlementsTable,
    {
      id: "keep",
      userId: "map-user",
      sourceType: "keep",
      providerRef: "synthetic:stripe-provider-ref",
      isMembershipProduct: "keep",
      lifecycleStatus: "keep",
      plan: "synthetic:stripe-price",
      currentPeriodEnd: "keep",
      cancelAtPeriodEnd: "keep",
      livemode: "keep",
      amount: "keep",
      currency: "keep",
      graceStartedAt: "keep",
      graceExpiresAt: "keep",
      disputeLossRevokedAt: "keep",
      grantedByAdminId: "map-user",
      grantedByAdminLabel: "admin-label",
      grantReason: "prose",
      revokedByAdminId: "map-user",
      revokedByAdminLabel: "admin-label",
      revokedReason: "prose",
      revokedAt: "keep",
      adminEndedAt: "keep",
      adminEndedByAdminId: "map-user",
      adminEndedByAdminLabel: "admin-label",
      adminEndedReason: "prose",
      sourceStateAsOf: "keep",
      createdAt: "keep",
      updatedAt: "keep",
    },
    {
      // Evaluated by the exporter's payment-eligibility pass (export.ts), not by SQL alone.
      rowFilter: "TRUE",
      reason: "a provider-backed row leaves only with livemode = false provenance in the source's Stripe sync data",
    },
  ),
  include(
    s.membershipHistoryTable,
    {
      id: "keep",
      userId: "map-user",
      event: "keep",
      plan: "synthetic:stripe-price",
      amount: "keep",
      currency: "keep",
      stripePaymentIntentId: "synthetic:stripe-id",
      stripeSubscriptionId: "synthetic:stripe-id",
      stripeInvoiceId: "synthetic:stripe-id",
      stripeDisputeId: "synthetic:stripe-id",
      performedByAdminId: "map-user",
      createdAt: "keep",
    },
    {
      rowFilter: "TRUE",
      reason: "every Stripe id on the row must resolve with livemode = false in the source's Stripe sync data",
    },
  ),
  include(s.userGenerationCostsTable, {
    id: "keep", userId: "map-user", jobType: "keep", endpointId: "keep", unitPriceAtCreation: "keep",
    billingUnits: "keep", computedCostUsd: "keep", pricingFetchedAt: "keep",
    jobReferenceId: "synthetic:opaque-id", isEstimated: "keep", createdAt: "keep",
  }),

  // ── Excluded whole (never queried) ───────────────────────────────────────
  exclude(s.handleHistoryTable, "not-catalogue", "an account's released handles (0203) are its own history; the fixture's handles are derived fresh on load"),
  exclude(s.sessionsTable, "auth-state", "a copied session is valid against whatever it is loaded into"),
  exclude(s.emailVerificationTokensTable, "auth-state", "a verification token is a credential"),
  exclude(s.passwordResetTokensTable, "auth-state", "a reset token is a credential"),
  exclude(s.oauthPendingStatesTable, "auth-state", "OAuth state and PKCE verifiers are credentials"),
  exclude(s.pendingSignInIdentitiesTable, "auth-state", "a Google or Apple sign-in waiting on its step (0183): its token completes that sign-in"),
  exclude(s.supportAccessGrantsTable, "auth-state", "sign in as a member's permissions (0221): Allow and Stop link token hashes"),
  exclude(s.supportViewingsTable, "auth-state", "sign in as a member's viewings (0221): a support credential hash and an admin's parked session"),
  exclude(s.asyncJobsTable, "job-state", "job rows are executable work and their payloads carry recipients and results"),
  exclude(s.reelTakesTable, "job-state", "an admin's test renders of a Reel (0251, prototype): paid requests naming fal's receipts and files in the source's own storage"),
  exclude(s.reelReadingsTable, "job-state", "an announcer's readings of a fact (0258, prototype): paid requests and files in the source's own storage"),
  exclude(s.reelGagsTable, "job-state", "a fact's video gags (0256, prototype, dev site only): they name takes the fixture leaves out"),
  exclude(s.factGagFoldArchiveTable, "job-state", "the fold's reversal record (0147): it names gags by their source ids and restores content only where the fold ran"),
  exclude(s.workerLaneHeartbeatsTable, "job-state", "per-process worker liveness"),
  exclude(s.maintenanceRunsTable, "job-state", "the daily maintenance run's record (launch Phase 14 increment 7, migration 0185); the fixture predates it"),
  exclude(s.storedFileDeletionsTable, "job-state", "outstanding work: picture files still to delete, written from 0174 on; they name paths in the source's own storage"),
  exclude(s.membershipLeasesTable, "job-state", "fenced leases held by running workers"),
  exclude(s.accountDeletionRequestsTable, "job-state", "a deletion request is scheduled destructive work: loaded elsewhere, it would purge an account"),
  exclude(s.quarantinedOverhypesTable, "child-safety", "the child-safety boundary"),
  exclude(s.ncmecReportsTable, "child-safety", "the child-safety boundary"),
  exclude(s.ncmecSafetyAuditLogTable, "child-safety", "the child-safety boundary"),
  // Launch Phase 9, increment 2 (0202): reports name people and hold legal
  // reporters' contact details; handling copies point at restricted copies
  // of reported material, some of it child-safety evidence.
  exclude(s.contentReportsTable, "child-safety", "reports, legal reporters' contact details and minor reports, written from 0202 on"),
  exclude(s.contentRestrictionsTable, "child-safety", "what reports keep hidden, written from 0202 on; meaningless without the reports"),
  exclude(s.reportMatchHashesTable, "child-safety", "an intimate-image report's match hashes, written from 0220 on (#1635); meaningless without the reports"),
  exclude(s.preservationClaimsTable, "child-safety", "preservation claims on reported material, written from 0202 on"),
  exclude(s.handlingCopiesTable, "child-safety", "copies of reported material for handling, written from 0202 on"),
  exclude(s.someoneElseAccountRestrictionsTable, "child-safety", "an upheld \"that's me\" report's account consequence, written from 0218 on; meaningless without the reports"),
  exclude(s.someoneElseRefusedPhotosTable, "child-safety", "photo files refused by an upheld \"that's me\" report, written from 0218 on; meaningless without the reports"),
  exclude(s.copyrightNoticesTable, "child-safety", "when a copyright report reached us, written from 0207 on; meaningless without the reports"),
  exclude(s.copyrightCounterNoticesTable, "child-safety", "counter-notices and their senders' contact details, written from 0207 on"),
  exclude(s.copyrightStrikesTable, "child-safety", "copyright strikes against accounts, written from 0207 on"),
  exclude(s.stripeProcessedEventsTable, "payment-obligation", "Stripe webhook plumbing; the Stripe fake (#566) owns this evidence"),
  exclude(s.stripeWebhookAuditTable, "payment-obligation", "Stripe webhook plumbing; the Stripe fake (#566) owns this evidence"),
  exclude(s.stripeCheckoutRequestLedgerTable, "payment-obligation", "Stripe checkout session ids"),
  exclude(s.stripeCheckItemsTable, "payment-obligation", "the check against Stripe's worklist: Stripe object ids per member"),
  exclude(s.stripeCheckCoverageTable, "payment-obligation", "the check against Stripe's coverage and newest run, per Stripe account"),
  exclude(s.entitlementSourceDisputesTable, "payment-obligation", "Stripe dispute ids; the Stripe fake (#566) owns this evidence"),
  exclude(s.creditLedgerTable, "payment-obligation", "credits are payment records (launch Phase 7, migration 0172), and the fixture predates them; a fresh account's free credit comes from the trigger"),
  exclude(s.creditMovementCausesTable, "payment-obligation", "why a credit pack's or membership payment's Hypium moved (Issue #1921, migration 0235): a payment record, and the fixture predates it"),
  exclude(s.creditPurchasesTable, "payment-obligation", "a credit pack's Stripe purchase (launch Phase 7, migration 0184): a payment record, and the fixture predates it"),
  exclude(s.rateLimitCountersTable, "runtime-state", "IP-keyed abuse counters"),
  exclude(s.exampleFaceMasksTable, "not-catalogue", "a prototype's face cut-out placements on example pictures (Issue #1733, migration 0226); the fixture predates them"),
  exclude(s.transientRendersTable, "runtime-state", "IP-hash-keyed abuse log"),
  exclude(s.searchHistoryTable, "telemetry", "free-text search queries"),
  exclude(s.shareIntentsTable, "telemetry", "per-visitor share events"),
  exclude(s.heatEventsTable, "telemetry", "who reacted to, shared or made what, written from 0200 on; the committed fixture predates it, so its facts start at zero heat"),
  exclude(s.shareLinkOpenDaysTable, "telemetry", "per-day counts of opened share links, written from 0201 on"),
  exclude(s.overhypeEnlargementsTable, "not-catalogue", "the larger files of members' Overhypes (\"Max it\" for Overhypes, migration 0242): they name paths in storage, and the fixture predates them"),
  exclude(s.pictureCopiesTable, "not-catalogue", "screen-size copies of stored pictures (Issue #2017, migration 0241): they name paths in the source's own storage and are rebuilt from their sources"),
  exclude(s.pictureCopyAttemptsTable, "not-catalogue", "attempts to make a screen-size copy (migration 0241): this environment's working state"),
  exclude(s.pictureCopyConversionTable, "not-catalogue", "when this environment's screen-size copy conversion started (migration 0241): per-environment state"),
  exclude(s.pictureEnlargementsTable, "not-catalogue", "a member's \"Max it\" runs and their larger files (Phase 17 plan 3, migration 0239): they name paths in the source's own storage, and the fixture predates them"),
  exclude(s.vendorFileCleanupsTable, "job-state", "engine cleanup of members' photos, written from 0215 on: copies at the image engine still to delete, never fixture data"),
  exclude(s.someonePermissionEventsTable, "runtime-state", "Someone Else permission events, written from 0204 on: a 3-year legal record of each tick, never fixture data"),
  exclude(s.healthTransitionsTable, "telemetry", "the health-transition record, written from 0228 on: each change of the operational-health verdict, kept 30 days, never fixture data"),
  exclude(s.deliveryCheckResultsTable, "runtime-state", "the delivery checks' current results, written from 0238 on: one row per check, overwritten each run, never fixture data"),
  exclude(s.itemStatusRecordsTable, "runtime-state", "why a public item's address stopped working, written from 0229 on by the code that hides or restores it; the committed fixture predates it, and nothing is back-filled"),
  exclude(s.userSignInIdentitiesTable, "not-catalogue", "which Google or Apple account opens which account, written from 0183 on; the committed fixture predates it, and its people's older links convert at their next sign-in"),
  exclude(s.legalAcceptancesTable, "not-catalogue", "each account's acceptance of the Terms and Privacy page, written from 0162 on; the committed fixture predates it, and its people are asked once like every existing account"),
  exclude(s.supportRequestsTable, "telemetry", "support requests: private messages and the addresses that sent them, written from 0156 on"),
  exclude(s.emailListChoicesTable, "not-catalogue", "each account's list-email choices, written from 0192 on; the committed fixture predates it, and its people get theirs from the sign-up backfill at start"),
  exclude(s.emailListChoiceHistoryTable, "not-catalogue", "every change of an account's list-email choices, written from 0192 on"),
  exclude(s.emailAddressTokensTable, "not-catalogue", "the random tokens unsubscribe links carry, with the addresses they were issued for, written from 0192 on"),
  exclude(s.emailSuppressionsTable, "not-catalogue", "blocked addresses and why, written from 0198 on"),
  exclude(s.seedInvitesTable, "not-catalogue", "an admin's Seed invites and their addresses (0209); invites are not catalogue content"),
  exclude(s.emailWebhookEventsTable, "not-catalogue", "the ids of processed email-provider reports, written from 0198 on"),
  exclude(s.factOfTheDaySendsTable, "not-catalogue", "which fact went out on each New York day, written from 0195 on; the committed fixture predates it"),
  exclude(s.activityFeedTable, "telemetry", "per-user notification prose"),
  exclude(s.adminActionsTable, "telemetry", "who did what to which fact: admin identities and their edits, written from 0152 on"),
  exclude(s.factTaxonomyRunsTable, "not-catalogue", "a fact's taxonomy run history, written from 0159 on; the loader derives it from the fixture's facts with 0160's own seed"),
  exclude(s.factReadingsTable, "not-catalogue", "moderation reading runs (paid research and draft notes), written from 0155 on; the committed fixture predates them"),
  exclude(s.userFactPreferencesTable, "telemetry", "per-user viewing state"),
  exclude(s.referenceResearchCacheTable, "not-catalogue", "cached admin research calls"),
  exclude(s.comparisonSetsTable, "not-catalogue", "the Phase 8 engine comparison, an admin evaluation lane"),
  exclude(s.comparisonPanelsTable, "not-catalogue", "the Phase 8 engine comparison, an admin evaluation lane"),
  exclude(s.comparisonCellsTable, "not-catalogue", "the Phase 8 engine comparison, an admin evaluation lane"),
  exclude(s.comparisonRunsTable, "not-catalogue", "the Phase 8 engine comparison, an admin evaluation lane"),
  exclude(s.comparisonReservationsTable, "not-catalogue", "the Phase 8 engine comparison's spend records"),
  exclude(s.comparisonPicksTable, "not-catalogue", "the Phase 8 engine comparison's blind picks, an admin evaluation lane"),
  exclude(s.promptRecipeVersionsTable, "not-catalogue", "the prompt tuner's wording versions, an admin evaluation lane"),
  exclude(s.promptRecipePromotionsTable, "not-catalogue", "the prompt tuner's promotions, an admin evaluation lane"),
  exclude(s.tierFeaturePermissionAuditTable, "not-catalogue", "admin audit history"),
  exclude(s.retiredSettingsCaptureTable, "not-catalogue", "settings and grid rows retired into code (launch Phase 13, increment 6, migration 0222); the fixture predates it"),
  exclude(s.featurePermissionsMigrationLogTable, "not-catalogue", "one-off migration bookkeeping"),
  exclude(s.imageProvenanceTable, "telemetry", "image tracing records: who made each picture, with their email at the time"),
  exclude(s.imageGenerationRequestsTable, "telemetry", "image tracing: each engine request and who started it"),
  // The AI cost record (launch Phase 11): what the platform spent, written by
  // the running service for itself; a catalogue fixture carries none of it.
  exclude(s.aiAccountCostsTable, "telemetry", "which account caused each AI cost, kept 35 days"),
  exclude(s.aiSpendAlertsTable, "telemetry", "which spending alerts rang, by account and day"),
  exclude(s.aiDeletedAccountReturnsTable, "telemetry", "one anonymous daily amount"),
  exclude(s.aiCostRecordsTable, "telemetry", "each paid AI call's cost, with a fal request id provenance can link to an account"),
  exclude(s.aiCostDailyTotalsTable, "runtime-state", "the platform's daily AI spending totals"),
  exclude(s.aiCostDaysTable, "runtime-state", "whether each day's AI spending totals are final"),
  exclude(s.serverStartsTable, "runtime-state", "each server start and its release, the cost record's coverage evidence"),
  exclude(s.costRecordingObservationsTable, "runtime-state", "recording servers' presence by ten-minute slot"),
  exclude(s.providerDailyBillsTable, "runtime-state", "what fal and OpenAI billed per day"),
  exclude(s.revenueDailyTotalsTable, "runtime-state", "Stripe's takings and fees per day"),
  exclude(s.costSourceReadsTable, "runtime-state", "when each bill and revenue source was last read"),
  exclude(s.vendorCostEntriesTable, "telemetry", "the costs an admin entered for the ledger, with the admin's id"),
  exclude(s.vendorCostSharesTable, "telemetry", "Overhype.me's share of a shared vendor, with the admin's id"),
  exclude(s.costLedgerChangesTable, "telemetry", "who changed an entered cost or a share: admin identities and their edits"),
];

/** Every table the schema exports, by SQL name. */
export function exportedSchemaTables(): Map<string, PgTable> {
  const out = new Map<string, PgTable>();
  for (const value of Object.values(schema)) {
    if (is(value, PgTableClass)) out.set(getTableConfig(value as PgTable).name, value as PgTable);
  }
  return out;
}

export const sqlName = (table: PgTable): string => getTableConfig(table).name;

/** A SQL identifier, quoted. */
export const quoteIdent = (s: string): string => `"${s.replace(/"/g, '""')}"`;

/** The included tables, in load order. */
export const includedTables = (): IncludedTable[] =>
  LEGACY_FIXTURE_ALLOWLIST.filter((c): c is IncludedTable => c.kind === "include");

/**
 * Column rules keyed by SQL column name, for one included table. Every SQL
 * column appears exactly once.
 */
/** The primary-key columns of an exported table, by SQL name (composite keys in declared order). */
export function primaryKey(table: string): string[] {
  const t = exportedSchemaTables().get(table);
  if (!t) throw new Error(`[legacy-fixture] ${table} is not an exported table`);
  const cfg = getTableConfig(t);
  return cfg.primaryKeys[0]?.columns.map((c) => c.name) ?? cfg.columns.filter((c) => c.primary).map((c) => c.name);
}

export function sqlColumnRules(
  entry: IncludedTable,
): Array<{ property: string; column: string; rule: ScalarRule | JsonRule; dataType: string }> {
  const cfg = getTableConfig(entry.table);
  const unmapped = new Set(cfg.columns.map((c) => c.name));
  const out: Array<{ property: string; column: string; rule: ScalarRule | JsonRule; dataType: string }> = [];
  for (const [property, column] of Object.entries(getColumnsByProperty(entry.table))) {
    const rule = (entry.columns as Record<string, ScalarRule | JsonRule>)[property];
    if (!rule) throw new Error(`[legacy-fixture] ${cfg.name}.${column.name} has no rule`);
    out.push({ property, column: column.name, rule, dataType: column.columnType });
    unmapped.delete(column.name);
  }
  if (unmapped.size > 0) throw new Error(`[legacy-fixture] ${cfg.name}: unmapped columns ${[...unmapped].join(", ")}`);
  return out;
}

/** Drizzle columns keyed by TypeScript property name. */
export function getColumnsByProperty(table: PgTable): Record<string, { name: string; columnType: string }> {
  // drizzle-orm exposes the column map on the table under the property names it was declared with.
  const out: Record<string, { name: string; columnType: string }> = {};
  for (const [key, value] of Object.entries(table as unknown as Record<string, unknown>)) {
    if (value && typeof value === "object" && "columnType" in value && "name" in value) {
      out[key] = value as { name: string; columnType: string };
    }
  }
  return out;
}
