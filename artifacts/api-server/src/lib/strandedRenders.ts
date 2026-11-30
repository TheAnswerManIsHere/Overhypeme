/**
 * @purpose A moderation render never reads "Drawing…" for good (Issue #1020): the repeated recovery pass that ends, with a plain-English reason, a non-member render left with no picture, no failure and no live job for either stage — the case where the queue gave up and its best-effort abandonment hook never wrote the failure (a crash or a database error at that moment), or the job row was lost.
 * @subsystem visual-pipeline
 *
 * The queue commits a job's `failed` row and only then calls the handler's
 * `onAbandon`, logging a throw (`asyncJobs.ts`, `processClaimedJob`). Re-running
 * that hook from the queue core is unsafe for other queues (a second admin
 * email; an enrichment hook that could fail a newer run), so renders recover
 * on their own side, as members' pictures already do
 * (`memberPictures/settlement.ts`, which this pass leaves to them).
 *
 * The test is the domain's, not the queue's: an attempt is stranded when no
 * job that could still finish it exists. The prompt stage enqueues the image
 * stage in the same transaction that saves the prompt, and an attempt is
 * created in the same transaction as its prompt job, so "no live job for
 * either stage" means nothing will ever write its outcome.
 */
import { and, inArray, isNotNull, isNull, lt, eq, sql } from "drizzle-orm";
import { asyncJobsTable, db, imagePromptAttemptsTable } from "@workspace/db";
import { logger } from "./logger";
import { IMAGE_GENERATION_QUEUE, IMAGE_PROMPT_QUEUE, imageJobDedupeKey, promptJobDedupeKey } from "./imagePromptAttempts";

/** The typed code a stranded render ends with. */
export const RENDER_STRANDED_ERROR_CODE = "render_stranded";

/** The reason a stranded render's tile shows. */
export const RENDER_STRANDED_MESSAGE =
  "this picture stopped before it was drawn, and nothing is still working on it; draw it again";

/** A render with no live job for this long, no picture and no failure, is stranded. */
export const RENDER_STRANDED_AFTER_MS = 5 * 60_000;

/** A job row in one of these states can still write the render's outcome. */
const LIVE_JOB_STATUSES = ["pending", "processing", "recovering"];

/**
 * End every stranded non-member render: no picture, no failure, created more
 * than `RENDER_STRANDED_AFTER_MS` ago, and no live job for either stage. Safe
 * to run any number of times and beside the worker: the write re-checks, in
 * one statement, that the render still has no picture, no failure and no live
 * job, so a render a worker finishes meanwhile is left alone. Returns how many
 * it ended. A render created only as a prompt preview (no render job id) never
 * had a job and is not a render in progress, so it is not a candidate.
 */
export async function runStrandedRenderPass(now = Date.now(), limit = 200): Promise<{ ended: number }> {
  const open = await db.select({ id: imagePromptAttemptsTable.id })
    .from(imagePromptAttemptsTable)
    .where(and(
      isNull(imagePromptAttemptsTable.memberRequestId),
      isNotNull(imagePromptAttemptsTable.renderJobId),
      isNull(imagePromptAttemptsTable.error),
      isNull(imagePromptAttemptsTable.generatedImageObjectPath),
      lt(imagePromptAttemptsTable.createdAt, new Date(now - RENDER_STRANDED_AFTER_MS)),
    ))
    .limit(limit);
  if (open.length === 0) return { ended: 0 };

  const keys = open.flatMap((r) => [promptJobDedupeKey(r.id), imageJobDedupeKey(r.id)]);
  const live = new Set((await db.select({ key: asyncJobsTable.dedupeKey }).from(asyncJobsTable)
    .where(and(
      inArray(asyncJobsTable.queue, [IMAGE_PROMPT_QUEUE, IMAGE_GENERATION_QUEUE]),
      inArray(asyncJobsTable.dedupeKey, keys),
      inArray(asyncJobsTable.status, LIVE_JOB_STATUSES),
    ))).map((j) => j.key));

  let ended = 0;
  for (const { id } of open) {
    if (live.has(promptJobDedupeKey(id)) || live.has(imageJobDedupeKey(id))) continue;
    const written = await db.update(imagePromptAttemptsTable)
      .set({ error: RENDER_STRANDED_MESSAGE, errorCode: RENDER_STRANDED_ERROR_CODE, updatedAt: new Date() })
      .where(and(
        eq(imagePromptAttemptsTable.id, id),
        isNull(imagePromptAttemptsTable.error),
        isNull(imagePromptAttemptsTable.generatedImageObjectPath),
        // Re-checked in the write: a job enqueued since the read keeps it open.
        sql`NOT EXISTS (SELECT 1 FROM ${asyncJobsTable}
          WHERE ${asyncJobsTable.queue} IN (${IMAGE_PROMPT_QUEUE}, ${IMAGE_GENERATION_QUEUE})
            AND ${asyncJobsTable.dedupeKey} IN (${promptJobDedupeKey(id)}, ${imageJobDedupeKey(id)})
            AND ${asyncJobsTable.status} IN ('pending', 'processing', 'recovering'))`,
      ))
      .returning({ id: imagePromptAttemptsTable.id });
    if (written.length > 0) ended++;
  }
  if (ended > 0) logger.warn({ ended }, "[strandedRenders] ended renders left drawing with no live job");
  return { ended };
}
