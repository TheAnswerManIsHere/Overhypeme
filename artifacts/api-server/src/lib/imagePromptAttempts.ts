/**
 * Shared construction of a render-time image-prompt ATTEMPT row + its async job.
 *
 * Both `POST /overhypes/ai/:factId/generate-v2` (reference uploads) and the generic
 * (no-upload) branch of `POST /overhypes/ai/:factId/generate` enqueue work through
 * here, so the two user-facing Overhype-generation entry points are first-class
 * peers on the same Nano-Banana-2 pipeline (`lib/imagePromptJobs.ts`).
 *
 * The async `image_prompt_generation` handler later resolves the style prompt
 * from `renderControls.styleId`, pulls `renderControls.referenceImageUrl`, builds
 * the engine input, runs Nano Banana 2, and mirrors the result into legacy
 * storage — so callers MUST set those two extension fields on `renderControls`.
 */
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, imagePromptAttemptsTable, type ImagePromptAttempt } from "@workspace/db";
import { someonePermissionEventsTable } from "@workspace/db/schema";
import type {
  GagRenderInput,
  IdentityPolicy,
  RenderControls,
  SourceImageAnalysis,
  SubjectRenderMode,
} from "@workspace/api-zod";
import { generationModeFromSubjectRenderMode } from "./sourceImageAnalysis";
import { enqueueJob } from "./asyncJobs";
import { fencedTransaction } from "./jobFence";
import { lookClassOfSelection, resolveImageEngine } from "./imageEngineRouting";
import { FROZEN_FALLBACK_KEY, freezeFallbackChoice } from "./engineFallback";
import { isValidRenderStyleSnapshot, resolveAndFreezeRenderStyle, type ResolvedRenderStyleSnapshot } from "./imagePrompt/styleResolution";
import { engineFamilyOf, liveRecipeVersionIdForFamily } from "./imagePrompt/recipeStore";
import { currentEnginePacing } from "./memberPictures/pacing";
import { assertCanSpendPicture, lockAccountForSpend, pictureFunding, pictureHasLedgerRow, spendPictureCredit } from "./credits/pictures";
import { withCostContext } from "./costLedger/context";
import { lookIsMembersOnly, styledLookRefused } from "./memberPictures/looks";
import { mayUseMembersOnly, outfitRefused } from "./memberPictures/membersOnly";
import { lotIsFree } from "./credits/ledger";
import type { FrozenOutfit } from "./imagePrompt/outfitRule";

/** RenderControls plus the route-attached fields `imagePromptJobs` reads. */
export type RenderControlsWithRefs = RenderControls & {
  styleId?: string | null;
  referenceImageUrl?: string | null;
  /** The outfit the star wears, frozen at queue time. Absent when none was chosen. */
  outfit?: FrozenOutfit;
  /** The look, resolved once and frozen at queue time (`styleResolution.ts`); the worker reads it, never the look's row. */
  resolvedRenderStyle?: ResolvedRenderStyleSnapshot;
  /**
   * Moderation-only ephemeral render: when explicitly `false`, the image
   * pipeline stores the generated image on the attempt (so the poll route can
   * surface it) but SKIPS mirroring it into the fact's shared production set
   * (`facts.legacyAiImages` / `user_ai_images` / `upload_image_metadata`). Omitted
   * ⇒ treated as `true` (normal user-facing renders mirror as before).
   */
  mirrorToLegacyStorage?: boolean;
  /**
   * Sampled subject (name + pronouns) frozen on a moderation review render so
   * the async pipeline resolves compiler-level identity tokens to the SAME
   * subject the prompt preview used — instead of falling back to the canonical
   * "Alex" for a null-user attempt. See `resolveAttemptIdentity`.
   */
  reviewRenderSubject?: { name: string; pronouns: string | null };
  /**
   * Provenance for an admin-triggered moderation render: the admin actor, the
   * gag it drew, and the open review it was made in (null for a live fact with
   * no review open, since gags are worked on outside reviews too).
   */
  reviewAudit?: { reviewId: number | null; adminUserId: string; gagId?: number };
};

export interface BuildImagePromptAttemptArgs {
  factId: number;
  userId: string | null;
  /** Already-validated enrichment, frozen onto the attempt for reproducibility. */
  enrichment: GagRenderInput;
  /** Already token-resolved (no {NAME}/{SUBJ}); the generator never sees a template. */
  renderedFactText: string;
  analysis: SourceImageAnalysis;
  subjectRenderMode: SubjectRenderMode;
  userSelectedSubjectRenderMode?: SubjectRenderMode | null;
  identityPolicy: IdentityPolicy;
  renderControls: RenderControlsWithRefs;
  /**
   * Optional provenance tag persisted on the attempt's `requestId` column.
   * Admin moderation renders pass `admin-review:{reviewId}:{adminUserId}:{uuid}`
   * so prompt-gen logs and attempt rows correlate. Omitted ⇒ null.
   */
  requestId?: string | null;
  /**
   * The engine to draw this attempt. Omitted: the engine set in code for the
   * look's class and the mode (`IMAGE_ENGINE_IDS`). A caller that folded an
   * engine into a hash (moderation, eval) passes the one it hashed, so the
   * stored attempt and its hash name the same engine. Validated either way;
   * an unusable engine refuses the attempt rather than falling back.
   */
  imageEngineId?: string;
  /**
   * The prompt recipe version to compile with (the prompt tuner). Omitted
   * (undefined): the live version for the engine's family, read now. A caller
   * that folded a version into a hash passes the one it hashed — `null` then
   * means the baseline, frozen — so the stored attempt and its hash name the
   * same wording (Codex, PR #926 round 2).
   */
  recipeVersionId?: number | null;
  /**
   * Moderation render-scenario metadata. Set ONLY for Step-2 visual-review
   * attempts; makes `image_prompt_attempts` the durable source of truth for the
   * scenario grid (see factRenderScenarios.ts / reviewRenderScenarios.ts).
   */
  scenario?: {
    reviewId: number | null;
    scenarioKey: string;
    inputHash: string;
    referenceAssetVersion?: string | null;
    referenceIdentityType?: string | null;
    batchId?: string | null;
  };
  /**
   * The gag this attempt draws (migration 0139). Set by every moderation render
   * of a gag; `enrichment` above is then that gag's render input
   * (lib/gags/resolver.ts, `gagRenderInput`).
   */
  gagId?: number | null;
  /**
   * A member's own picture (launch Phase 7, increment 2): the command's
   * identity, stored on the attempt (unique per account), and the cap on
   * pictures in progress at once. With it the attempt, its first job and its
   * credit spend commit together, under a lock on the account, or not at all
   * (plan PLAN_PHASE7_IMAGE_OFFERING.md §2). Requires `userId`.
   */
  memberPicture?: {
    requestId: string; fingerprint: string; maxInProgress: number;
    caption?: { name: string; pronouns: string | null; chosen?: true } | null; isPublic?: boolean | null;
    /** Who is drawn, in full (plan PLAN_OVERHYPE_WHO.md, C2). */
    subject?: { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;
    /** The Someone Else attestation, and the friend's photo it draws from (C1, C3). */
    consent?: { wording: "person" | "pet"; at: string; version?: string } | null;
    friendUpload?: string | null;
    /** The tracked engine copy of a stored photo drawn as Someone Else (plan PLAN_OVERHYPE_WHO_2.md). */
    referenceUrl?: string | null;
    /** Whether the AI Image's marked copy carries "overhype.me" (Q41). */
    watermark?: boolean | null;
    /**
     * The member's `styled_looks` entitlement, read once at admission (Phase 17 plan 3, L3). Absent is false:
     * a members-only look is then admitted only on the free Hy (L1).
     */
    styledLooks?: boolean;
    /** The same for `virtual_outfits`: absent, an outfit is admitted only on the free Hy (Issue #2281). */
    virtualOutfits?: boolean;
  };
}

/** The render's two queues. */
export const IMAGE_PROMPT_QUEUE = "image_prompt_generation";
export const IMAGE_GENERATION_QUEUE = "image_generation";

/** A render's two job keys, spelled once: the recovery pass's "no live job" check reads them too. */
export const promptJobDedupeKey = (attemptId: number): string => `image_prompt:attempt:${attemptId}`;
export const imageJobDedupeKey = (attemptId: number): string => `image_generation:attempt:${attemptId}`;

/** A member already has the most pictures in progress at once that they may. */
export class TooManyPicturesInProgressError extends Error {
  readonly code = "too_many_in_progress";
  constructor(readonly max: number) {
    super(`You already have ${max} pictures drawing. Wait for one to finish, then try again.`);
    this.name = "TooManyPicturesInProgressError";
  }
}

/**
 * Insert an `image_prompt_attempts` row and enqueue `image_prompt_generation`.
 * Returns the `renderJobId` (for `GET /overhypes/ai/renders/:renderJobId` polling)
 * and the numeric `attemptId`.
 */
/**
 * A picture with no reference photo is never made (compiler review, Phase 2;
 * David, 2026-11-14: "There will be no future concept of 'no picture'").
 * Thrown before anything is stored.
 */
export class NoPhotoRenderRefusedError extends Error {
  readonly code = "no_photo_render_retired";
  constructor() {
    super("a picture without a reference photo is no longer made: every picture starts from a photo");
    this.name = "NoPhotoRenderRefusedError";
  }
}

/**
 * The one statement of a member's picture "in progress": asked for, not
 * finished, not failed and not returned. The in-progress cap counts it, and
 * the member's picture list always shows it, however many newer pictures
 * there are (Issue #1299).
 */
export const MEMBER_PICTURE_IN_PROGRESS = sql`${imagePromptAttemptsTable.memberRequestId} IS NOT NULL
  AND ${imagePromptAttemptsTable.error} IS NULL AND ${imagePromptAttemptsTable.generatedImageObjectPath} IS NULL
  AND NOT ${pictureHasLedgerRow("picture_return", imagePromptAttemptsTable.id)}`;

/**
 * The one statement of "a gag's moderation render" (Issue #1304, PR #1316
 * round 1): a render an admin drew for a gag, from moderation's Test Renders
 * step or the fact sheet. It carries a moderation scenario key or the admin
 * render audit, and is never a member's picture, which also stores the gag it
 * drew. The render history, its removed-gag counts, the delete and the admin
 * image route all read through this, so none of them can reach a member's
 * picture, and the delete fails closed on anything not positively one.
 */
export const GAG_MODERATION_RENDER = sql`(${imagePromptAttemptsTable.reviewRenderScenarioKey} IS NOT NULL
  OR (${imagePromptAttemptsTable.renderControls} -> 'reviewAudit') IS NOT NULL)
  AND ${imagePromptAttemptsTable.memberRequestId} IS NULL`;

export function isGagModerationRender(
  a: Pick<ImagePromptAttempt, "reviewRenderScenarioKey" | "renderControls" | "memberRequestId">,
): boolean {
  if (a.memberRequestId != null) return false;
  const audit = (a.renderControls as { reviewAudit?: unknown } | null)?.reviewAudit;
  return a.reviewRenderScenarioKey != null || audit != null;
}

export async function buildAndEnqueueImagePromptAttempt(
  args: BuildImagePromptAttemptArgs,
): Promise<{ renderJobId: string; attemptId: number }> {
  if (args.subjectRenderMode === "t2i_fallback") throw new NoPhotoRenderRefusedError();
  const generationMode = generationModeFromSubjectRenderMode(args.subjectRenderMode);
  // The look is resolved once and frozen on the attempt (the shared resolver
  // has normally done it already); an unusable look throws
  // `RenderStyleRefusedError` before anything is stored.
  const resolvedRenderStyle = isValidRenderStyleSnapshot(args.renderControls.resolvedRenderStyle)
    ? args.renderControls.resolvedRenderStyle
    : await resolveAndFreezeRenderStyle(args.renderControls.styleId, generationMode);
  const renderControls: RenderControlsWithRefs = { ...args.renderControls, resolvedRenderStyle };
  // Routing is resolved once, here, from the look's class, and stored: history
  // never re-derives it.
  const imageEngine = await resolveImageEngine(generationMode, args.imageEngineId, lookClassOfSelection(resolvedRenderStyle.selection));
  // The wording is chosen here too, so a promotion never changes queued work.
  const recipeVersionId = args.recipeVersionId !== undefined
    ? args.recipeVersionId
    : await liveRecipeVersionIdForFamily(engineFamilyOf(imageEngine.id));
  // The photoreal fallback is chosen here too, beside the routing, so a recipe
  // promotion never changes queued work (plan PLAN_NB_FALLBACK.md).
  // A member's picture also keeps the typical time its engine had when it was
  // asked for, so the drawing screen's pace never changes under it (plan
  // PLAN_DRAWING_SHOW.md). Read before the transaction: a statistic, not a lock.
  const [fallbackChoice, memberPacing] = await Promise.all([
    freezeFallbackChoice(imageEngine.id),
    args.memberPicture ? currentEnginePacing(imageEngine.id) : null,
  ]);
  if (fallbackChoice) (renderControls as unknown as Record<string, unknown>)[FROZEN_FALLBACK_KEY] = fallbackChoice;
  const renderJobId = randomUUID();
  // The attempt and its planner job land together, in one transaction that a
  // job calling this fences against its own claim (Issue #1000); a route calls
  // it as a plain transaction.
  const member = args.memberPicture;
  if (member && !args.userId) throw new Error("a member's picture needs its member");
  return fencedTransaction(db, async (tx) => {
  if (member) {
    // Under the account lock: the in-progress cap and the balance are read and
    // the credit drawn with no other spend in between, so two requests with
    // one credit yield one picture.
    await lockAccountForSpend(args.userId!, tx);
    const [{ open }] = await tx.select({ open: sql<number>`count(*)::int` }).from(imagePromptAttemptsTable)
      .where(and(eq(imagePromptAttemptsTable.userId, args.userId!), MEMBER_PICTURE_IN_PROGRESS));
    if (open >= member.maxInProgress) throw new TooManyPicturesInProgressError(member.maxInProgress);
    await assertCanSpendPicture(args.userId!, tx);
  }
  const [attempt] = await tx
    .insert(imagePromptAttemptsTable)
    .values({
      factId: args.factId,
      userId: args.userId,
      renderJobId,
      requestId: args.requestId ?? null,
      generationMode,
      subjectRenderMode: args.subjectRenderMode,
      userSelectedSubjectRenderMode: args.userSelectedSubjectRenderMode ?? null,
      targetEngine: "nano_banana_2",
      actualImageEngineId: imageEngine.id,
      recipeVersionId,
      sourceImageAnalysis: args.analysis,
      sourceImageSha256: args.analysis.sourceImageSha256 ?? null,
      identityPolicy: args.identityPolicy,
      renderControls,
      factEnrichmentSnapshot: args.enrichment,
      renderedFactText: args.renderedFactText,
      archetypeStrategyVersion: "v2",
      reviewId: args.scenario?.reviewId ?? null,
      gagId: args.gagId ?? null,
      reviewRenderScenarioKey: args.scenario?.scenarioKey ?? null,
      reviewRenderInputHash: args.scenario?.inputHash ?? null,
      reviewReferenceAssetVersion: args.scenario?.referenceAssetVersion ?? null,
      reviewReferenceIdentityType: args.scenario?.referenceIdentityType ?? null,
      reviewRenderBatchId: args.scenario?.batchId ?? null,
      memberRequestId: member?.requestId ?? null,
      memberRequestFingerprint: member?.fingerprint ?? null,
      memberCaption: member?.caption ?? null,
      memberIsPublic: member?.isPublic ?? null,
      memberSubject: member?.subject ?? null,
      memberConsent: member?.consent ?? null,
      memberFriendUpload: member?.friendUpload ?? null,
      memberReferenceUrl: member?.referenceUrl ?? null,
      memberWatermark: member?.watermark ?? null,
      memberPacing,
    })
    .returning({ id: imagePromptAttemptsTable.id });

  // A Someone Else AI Image's permission event, in the transaction that
  // admits it (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 6; Q47: 1): its
  // one home, kept 3 years whatever happens to the account or the picture.
  if (member?.subject?.kind === "someone" && member.consent?.version) {
    await tx.insert(someonePermissionEventsTable).values({
      userId: args.userId!,
      attemptId: attempt!.id,
      wording: member.consent.wording,
      wordingVersion: member.consent.version,
      createdAt: new Date(member.consent.at),
    });
  }

  // A member's picture spends its credit first, so its jobs carry what funded
  // it (launch Phase 11): paid only when the lot drawn was bought, decided
  // here at admission and never inferred later. Its planning and its render
  // are both recorded as the member's picture.
  const promptJob = { queue: IMAGE_PROMPT_QUEUE, payload: { attemptId: attempt!.id }, dedupeKey: promptJobDedupeKey(attempt!.id) };
  if (member) {
    const lotId = await spendPictureCredit(args.userId!, attempt!.id, tx);
    // Members-only looks (Phase 17 plan 3, L1; Q80: 3) and outfits (Issue #2281): decided here, under the account lock, on the kind of
    // lot this spend actually drew. Without its entitlement, either is admitted only when the
    // spend drew the member's free Hy; a bought, granted or redo Hy is refused, and the whole admission
    // (attempt, job, spend) rolls back with it. So two requests cannot both ride one free Hy.
    const look = resolvedRenderStyle.selection === "selected" && !member.styledLooks && await lookIsMembersOnly(resolvedRenderStyle.styleId, tx);
    const outfit = !!(args.renderControls as RenderControlsWithRefs | null | undefined)?.outfit && !member.virtualOutfits;
    if ((look || outfit) && !mayUseMembersOnly(false, await lotIsFree(lotId, tx))) throw look ? styledLookRefused() : outfitRefused();
    const funding = await pictureFunding(lotId, tx);
    await withCostContext({ kind: "member_picture", initiator: "member", funding }, () => enqueueJob(promptJob, tx));
  } else {
    await enqueueJob(promptJob, tx);
  }

  return { renderJobId, attemptId: attempt!.id };
  });
}

/**
 * The typed terminal code a render ends with when the picture engine refused
 * it under its content policy (and its photoreal fallback, where there is one,
 * refused too): never retried, and shown on the test-render tile with the
 * engine's reason (plan PLAN_GAG_DIRECT_RENDER.md, B; Issue #980).
 */
export const ENGINE_REFUSED_ERROR_CODE = "vendor_content_refused";

export type RenderStatus = "pending" | "prompt_ready" | "image_ready" | "failed" | "blocked";

/**
 * Map an `image_prompt_attempts` row to the render-poll payload. Shared by the
 * user-facing `GET /overhypes/ai/renders/:renderJobId` and the admin moderation poll
 * `GET /admin/reviews/:id/renders/:renderJobId` so the two routes can't drift.
 *
 * LEGACY-ROW COMPATIBILITY ONLY: a "poor" subject↔fact compatibility used to be a
 * deliberate product block (the prompt job recorded the reason and skipped image
 * generation). That gate was removed — subjectFactCompatibility is now advisory
 * only and never blocks new renders — but historical attempt rows that still
 * carry `error = "subject_fact_compatibility_poor"` from before the change
 * continue to map here to `blocked` so old data keeps displaying correctly.
 */
export function buildRenderStatusPayload(attempt: ImagePromptAttempt): {
  status: RenderStatus;
  attemptId: number;
  subjectRenderMode: string;
  generationMode: string;
  visualPlan: unknown;
  compiledPrompt: unknown;
  subjectFactCompatibility: unknown;
  generatedImageObjectPath: string | null;
  blocked: boolean;
  blockReason: string | null;
  error: string | null;
  /** Typed terminal failure code (§12), NULL for success / transient / legacy. */
  errorCode: string | null;
} {
  const blockedPoor = attempt.error === "subject_fact_compatibility_poor";
  let status: RenderStatus;
  if (blockedPoor) status = "blocked";
  else if (attempt.error) status = "failed";
  else if (attempt.generatedImageObjectPath) status = "image_ready";
  // The compiled prompt marks a prompt ready: a direct attempt stores no plan
  // (plan PLAN_GAG_DIRECT_RENDER.md, D), and a planned one stored both.
  else if (attempt.compiledPrompt) status = "prompt_ready";
  else status = "pending";

  return {
    status,
    attemptId: attempt.id,
    subjectRenderMode: attempt.subjectRenderMode,
    generationMode: attempt.generationMode,
    visualPlan: attempt.visualPlan ?? null,
    compiledPrompt: attempt.compiledPrompt ?? null,
    subjectFactCompatibility: attempt.subjectFactCompatibility ?? null,
    generatedImageObjectPath: attempt.generatedImageObjectPath ?? null,
    blocked: blockedPoor,
    blockReason: blockedPoor ? "subject_fact_compatibility_poor" : null,
    error: blockedPoor ? null : (attempt.error ?? null),
    errorCode: blockedPoor ? null : (attempt.errorCode ?? null),
  };
}

const ASPECT_RATIOS = new Set(["landscape", "square", "portrait"]);

/**
 * Bound an arbitrary client-supplied aspect ratio to a value the Nano Banana 2
 * engines accept — never let a raw client string reach `renderControls.aspectRatio`.
 * Defaults to "landscape" (the Overhype canvas default) when unrecognised.
 */
export function parseAspectRatio(value: unknown): "landscape" | "square" | "portrait" {
  if (typeof value === "string") {
    const v = value.trim().toLowerCase();
    if (ASPECT_RATIOS.has(v)) return v as "landscape" | "square" | "portrait";
    // Tolerate fal-style ratios if a caller passes them through.
    if (v === "16:9") return "landscape";
    if (v === "1:1") return "square";
    if (v === "9:16") return "portrait";
  }
  return "landscape";
}

/** "" / "none" / non-string → null (no style); its one home is the style module. */
export { normalizeStyleId } from "./imagePrompt/styleResolution";
