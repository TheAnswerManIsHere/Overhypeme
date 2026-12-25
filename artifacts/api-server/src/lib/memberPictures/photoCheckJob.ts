/**
 * @purpose The job that runs a member photo's subject check (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §1), admitted by lib/photoSubjectCheck.ts when a photo is ingested, by a member's Check again, or by the backfill: it prepares the photo, runs the paid vision check (or reads a current stored analysis), and writes the verdict and the 'checked' state in one committed update, or 'failed'. One run per admitted request, never repeated automatically: a run taken back from a stopped holder records 'failed' without a call.
 * @subsystem studio
 */
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { liveContent } from "../contentVisibility";
import { db } from "@workspace/db";
import { uploadImageMetadataTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";
import { registerJobHandler, type JobHandler } from "../asyncJobs";
import { logger } from "../logger";
import { aiPauseReasonOf, isAccountReason } from "../costLedger/pause";
import { nextUtcDay } from "../costLedger/record";
import { PHOTO_SUBJECT_CHECK_QUEUE, SUBJECT_CHECK_LIMIT_MS, admitSubjectCheck, needsSubjectCheck, verdictOf, type AdmittedSubjectCheck } from "../photoSubjectCheck";
import { analyzeMemberPhoto } from "./command";

const t = uploadImageMetadataTable;

/** The recovery this queue declares: a run taken back from a stopped holder records 'failed' and calls nothing. */
export const PHOTO_CHECK_RECOVERY_PROTOCOL = 1;

/** The photo, still live and still waiting for this very check (its generation), as an update's condition. */
const waitingFor = (c: AdmittedSubjectCheck) => and(
  eq(t.objectPath, c.objectPath), liveContent(t), eq(t.subjectCheckState, "pending"),
  eq(t.subjectCheckRequestedAt, new Date(c.requestedAt)),
);

/** Record this check's outcome, only on the photo still waiting for it: a newer request is never overwritten. */
async function settle(c: AdmittedSubjectCheck, set: Partial<typeof t.$inferInsert>): Promise<void> {
  await db.update(t).set(set).where(waitingFor(c));
}

export async function runPhotoSubjectCheck(check: AdmittedSubjectCheck): Promise<"person" | "pet" | "unusable" | "failed" | "skipped"> {
  const { objectPath, userId } = check;
  const startedAt = new Date();
  const [row] = await db.select({ userId: t.userId, match: t.arachnidMatchType, purpose: t.purpose }).from(t).where(waitingFor(check)).limit(1);
  if (!row || row.match || row.userId !== userId) return "skipped";
  try {
    // A friend's photo is checked through its one tracked engine copy, and not
    // at all once it has closed (plan PLAN_OVERHYPE_WHO.md, C3).
    const { analysis } = await analyzeMemberPhoto(userId, objectPath, { friend: row.purpose === "friend" });
    const verdict = verdictOf(analysis);
    if (!verdict) {
      // The unclassified analysis is kept with the state, so the photo can
      // say whether its failure is about it or about the check (Issue #1204).
      // It is no verdict: a later check of the photo still runs.
      await settle(check, { subjectCheckState: "failed", sourceImageAnalysis: analysis, sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION });
      return "failed";
    }
    // The verdict counts as stored only once this commits: the analyser's own
    // cache write is best-effort, so it is written here again, with the state.
    await settle(check, { subjectCheckState: "checked", sourceImageAnalysis: analysis, sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION });
    return verdict.subject;
  } catch (err) {
    // Paused (launch Phase 11, increment 4): nothing was checked, and the
    // photo stays pending for this very check. The queue puts the job back to
    // wait and runs it after the resume; the backfill settles it itself. When
    // it is this account that is stopped, the queue runs it when the next UTC
    // day starts, and the photo says so, so it never reads as abandoned and is
    // not offered again meanwhile (Issue #2071).
    const pausedFor = aiPauseReasonOf(err);
    if (pausedFor) {
      // Counted from the start: a refusal just before midnight never waits out the next day too.
      if (isAccountReason(pausedFor)) await settle(check, { subjectCheckDeferredUntil: nextUtcDay(startedAt) });
      throw err;
    }
    logger.warn({ err, objectPath }, "[photo-subject-check] the check could not run");
    await settle(check, { subjectCheckState: "failed" }).catch(() => undefined);
    return "failed";
  }
}

/** The queue's handler; exported for the tests that drive a reclaimed row through it. */
export const photoSubjectCheckHandler: JobHandler = {
  run: async (payload, row) => {
    const check = payload as AdmittedSubjectCheck;
    // A row the reclaim took back from a stopped holder carries the queue's
    // protocol stamp. Its earlier run may have reached the paid check, so it
    // is not run again: the photo reads as failed, for the member's Check
    // again, which admits a new generation with its own job (plan §1).
    if (row?.recoveryProtocol != null) {
      logger.info({ objectPath: check.objectPath }, "[photo-subject-check] an interrupted check is recorded as failed, not run again");
      await settle(check, { subjectCheckState: "failed" });
      return { ok: true };
    }
    await runPhotoSubjectCheck(check);
    // The outcome is on the photo; the job itself never retries a paid check.
    return { ok: true };
  },
  // A run ended at its execution limit spends its one attempt: failed, for Check again.
  onAbandon: async (row) => {
    await settle(row.payload as AdmittedSubjectCheck, { subjectCheckState: "failed" });
  },
};

/** The photo check's estimated price per photo. */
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
      needsSubjectCheck,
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
    // The same admission as an upload or Check again: a photo whose check is
    // already pending and can still finish is left to it, counted as skipped.
    const admitted = await admitSubjectCheck(objectPath, userId!);
    try {
      counts[admitted ? await runPhotoSubjectCheck(admitted) : "skipped"] += 1;
    } catch (err) {
      const pausedFor = aiPauseReasonOf(err);
      if (!pausedFor || !admitted) throw err;
      // One account's stop is no reason to stop the run: its photo waits for a later one.
      if (isAccountReason(pausedFor)) {
        await settle(admitted, { subjectCheckState: "failed", subjectCheckDeferredUntil: null }).catch(() => undefined);
        counts.skipped += 1;
        continue;
      }
      // Paused: this photo was not checked. It reads as failed, for Check
      // again or the next run (it is still selected), and the run stops here:
      // the backfill is resumable, so a run after the resume checks the rest.
      await settle(admitted, { subjectCheckState: "failed" }).catch(() => undefined);
      throw new Error(`Paid AI work is paused; the backfill stopped after ${counts.person + counts.pet + counts.unusable + counts.failed} checks. Run it again after the resume.`, { cause: err });
    }
  }
  return counts;
}

export function registerPhotoSubjectCheckHandler(): void {
  // `fast`: a member may be waiting on the AI Image page for this photo. The
  // recovery protocol and fast reclaim end a stopped holder's check within
  // its lease, as 'failed', instead of returning it to pending to run again.
  registerJobHandler(PHOTO_SUBJECT_CHECK_QUEUE, photoSubjectCheckHandler, {
    lane: "fast", executionLimitMs: SUBJECT_CHECK_LIMIT_MS,
    recoveryProtocol: PHOTO_CHECK_RECOVERY_PROTOCOL, fastReclaim: true,
  });
}
