/**
 * Phase 2 — source-image analyzer entrypoint.
 *
 * Pipeline:
 *   1. Resolve sha256 from upload_image_metadata (existing arachnid hash).
 *   2. Cache lookup: unless the caller sets bypassCache, if
 *      upload_image_metadata.source_image_analysis is set AND version matches
 *      SOURCE_IMAGE_ANALYZER_VERSION, return it.
 *   3. The AI vision check classifies the photo (David, Q9, Issue #945: the
 *      fal detector and the heuristics that read it are gone). Skipped, it
 *      returns "not analysed"; failing, it returns "not analysed" uncached.
 *   4. Cache write-through: persist the result back to upload_image_metadata,
 *      when the upload has a metadata row.
 *
 * Inputs are ALWAYS internal storage references (uploadedObjectPath). The
 * route layer (/overhypes/ai/:factId/analyze-source) enforces ownership before
 * calling this. Arbitrary external URLs are forbidden by the route, not by
 * this module — keep the analyzer URL-agnostic so internal admin tooling
 * can also call it on object storage paths.
 *
 * @purpose Source-image analyzer entrypoint: returns the stored analysis when one exists, its version matches and the caller has not set bypassCache, else classifies the photo with the AI vision check (unless the caller skips it), caching a successful result on the upload's metadata row when one exists; also resolves the subject render mode.
 * @subsystem visual-pipeline
 */

import { eq } from "drizzle-orm";
import { db, uploadImageMetadataTable } from "@workspace/db";
import {
  type SourceImageAnalysis,
  type SubjectRenderMode,
  type GenerationMode,
  SOURCE_IMAGE_ANALYZER_VERSION,
} from "@workspace/api-zod";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { photoCheckFailureKind, runTier3AiVisionFallback, Tier3VisionError, type PhotoCheckFailureKind } from "./tier3AiVisionFallback";
import { isAiPaused } from "../costLedger/pause";

let tier3: typeof runTier3AiVisionFallback = runTier3AiVisionFallback;
/** Test seam: replace the AI vision check (null restores it). */
export function __setTier3ForTest(fn: typeof runTier3AiVisionFallback | null): void {
  tier3 = fn ?? runTier3AiVisionFallback;
}

/**
 * The photo check's health (Issue #1204, item 2). The check is the only judge
 * of every uploaded photo, so when it stops working (a rejected key, an
 * outage, a withdrawn model) every upload is refused. Consecutive passing
 * failures on this server are counted, and every `PHOTO_CHECK_ALERT_AFTER`th
 * one raises the `photo_check_failing` operational alert (Sentry throttles the
 * push to one per five minutes). Counted, not reported on every failure, so
 * one dropped request never pages; per server, so a fleet in outage alerts
 * from each. A check that answers, or a lasting failure (the model answered
 * about the photo), resets the count.
 */
export const PHOTO_CHECK_ALERT_AFTER = 3;
let consecutivePassingFailures = 0;
function recordCheckFailed(kind: PhotoCheckFailureKind, err: unknown): void {
  // A lasting failure means the model was reached and answered about the
  // photo: the check is working, so it ends a streak like an answer does.
  if (kind !== "passing") {
    consecutivePassingFailures = 0;
    return;
  }
  consecutivePassingFailures += 1;
  if (consecutivePassingFailures % PHOTO_CHECK_ALERT_AFTER !== 0) return;
  const status = (err as { status?: unknown } | null)?.status;
  reportOperationalAlert("photo_check_failing", {
    consecutiveFailures: consecutivePassingFailures,
    status: typeof status === "number" ? status : null,
    error: err instanceof Error ? err.name : "unknown",
  });
}
/** Test seam: the count of consecutive passing failures, and a reset. */
export function __photoCheckFailureStreakForTest(reset = false): number {
  if (reset) consecutivePassingFailures = 0;
  return consecutivePassingFailures;
}

/** What a member reads when the check could not run, by how lasting the failure is. No internal names. */
export const PHOTO_CHECK_FAILED_WARNING: Record<PhotoCheckFailureKind, string> = {
  passing: "The photo check is not working right now, so this photo could not be checked. Check it again in a few minutes.",
  lasting: "This photo could not be opened for checking. Try a different photo.",
};

/** An unclassified photo: no subject is claimed, so no picture is drawn from it. */
function notAnalyzed(sha256: string | undefined, warning: string, checkFailure?: PhotoCheckFailureKind): SourceImageAnalysis {
  return {
    ...(checkFailure ? { checkFailure } : {}),
    subjectKind: "detection_failed",
    confidence: "low",
    hasUsableHumanFace: false,
    hasUsableSubject: false,
    subjectCount: 0,
    detections: [],
    suggestedRenderMode: "t2i_fallback",
    warnings: [warning],
    classificationMethod: "not_analyzed",
    analyzerVersion: SOURCE_IMAGE_ANALYZER_VERSION,
    sourceImageSha256: sha256,
  };
}

export interface AnalyzeSourceImageOptions {
  /** Skip the AI vision check (the admin debug surface): the photo is returned unclassified, uncached. */
  skipAiFallback?: boolean;
  /** Force a fresh analysis even when a cached one exists. */
  bypassCache?: boolean;
  /**
   * Called once each time this analysis actually asks the paid vision check
   * and gets an answer (never on a cache hit), so a caller can record that
   * call's cost: a cached result does not say whether this request paid.
   */
  onPaidCheck?: () => Promise<void>;
}

export interface AnalyzeSourceImageRef {
  /** Object storage path on the upload_image_metadata table. */
  uploadedObjectPath: string;
  /** Resolvable URL the AI vision check can fetch. */
  imageUrl: string;
}

/**
 * Analyze a source image; returns SourceImageAnalysis. Caches result on
 * upload_image_metadata keyed by sha256 + analyzer version.
 */
export async function analyzeSourceImage(
  ref: AnalyzeSourceImageRef,
  opts: AnalyzeSourceImageOptions = {},
): Promise<SourceImageAnalysis> {
  const meta = await loadUploadMeta(ref.uploadedObjectPath);
  const sha256 = meta?.arachnidSha256Hex ?? undefined;

  // 1. Cache hit?
  // A stored check that did not run (photoCheckJob.ts keeps it beside a
  // failed state so the photo can say why, Issue #1204) is no answer: the
  // check is asked again. The two go together; remove neither alone.
  const cached = meta?.sourceImageAnalysis as SourceImageAnalysis | null | undefined;
  // A stored analysis without the child reading predates it and is checked
  // again here, at the photo's next use (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md,
  // intent 4), so a stored photo is held to the same line as a new one.
  if (!opts.bypassCache && cached && meta?.sourceImageAnalysisVersion === SOURCE_IMAGE_ANALYZER_VERSION
    && cached.classificationMethod !== "not_analyzed" && typeof cached.plainlyChild === "boolean") {
    return cached;
  }

  // The AI vision check is the analysis (David, Q9, Issue #945). The fal
  // object detector that ran first is gone: its endpoint no longer exists, so
  // every photo read as "no detectable subject" and was refused, and the
  // check below was never reached. Its prompt carries the people-or-pets rule
  // (FACT_SOURCE_CLASSIFIER_SYSTEM_DEFAULT).
  // Neither a skip nor a failure is cached: a later analysis of the same
  // photo asks the check again rather than inherit "not classified".
  if (opts.skipAiFallback) {
    return notAnalyzed(sha256, "The photo check was skipped, so this photo was not classified.");
  }
  let analysis: SourceImageAnalysis;
  try {
    const verdict = await tier3(ref.imageUrl);
    analysis = {
      ...verdict,
      detections: [],
      classificationMethod: "ai_vision_fallback",
      analyzerVersion: SOURCE_IMAGE_ANALYZER_VERSION,
      sourceImageSha256: sha256,
    };
  } catch (err) {
    // Paid AI work is paused (launch Phase 11, increment 4): nothing was sent
    // and the check is no judge of the photo, so the refusal goes to the
    // caller, which refuses the photo. Never "not analysed", and never counted
    // towards the photo check's failing alert.
    if (isAiPaused(err)) throw err;
    // The model answered and its answer was unusable: paid for all the same,
    // so the account's own cost row is written too (Issue #1307, case 2). A
    // failure before an answer costs nothing and writes none.
    if (err instanceof Tier3VisionError) await opts.onPaidCheck?.();
    const kind = photoCheckFailureKind(err);
    logger.warn({ err, kind, expected: err instanceof Tier3VisionError }, "[analyzeSourceImage] the photo check failed; the photo is not classified");
    recordCheckFailed(kind, err);
    return notAnalyzed(sha256, PHOTO_CHECK_FAILED_WARNING[kind], kind);
  }
  consecutivePassingFailures = 0;
  await opts.onPaidCheck?.();

  // 5. Cache write-through.
  if (meta) {
    try {
      await db
        .update(uploadImageMetadataTable)
        .set({
          sourceImageAnalysis: analysis,
          sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION,
        })
        .where(eq(uploadImageMetadataTable.objectPath, ref.uploadedObjectPath));
    } catch (err) {
      logger.warn({ err, objectPath: ref.uploadedObjectPath }, "[analyzeSourceImage] cache write failed (non-fatal)");
    }
  }

  return analysis;
}

async function loadUploadMeta(objectPath: string): Promise<{
  arachnidSha256Hex: string | null;
  sourceImageAnalysis: unknown;
  sourceImageAnalysisVersion: string | null;
} | null> {
  const [row] = await db
    .select({
      arachnidSha256Hex: uploadImageMetadataTable.arachnidSha256Hex,
      sourceImageAnalysis: uploadImageMetadataTable.sourceImageAnalysis,
      sourceImageAnalysisVersion: uploadImageMetadataTable.sourceImageAnalysisVersion,
    })
    .from(uploadImageMetadataTable)
    .where(eq(uploadImageMetadataTable.objectPath, objectPath))
    .limit(1);
  return row ?? null;
}

// ─── Render-mode resolution ──────────────────────────────────────────────

/** Map subject render mode → engine generation mode. */
export function generationModeFromSubjectRenderMode(mode: SubjectRenderMode): GenerationMode {
  return mode === "t2i_fallback" ? "t2i" : "i2i";
}

/** Sentinel SourceImageAnalysis used when the caller has no reference image at all. */
export function noImageAnalysis(): SourceImageAnalysis {
  return {
    subjectKind: "scene_no_clear_subject",
    confidence: "high",
    hasUsableHumanFace: false,
    hasUsableSubject: false,
    subjectCount: 0,
    detections: [],
    suggestedRenderMode: "t2i_fallback",
    warnings: [],
    classificationMethod: "not_analyzed",
    analyzerVersion: SOURCE_IMAGE_ANALYZER_VERSION,
  };
}

