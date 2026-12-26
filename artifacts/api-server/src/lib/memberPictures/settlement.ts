/**
 * @purpose Every member's AI picture settles, delivered as the member's own or its credit returned, never both and never neither (launch Phase 7, increment 2; plan PLAN_PHASE7_IMAGE_OFFERING.md §2): the delivery the worker commits with the picture, the return written when a picture ends failed, and the repeated recovery pass that settles a failed, abandoned or stranded picture without depending on the queue's best-effort abandonment hook.
 * @subsystem visual-pipeline
 *
 * Delivering and returning are serialised on a lock of the picture's attempt
 * row (`SELECT … FOR UPDATE`), and each re-reads the other's mark under it:
 * a returned picture is never delivered, a delivered one never returned.
 * Migration 0173's triggers refuse either second write if this ever slips.
 *
 * The invariant the tests hold: no member picture ends failed with its spend
 * standing and no return, and none is delivered with a return.
 */
import { restrictOnArrival } from "../reports/arrival";
import { publiclyAvailable } from "../itemStatus";
import { DECIDED_REMOVAL } from "../reports/restrictionSql";
import { lockFactShared } from "../factWriteGuard";
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { asyncJobsTable, db, imagePromptAttemptsTable, userAiImagesTable, type ImagePromptAttempt } from "@workspace/db";
import { pictureCreditState, pictureHasLedgerRow, returnedPictures, returnPictureCredit } from "../credits/pictures";
import type { PictureBox } from "@workspace/api-zod";
import type { Executor } from "../visualConceptOwner";
import { logger } from "../logger";
import { IMAGE_GENERATION_QUEUE, IMAGE_PROMPT_QUEUE, imageJobDedupeKey, promptJobDedupeKey } from "../imagePromptAttempts";
import { LATE_AFTER_RETURN_ERROR_CODE, STRANDED_ERROR_CODE } from "./failures";
import { generatePermalinkSlug } from "../permalinkSlug";
import { isConstraintViolation } from "../webhookHandlers";
import { closeFriendPhoto } from "./friendPhoto";
import { creditHeatBestEffort } from "../heat";


/** What a member's picture row in My content records it as. */
export const MEMBER_PICTURE_IMAGE_TYPE = "member_picture";

/** A picture with no live job for this long, not delivered and not failed, is stranded. */
const STRANDED_AFTER_MS = 5 * 60_000;
import { PICTURE_DEADLINE_MS } from "./deadline";
export { PICTURE_DEADLINE_MS };

type LockedAttempt = Pick<ImagePromptAttempt, "id" | "userId" | "factId" | "gagId" | "memberRequestId" | "renderControls" | "memberIsPublic" | "memberFriendUpload" | "generatedImageObjectPath" | "error" | "memberSubject" | "sourceImageSha256">;

async function lockAttempt(attemptId: number, tx: Executor): Promise<LockedAttempt | null> {
  const [row] = await tx.select({
    id: imagePromptAttemptsTable.id,
    userId: imagePromptAttemptsTable.userId,
    factId: imagePromptAttemptsTable.factId,
    gagId: imagePromptAttemptsTable.gagId,
    memberRequestId: imagePromptAttemptsTable.memberRequestId,
    renderControls: imagePromptAttemptsTable.renderControls,
    memberIsPublic: imagePromptAttemptsTable.memberIsPublic,
    memberFriendUpload: imagePromptAttemptsTable.memberFriendUpload,
    generatedImageObjectPath: imagePromptAttemptsTable.generatedImageObjectPath,
    error: imagePromptAttemptsTable.error,
    memberSubject: imagePromptAttemptsTable.memberSubject,
    sourceImageSha256: imagePromptAttemptsTable.sourceImageSha256,
  }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId)).for("update").limit(1);
  return row ?? null;
}

/**
 * Delivered is the attempt's own record: delivery writes the stored path in
 * the same transaction as the member's `user_ai_images` row, and nothing
 * clears it. The row is the member's copy, which they may delete and the
 * purger then removes, so its absence never means "not delivered" (Codex
 * review, PR #1300).
 */
async function isDelivered(attempt: Pick<LockedAttempt, "id" | "generatedImageObjectPath">, tx: Executor): Promise<boolean> {
  if (attempt.generatedImageObjectPath) return true;
  const [row] = await tx.select({ id: userAiImagesTable.id }).from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attempt.id)).limit(1);
  return !!row;
}

/**
 * A returned picture is finished: no stage does more work for it (Codex
 * review, PR #1300). Read before each new paid call and at each stage's start;
 * delivery re-reads it under the attempt lock, so a return that lands after
 * this read still stops the picture reaching the member.
 */
export async function isReturnedPicture(attemptId: number, tx: Executor = db): Promise<boolean> {
  return (await returnedPictures([attemptId], tx)).has(attemptId);
}

/** Thrown inside a paid call's authorisation when the picture's credit was already returned. */
export class PictureReturnedError extends Error {
  constructor(readonly attemptId: number) {
    super(`member picture ${attemptId} was stopped and its Hypium returned`);
    this.name = "PictureReturnedError";
  }
}

/** The words a returned picture that had no failure of its own is left with. */
export const RETURNED_MESSAGE = "This picture finished after it had been stopped and its Hypium returned.";

/**
 * Leave a returned picture reading failed, whatever its error column held:
 * a stage that found it returned writes this and stops. Under the attempt
 * lock, and a no-op for a picture that already has its failure.
 */
export async function markReturnedPictureFailed(attemptId: number, tx: Executor): Promise<void> {
  const attempt = await lockAttempt(attemptId, tx);
  if (!attempt || attempt.error) return;
  await tx.update(imagePromptAttemptsTable)
    .set({ error: RETURNED_MESSAGE, errorCode: LATE_AFTER_RETURN_ERROR_CODE, updatedAt: new Date() })
    .where(eq(imagePromptAttemptsTable.id, attemptId));
}

export function isMemberPicture(attempt: Pick<ImagePromptAttempt, "memberRequestId">): boolean {
  return attempt.memberRequestId != null;
}

type DeliveryOutcome = "delivered" | "already_delivered" | "returned";

/**
 * Deliver a finished member picture as its owner's own, inside the worker's
 * completion transaction: the attempt's stored path and the `user_ai_images`
 * row commit together. A picture whose credit was already returned (the
 * recovery pass got there first) is not delivered and its path is not stored;
 * the caller writes nothing more. A failure here fails the whole transaction,
 * so the picture is retried (and collected, never paid for again) or, at the
 * end, failed and returned; it is never swallowed.
 */
export async function deliverMemberPicture(attemptId: number, storedPath: string, tx: Executor, markedPath: string | null = null, boxes: PictureBox[] | null = null): Promise<DeliveryOutcome> {
  const attempt = await lockAttempt(attemptId, tx);
  if (!attempt || !attempt.userId) throw new Error(`member picture ${attemptId} has no owner to deliver to`);
  if (await isDelivered(attempt, tx)) return "already_delivered";
  if ((await pictureCreditState(attemptId, tx)).returned) {
    if (!attempt.error) {
      await tx.update(imagePromptAttemptsTable)
        .set({ error: RETURNED_MESSAGE, errorCode: LATE_AFTER_RETURN_ERROR_CODE, updatedAt: new Date() })
        .where(eq(imagePromptAttemptsTable.id, attemptId));
    }
    return "returned";
  }
  await tx.update(imagePromptAttemptsTable)
    // member_delivered_at is the drawing screen's timing sample (plan
    // PLAN_DRAWING_SHOW.md): written here, once, and nowhere else.
    .set({ generatedImageObjectPath: storedPath, error: null, errorCode: null, memberDeliveredAt: new Date(), updatedAt: new Date() })
    .where(eq(imagePromptAttemptsTable.id, attemptId));
  const rc = (attempt.renderControls ?? {}) as { styleId?: string | null };
  // Every delivered picture is an AI Image with its own link (plan
  // PLAN_PHASE7_OVERHYPES.md §2), with the visibility frozen on the attempt when
  // it was admitted: private since 2026-12-24 (plan PLAN_ONE_BUILDER.md, Q6: 1);
  // one admitted public before then still arrives public. A slug collision is retried under a savepoint,
  // so it never fails the completion transaction.
  let aiImageId: number | null = null;
  for (let tries = 1; ; tries++) {
    try {
      await (tx as unknown as { transaction: (fn: (sp: Executor) => Promise<unknown>) => Promise<unknown> }).transaction(async (sp) => {
        const [row] = await sp.insert(userAiImagesTable).values({
          userId: attempt.userId!,
          factId: attempt.factId,
          gender: "neutral",
          storagePath: storedPath,
          imageType: MEMBER_PICTURE_IMAGE_TYPE,
          attemptId,
          gagId: attempt.gagId ?? null,
          lookStyleId: rc.styleId ?? null,
          permalinkSlug: generatePermalinkSlug(),
          isPublic: attempt.memberIsPublic ?? false,
          markedPath,
          boxes,
        }).returning({ id: userAiImagesTable.id });
        aiImageId = row!.id;
      });
      break;
    } catch (err) {
      // Only the slug's index is retried: a second delivery (UQ_uai_attempt) still fails loudly.
      if (tries >= 5 || !isConstraintViolation(err, "UQ_uai_permalink_slug")) throw err;
    }
  }
  // A Someone Else picture whose photo file was refused while it was being
  // drawn arrives hidden (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4).
  if (aiImageId !== null) await restrictOnArrival(tx, aiImageId, attempt.sourceImageSha256 ?? null, attempt.memberSubject);
  // A friend's photo closes when its AI Image is delivered; cleanup follows
  // once nothing else still draws from it (plan PLAN_OVERHYPE_WHO.md, C3).
  if (attempt.memberFriendUpload) await closeFriendPhoto(attempt.memberFriendUpload, tx as never);
  // Making an AI Image heats its fact, once per person per fact across Overhypes
  // and AI Images (Q10; lib/heat.ts), in its own savepoint: a failed credit
  // never fails the delivery. Only a first "made" by this member takes the
  // fact's row (FOR NO KEY UPDATE, which the AI Image's foreign key above does
  // not conflict with); a repeat is answered without a lock.
  await creditHeatBestEffort(tx, { userId: attempt.userId, factId: attempt.factId, kind: "made", itemKind: "fact", itemId: attempt.factId },
    (err) => logger.warn({ err, attemptId }, "[memberPictures] could not credit the fact's heat"));
  // What delivery actually did, kept for the Activity feed to read after commit (Phase 17 plan 1, Amendment 1, D):
  // publicly available at this commit, by the complete access rule, and the decided report it arrived removed
  // under. A requested public picture can be unavailable from its first moment (restricted on arrival, its fact
  // off). Read after the heat credit (heat's lock order), under a SHARE lock on the fact's row held to commit,
  // so the fact cannot come off or come back between the read and the commit (PR #1887 round 1).
  if (aiImageId !== null) await recordDeliveryOutcome(tx, attemptId, aiImageId, attempt.factId);
  return "delivered";
}

/** Write the delivery's outcome on the attempt, once, in the delivery transaction. */
async function recordDeliveryOutcome(tx: Executor, attemptId: number, aiImageId: number, factId: number): Promise<void> {
  // The lock first, then the read in a later statement, whose snapshot sees anything committed while it waited.
  await lockFactShared(tx, factId);
  const isPublic = await publiclyAvailable(tx as never, "ai_image", aiImageId);
  const { rows } = await tx.execute<{ report_id: string | null }>(sql`
    SELECT cr.report_id FROM content_restrictions cr LEFT JOIN content_reports rr ON rr.id = cr.report_id
    WHERE cr.target_kind = 'ai_image' AND cr.target_key = ${String(aiImageId)} AND cr.lifted_at IS NULL AND ${DECIDED_REMOVAL}
    ORDER BY cr.id LIMIT 1`);
  const reportId = rows[0]?.report_id == null ? null : Number(rows[0].report_id);
  await tx.update(imagePromptAttemptsTable)
    .set({ memberDeliveredPublic: isPublic, memberArrivalReportId: reportId })
    .where(eq(imagePromptAttemptsTable.id, attemptId));
}

/**
 * Return a member picture's credit because it will not be delivered. Inside
 * the caller's transaction (the terminal failure's, or the recovery pass's
 * own). No-op for an attempt that is not a member's picture, one already
 * returned, and one delivered. With `failWith`, a picture not yet written as
 * failed is written so first (a stranded one, or one past its deadline). True
 * when it returned a credit now.
 */
export async function returnUndeliveredPicture(attemptId: number, tx: Executor, failWith?: { code: string; message: string }): Promise<boolean> {
  const attempt = await lockAttempt(attemptId, tx);
  if (!attempt || !isMemberPicture(attempt)) return false;
  if (await isDelivered(attempt, tx)) return false;
  if (failWith && !attempt.error) {
    await tx.update(imagePromptAttemptsTable)
      .set({ error: failWith.message, errorCode: failWith.code, updatedAt: new Date() })
      .where(eq(imagePromptAttemptsTable.id, attemptId));
  }
  return returnPictureCredit(attemptId, tx);
}

const LIVE_JOB_STATUSES = ["pending", "processing", "recovering"];

/**
 * The one statement of "spent, not returned, not delivered" over
 * `image_prompt_attempts`: a member picture whose credit is still owed an
 * outcome. The recovery pass finds its candidates with it, and a fact's
 * permanent delete counts it as attached (factLifecycle.ts), since deleting
 * the fact would delete the attempt and leave the spend with nothing that
 * can return it (Codex review, PR #1300).
 */
const UNSETTLED = sql`NOT ${pictureHasLedgerRow("picture_return", imagePromptAttemptsTable.id)}
    AND ${imagePromptAttemptsTable.generatedImageObjectPath} IS NULL
    AND ${pictureHasLedgerRow("picture_spend", imagePromptAttemptsTable.id)}`;

/** How many member pictures of this fact still owe their member an outcome (delivered or returned). */
export async function unsettledPicturesOnFact(factId: number, executor: Executor = db): Promise<number> {
  const [row] = await executor.select({ n: sql<number>`count(*)::int` }).from(imagePromptAttemptsTable)
    .where(and(eq(imagePromptAttemptsTable.factId, factId), isNotNull(imagePromptAttemptsTable.memberRequestId), UNSETTLED));
  return row?.n ?? 0;
}

interface SettlementPassResult { failedReturned: number; strandedReturned: number; deadlineReturned: number }

/**
 * The recovery pass: settle every member picture that will not be delivered.
 * Safe to run any number of times and concurrently with the worker (each
 * picture is settled under its own lock, and a return is unique per picture).
 *
 *   - failed (its error written: a terminal failure, or the abandonment hook)
 *     and not delivered → its credit is returned;
 *   - stranded: no picture, no error, no live job for either stage, and older
 *     than STRANDED_AFTER_MS (a crash between a job failing and its hook, a job
 *     row lost) → failed and returned;
 *   - past PICTURE_DEADLINE_MS and still not delivered → failed and returned;
 *     a late completion then finds the return and delivers nothing.
 *
 * The SQL below restates "spent, not returned, not delivered" to find
 * candidates; `returnUndeliveredPicture` decides under the lock.
 */
export async function runMemberPictureSettlementPass(now = Date.now(), limit = 200): Promise<SettlementPassResult> {
  const result: SettlementPassResult = { failedReturned: 0, strandedReturned: 0, deadlineReturned: 0 };
  const unsettled = UNSETTLED;

  const failed = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable)
    .where(and(
      isNotNull(imagePromptAttemptsTable.memberRequestId),
      // No age limit: a failed picture keeps its claim to a return however
      // long it waits (Codex review, PR #1300); the pass takes `limit` a run.
      isNotNull(imagePromptAttemptsTable.error),
      unsettled,
    ))
    .limit(limit);
  for (const { id } of failed) {
    if (await db.transaction((tx) => returnUndeliveredPicture(id, tx))) result.failedReturned++;
  }

  const open = await db.select({ id: imagePromptAttemptsTable.id, createdAt: imagePromptAttemptsTable.createdAt })
    .from(imagePromptAttemptsTable)
    .where(and(
      isNotNull(imagePromptAttemptsTable.memberRequestId),
      isNull(imagePromptAttemptsTable.error),
      isNull(imagePromptAttemptsTable.generatedImageObjectPath),
      lt(imagePromptAttemptsTable.createdAt, new Date(now - STRANDED_AFTER_MS)),
      unsettled,
    ))
    .limit(limit);
  // One read of the live jobs for every candidate. The prompt stage chains the
  // image job in the same transaction that saves the prompt, so "no live job"
  // for both stages means nothing will ever finish the picture.
  const keys = open.flatMap((r) => [promptJobDedupeKey(r.id), imageJobDedupeKey(r.id)]);
  const live = new Set(keys.length === 0 ? [] : (await db.select({ key: asyncJobsTable.dedupeKey }).from(asyncJobsTable)
    .where(and(
      inArray(asyncJobsTable.queue, [IMAGE_PROMPT_QUEUE, IMAGE_GENERATION_QUEUE]),
      inArray(asyncJobsTable.dedupeKey, keys),
      inArray(asyncJobsTable.status, LIVE_JOB_STATUSES),
    ))).map((j) => j.key));
  for (const row of open) {
    const pastDeadline = row.createdAt.getTime() < now - PICTURE_DEADLINE_MS;
    if (!pastDeadline && (live.has(promptJobDedupeKey(row.id)) || live.has(imageJobDedupeKey(row.id)))) continue;
    const message = pastDeadline ? "This picture took too long to draw, so it was stopped." : "This picture stopped before it was drawn.";
    if (await db.transaction((tx) => returnUndeliveredPicture(row.id, tx, { code: STRANDED_ERROR_CODE, message }))) {
      if (pastDeadline) result.deadlineReturned++;
      else result.strandedReturned++;
    }
  }

  const total = result.failedReturned + result.strandedReturned + result.deadlineReturned;
  if (total > 0) logger.info(result, "[memberPictures] settlement pass returned credits");
  return result;
}
