/**
 * @purpose A member photo's subject check — person, pet or unusable — asked once when the photo is ingested and stored, then only read (launch Phase 7 amendment, plan docs/plans/PLAN_PHASE7_OVERHYPES.md §1): requesting a check (admitted once per photo by a conditional mark, then queued as that request's own job), reading the stored verdict with a pending that can no longer finish read as failed, and the verdict a stored analysis means. The job that runs the check is lib/memberPictures/photoCheckJob.ts.
 * @subsystem studio
 */
import { isPhotoConfirmed } from "./photoConfirmation";
import { liveContent } from "./contentVisibility";
import { and, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { uploadImageMetadataTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION, type SourceImageAnalysis } from "@workspace/api-zod";
import { enqueueJob } from "./asyncJobs";
import { logger } from "./logger";

export const PHOTO_SUBJECT_CHECK_QUEUE = "photo_subject_check";

/**
 * The longest one check may run (the job's execution limit). A `pending`
 * older than this, plus margin, can no longer finish: its job ended without
 * writing (a restart, a lost write), so it reads as `failed`, which a member's
 * Check again can retry. Nothing retries it automatically: each try is paid.
 */
export const SUBJECT_CHECK_LIMIT_MS = 3 * 60_000;
const PENDING_STALE_MS = SUBJECT_CHECK_LIMIT_MS + 2 * 60_000;

export type PhotoSubject = "person" | "pet";

/** What a photo's check says, as the picker and the AI Image page read it. */
export type StoredSubjectCheck =
  | { state: "checked"; subject: PhotoSubject }
  | { state: "checked"; subject: "unusable"; reason: string }
  /** `waitingUntil`: put back on purpose, not running; its account's AI work is stopped until then (Issue #2071). */
  | { state: "pending"; waitingUntil?: string }
  | { state: "failed"; lasting?: true }
  | { state: "unchecked" };

/** The fields of an analysis the verdict is read from. */
export interface AnalysisVerdictFields {
  classificationMethod?: string | null;
  suggestedRenderMode?: string | null;
  warnings?: string[] | null;
  /** Set on a check that did not run: "lasting" when the failure is about this photo (Issue #1204). */
  checkFailure?: SourceImageAnalysis["checkFailure"] | null;
  /** The child reading; absent on an analysis stored before it existed. */
  plainlyChild?: boolean | null;
}

/** What a member reads when a photo plainly shows a child. */
export const CHILD_PHOTO_REASON = "This photo looks like it shows a child. AI Images can only be made from photos of adults (or pets). Use a different photo.";

/**
 * The verdict a stored analysis means, or null when it is no verdict (the
 * check did not run). The one mapping: the live check (`checkMemberPhoto`)
 * reads its answer through this too.
 */
export function verdictOf(analysis: AnalysisVerdictFields | null | undefined): Extract<StoredSubjectCheck, { state: "checked" }> | null {
  if (!analysis || analysis.classificationMethod === "not_analyzed") return null;
  // A photo that plainly shows a child is never drawn, for Me or for Someone
  // Else (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 4; Q44: 1): an ordinary
  // "can't use this photo", never a child-safety case.
  if (analysis.plainlyChild === true) return { state: "checked", subject: "unusable", reason: CHILD_PHOTO_REASON };
  if (analysis.suggestedRenderMode === "nonhuman_subject_i2i") return { state: "checked", subject: "pet" };
  if (analysis.suggestedRenderMode === "human_identity_i2i") return { state: "checked", subject: "person" };
  const why = analysis.warnings?.length ? `: ${analysis.warnings.join("; ")}` : "";
  return { state: "checked", subject: "unusable", reason: `This photo cannot be used${why}. Use a photo with one clear face or pet.` };
}

/** The columns `storedSubjectOf` reads; select them with `SUBJECT_CHECK_COLUMNS`. */
export interface SubjectCheckColumns {
  subjectCheckState: string | null;
  subjectCheckRequestedAt: Date | string | null;
  subjectCheckDeferredUntil?: Date | string | null;
  analysisVersion: string | null;
  analysis: AnalysisVerdictFields | null;
}

const t = uploadImageMetadataTable;

/** The columns to select alongside a photo so its stored check can be read. Only the verdict's fields leave the database. */
export const SUBJECT_CHECK_COLUMNS = {
  subjectCheckState: t.subjectCheckState,
  subjectCheckRequestedAt: t.subjectCheckRequestedAt,
  subjectCheckDeferredUntil: t.subjectCheckDeferredUntil,
  analysisVersion: t.sourceImageAnalysisVersion,
  analysis: sql<AnalysisVerdictFields | null>`CASE WHEN ${t.sourceImageAnalysis} IS NULL THEN NULL ELSE jsonb_build_object(
    'classificationMethod', ${t.sourceImageAnalysis}->'classificationMethod',
    'suggestedRenderMode', ${t.sourceImageAnalysis}->'suggestedRenderMode',
    'warnings', ${t.sourceImageAnalysis}->'warnings',
    'checkFailure', ${t.sourceImageAnalysis}->'checkFailure',
    'plainlyChild', ${t.sourceImageAnalysis}->'plainlyChild') END`,
};

/**
 * A photo's stored check. A current-version verdict wins whatever the state
 * column says (the live check stores one without touching it). A pending
 * check too old to finish reads as failed, its age counted from when it was
 * asked or, when it was put back on purpose, from when it was due again.
 */
export function storedSubjectOf(row: SubjectCheckColumns, now: number = Date.now()): StoredSubjectCheck {
  const current = row.analysisVersion === SOURCE_IMAGE_ANALYZER_VERSION;
  if (current) {
    const verdict = verdictOf(row.analysis);
    if (verdict) return verdict;
  }
  if (row.subjectCheckState === "pending") {
    if (row.subjectCheckRequestedAt == null) return { state: "failed" };
    const due = row.subjectCheckDeferredUntil == null ? 0 : new Date(row.subjectCheckDeferredUntil).getTime();
    if (due > now) return { state: "pending", waitingUntil: new Date(due).toISOString() };
    return now - Math.max(new Date(row.subjectCheckRequestedAt).getTime(), due) < PENDING_STALE_MS ? { state: "pending" } : { state: "failed" };
  }
  // A failed check whose stored reason is about the photo itself, not the
  // check (Issue #1204, item 3): a different photo is the way on.
  if (row.subjectCheckState === "failed" && current && row.analysis?.checkFailure === "lasting") {
    return { state: "failed", lasting: true };
  }
  // 'failed', or 'checked' with no current verdict (the analyser's version moved on).
  return row.subjectCheckState ? { state: "failed" } : { state: "unchecked" };
}

/** A photo with no current verdict: never analysed, analysed by an older version, or not classified. */
export const needsSubjectCheck: SQL = or(
  isNull(t.sourceImageAnalysisVersion),
  sql`${t.sourceImageAnalysisVersion} <> ${SOURCE_IMAGE_ANALYZER_VERSION}`,
  sql`${t.sourceImageAnalysis}->>'classificationMethod' = 'not_analyzed'`,
)!;

/** A live, unquarantined photo of this owner (or of anyone, with no owner given). */
function checkablePhoto(objectPath: string, userId?: string): SQL | undefined {
  return and(
    eq(t.objectPath, objectPath),
    userId ? eq(t.userId, userId) : undefined,
    liveContent(t),
    isNull(t.arachnidMatchType),
  );
}

/** One admitted check: the photo, its owner, and the request's generation (the pending mark's time). */
export interface AdmittedSubjectCheck { objectPath: string; userId: string; requestedAt: string }

/**
 * Admit one check for a photo: mark it `pending`, stamped with a new request
 * time, unless it already has a current verdict or a check that can still
 * finish. The conditional mark is the one admission point, shared by the
 * upload, Check again and the backfill, so overlapping requests coalesce into
 * one check. The stamp is the check's generation: only the run admitted with
 * it may record an outcome, so an older interrupted check can neither write
 * over a newer one nor swallow it.
 */
export async function admitSubjectCheck(objectPath: string, userId: string): Promise<AdmittedSubjectCheck | null> {
  // The check sends the photo to an outside service, so a photo with no
  // confirmation is never admitted (launch Phase 14, increment 5); its first
  // new use asks for one.
  if (!(await isPhotoConfirmed(userId, objectPath))) return null;
  const stale = new Date(Date.now() - PENDING_STALE_MS);
  const [marked] = await db.update(t)
    .set({ subjectCheckState: "pending", subjectCheckRequestedAt: new Date(), subjectCheckDeferredUntil: null })
    .where(and(
      checkablePhoto(objectPath, userId),
      needsSubjectCheck,
      or(isNull(t.subjectCheckState), sql`${t.subjectCheckState} <> 'pending'`, sql`greatest(${t.subjectCheckRequestedAt}, ${t.subjectCheckDeferredUntil}) < ${stale}`),
    ))
    .returning({ requestedAt: t.subjectCheckRequestedAt });
  return marked?.requestedAt ? { objectPath, userId, requestedAt: marked.requestedAt.toISOString() } : null;
}

/** The queue's dedupe key for one admitted check: one job per generation, never one per photo. */
export const subjectCheckJobKey = (c: Pick<AdmittedSubjectCheck, "objectPath" | "requestedAt">) => `${c.objectPath}@${c.requestedAt}`;

/**
 * Ask for a photo's check: admitted (above) and queued. Never throws, the
 * closing read included: an upload or a sign-in must not fail, and a detached
 * caller must not take the process down, because a check could not be queued
 * or read. A failed read answers `failed` and records nothing.
 */
export async function requestSubjectCheck(objectPath: string, userId: string): Promise<StoredSubjectCheck> {
  try {
    const admitted = await admitSubjectCheck(objectPath, userId);
    if (admitted) {
      await enqueueJob({ queue: PHOTO_SUBJECT_CHECK_QUEUE, payload: { ...admitted }, dedupeKey: subjectCheckJobKey(admitted), maxAttempts: 1 });
    }
  } catch (err) {
    logger.warn({ err, objectPath }, "[photo-subject-check] the check could not be queued");
  }
  try {
    return await readSubjectCheck(objectPath, userId);
  } catch (err) {
    logger.warn({ err, objectPath }, "[photo-subject-check] the check could not be read");
    return { state: "failed" };
  }
}

/** A photo's stored check, read only: never asks for one. Unchecked when the photo is not this member's live photo. */
export async function readSubjectCheck(objectPath: string, userId: string): Promise<StoredSubjectCheck> {
  return (await readSubjectCheckWithAnalysis(objectPath, userId)).check;
}

/** The stored check with the verdict's fields it was read from, for a caller that words its own refusal (lib/profilePhotoCheck.ts). Read only. */
export async function readSubjectCheckWithAnalysis(objectPath: string, userId: string): Promise<{ check: StoredSubjectCheck; analysis: AnalysisVerdictFields | null }> {
  const [row] = await db.select(SUBJECT_CHECK_COLUMNS).from(t).where(checkablePhoto(objectPath, userId)).limit(1);
  return row ? { check: storedSubjectOf(row), analysis: row.analysis } : { check: { state: "unchecked" }, analysis: null };
}
