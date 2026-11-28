/**
 * @purpose The job that runs a member photo's subject check (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §1), queued by lib/photoSubjectCheck.ts when a photo is ingested, by a member's Check again, or by the backfill: it prepares the photo, runs the paid vision check under the member's budget gate (or reads a current stored analysis), and writes the verdict and the 'checked' state in one committed update, or 'failed'. One attempt per request, never retried automatically.
 * @subsystem studio
 */
import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { liveContent } from "../contentVisibility";
import { db } from "@workspace/db";
import { uploadImageMetadataTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";
import { registerJobHandler, type JobHandler } from "../asyncJobs";
import { logger } from "../logger";
import { PHOTO_SUBJECT_CHECK_QUEUE, SUBJECT_CHECK_COLUMNS, SUBJECT_CHECK_LIMIT_MS, storedSubjectOf, verdictOf } from "../photoSubjectCheck";
import { analyzeMemberPhoto } from "./command";

interface PhotoCheckPayload { objectPath: string; userId: string }

const t = uploadImageMetadataTable;

/** Record the outcome on a photo still live and still waiting for this check. */
async function settle(objectPath: string, set: Partial<typeof t.$inferInsert>): Promise<void> {
  await db.update(t).set(set).where(and(eq(t.objectPath, objectPath), liveContent(t), eq(t.subjectCheckState, "pending")));
}

export async function runPhotoSubjectCheck(payload: PhotoCheckPayload): Promise<"checked" | "failed" | "skipped"> {
  const { objectPath, userId } = payload;
  const [row] = await db.select({ userId: t.userId, isLive: liveContent(t), match: t.arachnidMatchType })
    .from(t).where(eq(t.objectPath, objectPath)).limit(1);
  if (!row || !row.isLive || row.match || row.userId !== userId) return "skipped";
  try {
    const { analysis } = await analyzeMemberPhoto(userId, objectPath);
    if (!verdictOf(analysis)) {
      await settle(objectPath, { subjectCheckState: "failed" });
      return "failed";
    }
    // The verdict counts as stored only once this commits: the analyser's own
    // cache write is best-effort, so it is written here again, with the state.
    await settle(objectPath, { subjectCheckState: "checked", sourceImageAnalysis: analysis, sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION });
    return "checked";
  } catch (err) {
    logger.warn({ err, objectPath }, "[photo-subject-check] the check could not run");
    await settle(objectPath, { subjectCheckState: "failed" }).catch(() => undefined);
    return "failed";
  }
}

const handler: JobHandler = {
  run: async (payload) => {
    await runPhotoSubjectCheck(payload as PhotoCheckPayload);
    // The outcome is on the photo; the job itself never retries a paid check.
    return { ok: true };
  },
  // A run that never came back (a restart past the execution limit) is
  // abandoned, not retried: the photo reads as failed, for Check again.
  onAbandon: async (row) => {
    const { objectPath } = row.payload as PhotoCheckPayload;
    await settle(objectPath, { subjectCheckState: "failed" });
  },
};

/** The photo check's estimated price per photo, as the budget gate prices it. */
export const PHOTO_CHECK_USD = 0.002;

export interface SubjectCheckBackfillCounts {
  /** Photos with no current verdict (live, unquarantined, raw). */
  population: number;
  estimatedUsd: number;
  person: number;
  pet: number;
  unusable: number;
  failed: number;
  skipped: number;
}

/**
 * The one-time backfill (plan §1): every live, unquarantined raw photo with no
 * current verdict gets its check once. Idempotent and resumable: a photo that
 * already has a verdict is never selected, so a second run checks only what
 * the first left. A dry run (`apply: false`) counts and prices, and calls
 * nothing. `allowanceUsd` is the run's ceiling: a population whose estimate
 * reaches it is refused before anything is called (the paid-run rule's stop).
 * `userIds` narrows it to those accounts' photos (an operator re-running one
 * account; the tests).
 */
export async function backfillSubjectChecks(opts: { apply: boolean; allowanceUsd: number; userIds?: string[] }): Promise<SubjectCheckBackfillCounts> {
  const rows = await db.select({ objectPath: t.objectPath, userId: t.userId })
    .from(t)
    .where(and(
      liveContent(t), isNull(t.arachnidMatchType), isNull(t.transform), isNotNull(t.userId),
      opts.userIds ? inArray(t.userId, opts.userIds) : undefined,
      or(isNull(t.sourceImageAnalysisVersion), ne(t.sourceImageAnalysisVersion, SOURCE_IMAGE_ANALYZER_VERSION),
        sql`${t.sourceImageAnalysis}->>'classificationMethod' = 'not_analyzed'`),
    ));
  const counts: SubjectCheckBackfillCounts = {
    population: rows.length, estimatedUsd: +(rows.length * PHOTO_CHECK_USD).toFixed(4),
    person: 0, pet: 0, unusable: 0, failed: 0, skipped: 0,
  };
  if (!opts.apply) return counts;
  if (counts.estimatedUsd >= opts.allowanceUsd) {
    throw new Error(`The backfill's estimate ($${counts.estimatedUsd}) reaches its allowance ($${opts.allowanceUsd}); nothing was checked.`);
  }
  for (const { objectPath, userId } of rows) {
    await db.update(t).set({ subjectCheckState: "pending", subjectCheckRequestedAt: new Date() }).where(eq(t.objectPath, objectPath));
    const outcome = await runPhotoSubjectCheck({ objectPath, userId: userId! });
    if (outcome !== "checked") { counts[outcome] += 1; continue; }
    const [row] = await db.select(SUBJECT_CHECK_COLUMNS).from(t).where(eq(t.objectPath, objectPath)).limit(1);
    const verdict = row ? storedSubjectOf(row) : null;
    if (verdict?.state === "checked") counts[verdict.subject] += 1; else counts.failed += 1;
  }
  return counts;
}

export function registerPhotoSubjectCheckHandler(): void {
  // `fast`: a member may be waiting on the Overhype page for this photo.
  registerJobHandler(PHOTO_SUBJECT_CHECK_QUEUE, handler, { lane: "fast", executionLimitMs: SUBJECT_CHECK_LIMIT_MS });
}
