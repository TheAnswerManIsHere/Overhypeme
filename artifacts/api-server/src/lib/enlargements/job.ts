/**
 * @purpose The "Max it" job (Phase 17 plan 3, M3-M5, M8, M9; PLAN_PHASE17_MEME_MAXIT.md D1, D3, D4, D7): enlarges a member's Overhype from its stored unmarked original, or a member's uploaded photo from its stored file, as the meme renderer draws it, by the pinned recipe (SeedVR2, then Bria when SeedVR2 refuses the picture, Q91: 1, only within Bria's input limits) to the output fixed for the run (at most 36 MP); checks the result (the planned size and ratio up to the upscaler's own rounding, the ceiling, and the output check every new picture passes); stores, for an Overhype, the larger original and a larger marked copy, and for a photo its one larger private original, each with its own provenance record chained to its source's; and publishes them with the run's `done` in one step while the worker owns its job and the source is still eligible. Every submission is recorded before it is sent and found again by its run, so a restart collects it and never pays twice; anything else ends the run failed, its place given back and its unpublished files queued for deletion.
 * @subsystem visual-pipeline
 */
import sharp from "sharp";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  imageGenerationRequestsTable, imagePromptAttemptsTable, imageProvenanceTable, pictureEnlargementsTable, uploadImageMetadataTable, userAiImagesTable,
  type AsyncJobRow, type PictureEnlargement,
} from "@workspace/db/schema";
import { registerJobHandler, terminalFailure, type HandlerResult, type JobHandler } from "../asyncJobs";
import { assertJobOwnership, fencedTransaction } from "../jobFence";
import { holdBoundaryShared } from "../reports/preservation";
import { drawOrCollect } from "../renderRequestRecovery";
import { actorForUser, finishAndStore, newProvenanceId, recordGenerationRequest } from "../provenance/records";
import { storeMarkedCopy } from "../memberPictures/markedCopy";
import { checkMemberPictureOutput } from "../memberPictures/outputCheck";
import { gateMemberCall, MemberSpendRefusedError, recordEngineRequestCost } from "../memberPictures/spend";
import { downloadToBuffer, extractFirstImageUrl } from "../imageEngineRequest";
import { ensureFalConfigured, falContentRefusal, falPermanentRejection, falSubmitErrorMessage } from "../falClient";
import { isAiPaused } from "../costLedger/pause";
import { withCostContext } from "../costLedger/context";
import { sniffImage } from "../provenance/imageFile";
import { liveContent, purgeDue } from "../contentVisibility";
import { rowRestricted } from "../reports/restrictions";
import { nonLiveReferenceUpload } from "../defaultReferenceResolver";
import { cleanVendorCopyNow, uploadRecordedCopy } from "../vendorCleanup";
import { ObjectStorageService } from "../objectStorage";
import { queueStoredFileDeletions, cleanUpQueuedFiles } from "../storedFileDeletions";
import { logger } from "../logger";
import {
  BRIA_ENDPOINT, ENLARGEMENT_COPY_HOLD_MS, ENLARGEMENT_QUEUE, ENLARGEMENT_UPLOAD_LIFECYCLE, SEEDVR_ENDPOINT,
  briaAccepts, endpointsFor, enlargementInput, expectedSubmissionUsd, plannedEnlargement, resultSizeOk,
  type EnlargementEndpoint, type Size,
} from "./recipe";
import { drawnSource } from "./sourcePicture";
import { scheduleMemeRedraws } from "./memes";
import { ENLARGEMENT_FAILURES, failRun, failRunIn, type EnlargementFailureCode } from "./settlement";
import { readStoredOrMissing } from "../reports/handlingCopies";
import type { Executor } from "../visualConceptOwner";

const storage = new ObjectStorageService();

const LABELS: Record<EnlargementEndpoint, string> = { [SEEDVR_ENDPOINT]: "SeedVR2", [BRIA_ENDPOINT]: "Bria Upscale" };

/** End the run failed, fenced: a run that lost its job writes nothing. The job itself ends without a retry. */
async function endFailed(runId: number, code: EnlargementFailureCode, message: string): Promise<HandlerResult> {
  const queued = await fencedTransaction(db, (tx) => failRunIn(tx, runId, code, message));
  if (queued?.length) await cleanUpQueuedFiles(queued);
  return terminalFailure(code, message);
}

const retry = (message: string): HandlerResult => ({ ok: false, error: message });

/** The request this run last made on `endpoint`, when one is still worth collecting (not failed, lost or refused). */
/** Whether the run has any request at this endpoint, whatever became of it. */
async function hasRequest(runId: number, endpoint: string): Promise<boolean> {
  const r = imageGenerationRequestsTable;
  const [row] = await db.select({ id: r.id }).from(r).where(and(eq(r.enlargementId, runId), eq(r.endpointId, endpoint))).limit(1);
  return Boolean(row);
}

async function collectableRequest(runId: number, endpoint: string): Promise<Record<string, unknown> | null> {
  const r = imageGenerationRequestsTable;
  const [row] = await db.select({ request: r.request, status: r.vendorStatus }).from(r)
    .where(and(eq(r.enlargementId, runId), eq(r.endpointId, endpoint)))
    .orderBy(desc(r.id)).limit(1);
  if (!row || row.status === "FAILED" || row.status === "LOST" || row.status === "REFUSED") return null;
  return row.request as Record<string, unknown>;
}

/** What the run enlarges, read while it is still its owner's, live and not restricted. */
type Source =
  | { kind: "overhype"; imageId: number; userId: string; factId: number; attemptId: number | null; storagePath: string; watermark: boolean }
  | { kind: "photo"; userId: string; storagePath: string };

/** The run's Overhype, while it is still its owner's, live, not restricted and carrying a marked copy. */
async function readOverhypeSource(imageId: number | null): Promise<Source | null> {
  if (imageId == null) return null;
  const a = userAiImagesTable;
  const [row] = await db.select({
    id: a.id, userId: a.userId, factId: a.factId, attemptId: a.attemptId, storagePath: a.storagePath, markedPath: a.markedPath,
    memberWatermark: imagePromptAttemptsTable.memberWatermark,
  }).from(a)
    .leftJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, a.attemptId))
    .where(and(eq(a.id, imageId), liveContent(a), sql`NOT ${rowRestricted("overhype")}`, sql`NOT (${purgeDue(a)})`))
    .limit(1);
  if (!row || !row.markedPath) return null;
  return {
    kind: "overhype", imageId: row.id, userId: row.userId, factId: row.factId, attemptId: row.attemptId ?? null, storagePath: row.storagePath,
    // The marks frozen when the picture was made (Q41): the larger copy carries the same ones.
    watermark: row.memberWatermark !== false,
  };
}

/** The run's uploaded photo, while it is still its owner's, live and not restricted (D4). */
async function readPhotoSource(photoPath: string | null, executor: Executor = db, lock = false): Promise<Source | null> {
  if (photoPath == null) return null;
  const u = uploadImageMetadataTable;
  const q = executor.select({ path: u.objectPath, userId: u.userId }).from(u)
    .where(and(eq(u.objectPath, photoPath), liveContent(u), sql`NOT ${rowRestricted("photo")}`, sql`NOT (${purgeDue(u)})`))
    .limit(1);
  const [row] = lock ? await q.for("update") : await q;
  if (!row?.userId) return null;
  return { kind: "photo", userId: row.userId, storagePath: row.path };
}

function readSource(run: PictureEnlargement): Promise<Source | null> {
  return run.sourceKind === "photo" ? readPhotoSource(run.photoPath) : readOverhypeSource(run.imageId);
}

/** How the run's failure words name its source. */
const sourceNoun = (run: PictureEnlargement) => (run.sourceKind === "photo" ? "photo" : "Overhype");

/** The source original's own provenance record, which the larger original names as its source (M4). */
async function provenanceIdOf(objectPath: string): Promise<number | null> {
  const [row] = await db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable)
    .where(eq(imageProvenanceTable.objectPath, objectPath)).orderBy(desc(imageProvenanceTable.createdAt)).limit(1);
  return row?.id ?? null;
}

async function sizeOf(bytes: Buffer): Promise<Size | null> {
  const meta = await sharp(bytes).metadata();
  return meta.width && meta.height ? { width: meta.width, height: meta.height } : null;
}

export const enlargementHandler: JobHandler = {
  async run(payload: unknown, _row: AsyncJobRow): Promise<HandlerResult> {
    const runId = (payload as { enlargementId?: unknown })?.enlargementId;
    if (typeof runId !== "number") return { ok: false, error: "picture_enlargement: payload missing enlargementId", retryable: false, code: "bad_payload" };
    const t = pictureEnlargementsTable;
    const [run] = await db.select().from(t).where(eq(t.id, runId)).limit(1);
    if (!run) return { ok: true, result: { runId, gone: true } };
    // A done run is final (Q85: 1); a failed one is settled. Nothing more is drawn or paid for either.
    if (run.state === "done" || run.state === "failed") return { ok: true, result: { runId, state: run.state } };
    if (run.state === "queued") {
      await fencedTransaction(db, (tx) => tx.update(t).set({ state: "running", updatedAt: sql`now()` as never })
        .where(and(eq(t.id, runId), eq(t.state, "queued"))));
    }

    const noun = sourceNoun(run);
    const source = await readSource(run);
    if (!source || source.userId !== run.userId) {
      return endFailed(runId, ENLARGEMENT_FAILURES.pictureGone, `This ${noun} is no longer available to max.`);
    }

    // The stored original, at full size (M4, D4): an Overhype's unmarked original, or the photo itself
    // (never a reference copy). A friend's photo is never read. A file verifiably gone ends the run; one
    // unreadable now is retried.
    const stored = await readStoredOrMissing(storage, source.storagePath);
    if (stored === "missing") return endFailed(runId, ENLARGEMENT_FAILURES.noOriginal, `This ${noun}'s original could not be read, so it can't be maxed.`);
    if (!stored) return retry("the original could not be read now");
    // As the meme renderer draws it (D3): its orientation applied, an animated picture's first frame.
    const src = await drawnSource(stored.bytes).catch(() => null);
    if (!src) return endFailed(runId, ENLARGEMENT_FAILURES.noOriginal, `This ${noun}'s original could not be read, so it can't be maxed.`);
    const original = src.bytes;
    const sourceSize = src.size;
    // The output was fixed at start from the same size. A run the previous release reserved has none:
    // it is planned now, by the same rule, at the factor its size allows (D3).
    const hasPlan = run.intendedWidth != null && run.intendedHeight != null;
    const { factor, output: outputSize } = hasPlan
      ? { factor: Number(run.factor), output: { width: run.intendedWidth!, height: run.intendedHeight! } }
      : plannedEnlargement(sourceSize, Number(run.factor));
    // The size and planned output are on the run before anything is submitted, so a request whose receipt
    // is repaired later is priced at the size it was making (M8, D3).
    if (!hasPlan || run.sourceWidth == null || run.sourceHeight == null) {
      await fencedTransaction(db, (tx) => tx.update(t).set({
        sourceWidth: sourceSize.width, sourceHeight: sourceSize.height, intendedWidth: outputSize.width, intendedHeight: outputSize.height,
        factor, updatedAt: sql`now()` as never,
      }).where(and(eq(t.id, runId), eq(t.state, "running"))));
    }
    const actor = await actorForUser(run.userId, "member");
    ensureFalConfigured();

    // One copy of the original at fal serves both endpoints; uploaded only when a submission needs it.
    let copyUrl: string | null = null;
    const copyMeta = { kind: source.kind === "photo" ? "member_photo" as const : "overhype" as const, userId: run.userId, uploadObjectPath: source.storagePath };
    const sourceUrl = async (): Promise<string> => {
      copyUrl ??= await uploadRecordedCopy(
        original, src.mime, ENLARGEMENT_UPLOAD_LIFECYCLE,
        { ...copyMeta, holdMs: ENLARGEMENT_COPY_HOLD_MS },
        await nonLiveReferenceUpload({ expiresIn: ENLARGEMENT_UPLOAD_LIFECYCLE }),
      );
      return copyUrl;
    };
    const releaseCopy = async () => {
      if (!copyUrl) return;
      await cleanVendorCopyNow(copyUrl, copyMeta).catch((err) => logger.warn({ err, runId }, "[enlargements] the copy at fal could not be deleted yet; the sweep retries"));
    };

    let resultUrl: string | null = null;
    let usedEndpoint: EnlargementEndpoint | null = null;
    // A refusal by SeedVR2 is kept on the run the moment it arrives, and a Bria request on the run means
    // the same: a retry goes straight to Bria, collecting what it already paid for (Q91: 1).
    let fellBack = run.recipe?.fellBack === true || await hasRequest(runId, BRIA_ENDPOINT);
    const attemptId = source.kind === "overhype" ? source.attemptId : null;
    const factId = source.kind === "overhype" ? source.factId : null;
    try {
      // Bria only within its published input limits (D3): outside them a SeedVR2 refusal ends the run.
      if (fellBack && !briaAccepts(sourceSize)) {
        return await endFailed(runId, ENLARGEMENT_FAILURES.refused, "SeedVR2 declined to enlarge this picture, and it is outside the backup upscaler's limits.");
      }
      const endpoints: readonly EnlargementEndpoint[] = fellBack ? [BRIA_ENDPOINT] : endpointsFor(sourceSize);
      for (const endpoint of endpoints) {
        const earlier = await collectableRequest(runId, endpoint);
        const input = earlier ?? enlargementInput(endpoint, await sourceUrl(), factor);
        // Priced by endpoint and output size (D3): the gate, the member's spend, the platform cost and the repair.
        const engine = { endpointId: endpoint, estimatedCostUsdPerCall: expectedSubmissionUsd(endpoint, outputSize) };
        let drawn: Awaited<ReturnType<typeof drawOrCollect>>;
        try {
          drawn = await withCostContext({ outputSize, estimateUsd: engine.estimatedCostUsdPerCall, accountId: run.userId }, () => drawOrCollect({
            attemptId: attemptId ?? 0,
            enlargementId: runId,
            endpointId: endpoint,
            input,
            usable: (data) => Boolean(extractFirstImageUrl(data)),
            unusableError: () => new Error("fal response missing image url"),
            record: async () => {
              // Every new paid submission passes the account's backstop (M2); collecting one already paid for does not.
              await gateMemberCall(run.userId, engine);
              await assertJobOwnership();
              return recordGenerationRequest({
                producer: "picture_enlargement",
                engineId: null,
                endpointId: endpoint,
                request: input,
                actor,
                attemptId: null,
                enlargementId: runId,
                factId,
                // The member's picture goes to fal: its request is cleaned there like a member photo's (M9).
                memberPhoto: true,
              });
            },
          }));
        } catch (err) {
          if (err instanceof MemberSpendRefusedError) {
            return await endFailed(runId, ENLARGEMENT_FAILURES.spendRefused, "This account has reached its limit on AI work for now.");
          }
          throw err;
        }
        if (!drawn.ok && isAiPaused(drawn.err)) {
          return await endFailed(runId, ENLARGEMENT_FAILURES.paused, "AI work was paused when this picture was being maxed.");
        }
        const url = drawn.ok ? extractFirstImageUrl(drawn.data) : null;
        if (drawn.ok && url) {
          await recordEngineRequestCost({
            userId: run.userId, engine, input: { ...input, image_size: outputSize },
            generationRequestId: drawn.generationRequestId, megapixels: (outputSize.width * outputSize.height) / 1_000_000,
          });
          resultUrl = url;
          usedEndpoint = endpoint;
          break;
        }
        const err = drawn.ok ? new Error("fal response missing image url") : drawn.err;
        if (falContentRefusal(err)) {
          // SeedVR2's own checker refused the picture: Bria makes it, in the same run (Q91: 1). A refusal
          // is not a failed run and takes no second place.
          if (endpoint === SEEDVR_ENDPOINT && endpoints.includes(BRIA_ENDPOINT)) {
            fellBack = true;
            await fencedTransaction(db, (tx) => tx.update(t)
              .set({ recipe: sql`${t.recipe} || '{"fellBack":true}'::jsonb` as never, updatedAt: sql`now()` as never })
              .where(and(eq(t.id, runId), eq(t.state, "running"))));
            continue;
          }
          return await endFailed(runId, ENLARGEMENT_FAILURES.refused, `${LABELS[endpoint]} declined to enlarge this picture.`);
        }
        const rejection = !drawn.ok && drawn.answered ? falPermanentRejection(err) : null;
        if (rejection) return await endFailed(runId, ENLARGEMENT_FAILURES.rejected, `${LABELS[endpoint]} rejected the request (${rejection}).`);
        return retry(falSubmitErrorMessage(err, LABELS[endpoint]));
      }
      if (!resultUrl || !usedEndpoint) return await endFailed(runId, ENLARGEMENT_FAILURES.refused, "Both upscalers declined to enlarge this picture.");

      let enlarged: Buffer;
      try {
        enlarged = await downloadToBuffer(resultUrl);
      } catch (err) {
        return retry(`the larger picture could not be downloaded (${err instanceof Error ? err.message : String(err)})`);
      }
      // The planned size and ratio, up to the upscaler's own rounding (M4), and the ceiling (D3), else nothing is published.
      const got = await sizeOf(enlarged).catch(() => null);
      if (!got || !resultSizeOk(usedEndpoint, outputSize, got)) {
        return await endFailed(runId, ENLARGEMENT_FAILURES.wrongSize,
          `The larger picture came back ${got ? `${got.width}×${got.height}` : "unreadable"}, not ${outputSize.width}×${outputSize.height}.`);
      }
      const format = sniffImage(enlarged);
      // The same output check a new picture passes (M4), its cost recorded as "Max it" (M8), never as a new picture.
      let check;
      try {
        check = await checkMemberPictureOutput({ attemptId: attemptId ?? 0, userId: run.userId, imageUrl: resultUrl, bytes: enlarged, mimeType: format.mime, costKind: "picture_enlargement" });
      } catch (err) {
        if (err instanceof MemberSpendRefusedError) return await endFailed(runId, ENLARGEMENT_FAILURES.spendRefused, "This account has reached its limit on AI work for now.");
        throw err;
      }
      if (check.outcome === "refused") return await endFailed(runId, ENLARGEMENT_FAILURES.outputRefused, "The larger picture did not pass our checks.");
      if (check.outcome === "paused") return await endFailed(runId, ENLARGEMENT_FAILURES.paused, "AI work was paused when this picture was being maxed.");
      if (check.outcome === "unavailable") return retry(check.message);

      // The paths are named on the run before any file is stored (M5): a worker stopped between uploads
      // leaves files the run's failure or the sweep queues for deletion. A resumed run's earlier,
      // unpublished names are queued now. A photo run stores one file, private, beside nothing it
      // replaces (D4): no ACL is written, so only the server reads it.
      const stamp = Date.now();
      const ext = format.ext;
      const base = source.kind === "overhype"
        ? `ai-bg-v2/${source.factId}/${source.attemptId ?? "x"}-maxed-${runId}-${stamp}`
        : `photo-maxed/${runId}-${stamp}`;
      const subPathFor = (e: string) => `${base}.${e}`;
      const plannedOriginal = `/objects/${subPathFor(ext)}`;
      const plannedMarked = source.kind === "overhype" ? `/objects/${base}-marked.jpg` : null;
      const plannedPaths = [plannedOriginal, plannedMarked].filter((p): p is string => p != null);
      const reserved = await fencedTransaction(db, async (tx) => {
        const [prior] = await tx.select({ a: t.enlargedPath, b: t.enlargedMarkedPath }).from(t).where(eq(t.id, runId)).for("update");
        const [named] = await tx.update(t).set({ enlargedPath: plannedOriginal, enlargedMarkedPath: plannedMarked, updatedAt: sql`now()` as never })
          .where(and(eq(t.id, runId), eq(t.state, "running"))).returning({ id: t.id });
        // The run was ended meanwhile (the deadline, a removal, the account's purge): nothing is stored.
        if (!named) return null;
        const old = [prior?.a, prior?.b].filter((p): p is string => Boolean(p) && !plannedPaths.includes(p as string));
        return old.length ? queueStoredFileDeletions(tx, old, "enlargement_unpublished") : [];
      });
      if (reserved === null) return terminalFailure(ENLARGEMENT_FAILURES.pictureGone, "This run ended before its larger picture was saved.");
      if (reserved.length) await cleanUpQueuedFiles(reserved);
      // Any exit from here that does not publish queues the two names this worker stored, after both
      // uploads have settled: a file that lands after its name was already counted as removed is never left.
      const discardStored = async () => {
        const queued = await db.transaction((tx) => queueStoredFileDeletions(tx, plannedPaths, "enlargement_unpublished"));
        await cleanUpQueuedFiles(queued);
      };

      // finishAndStore stores exactly the path it records, from the same `subPathFor` the names above came
      // from, so the files are the ones the run names.
      try {
        // Its own record, its sha256 and a chain to its source's record (M4, D7): an Overhype's
        // original, or the uploaded photo's own record.
        const sourceProvenanceId = await provenanceIdOf(source.storagePath);
        const originalId = newProvenanceId();
        const stored = await Promise.allSettled([
          finishAndStore({
            id: originalId, store: storage, subPathFor, bytes: enlarged, kind: "ai_enlarged", actor,
            // Kept exactly as the upscaler made it, like the picture's own original; its record holds the hash.
            stamp: false,
            ...(sourceProvenanceId != null ? { sourceProvenanceId } : {}),
            attemptId: attemptId ?? undefined,
            factId,
            snapshot: { enlargement: { runId, source: { kind: source.kind, path: source.storagePath, size: sourceSize }, endpoint: usedEndpoint, factor, fellBack, output: got } },
          }),
          // An Overhype's larger marked copy: the same marks, scaled with the picture, the AI mark, the metadata
          // and the invisible watermark, chained to the larger original (M4). Nothing new is drawn into it.
          ...(source.kind === "overhype" ? [storeMarkedCopy({
            store: storage, original: enlarged, sourceProvenanceId: originalId, originalSubPath: subPathFor,
            watermark: source.watermark, actor, attemptId: attemptId ?? 0, factId: source.factId,
          })] : []),
        ]);
        const failed = stored.find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (failed) throw failed.reason;
      } catch (err) {
        await discardStored();
        return retry(`the larger picture could not be saved (${err instanceof Error ? err.message : String(err)})`);
      }
      // Publication is one step (M5): the paths with `done`, only while this worker owns the job and the
      // source is still its owner's, live and not restricted. The source's row is locked, so a delete, a
      // purge or a restriction waits for this or finds it done.
      // Under the preservation boundary first, as every publisher of a file a report may claim (D7).
      const published = await fencedTransaction(db, async (tx) => {
        await holdBoundaryShared(tx);
        let still: boolean;
        if (source.kind === "overhype") {
          const a = userAiImagesTable;
          const [row] = await tx.select({ id: a.id }).from(a)
            .where(and(eq(a.id, source.imageId), eq(a.userId, run.userId), liveContent(a), sql`NOT ${rowRestricted("overhype")}`, sql`NOT (${purgeDue(a)})`))
            .for("update").limit(1);
          still = Boolean(row);
        } else {
          const row = await readPhotoSource(source.storagePath, tx, true);
          still = row?.userId === run.userId;
        }
        if (!still) return { queued: await failRunIn(tx, runId, ENLARGEMENT_FAILURES.pictureGone, `This ${noun} was removed while it was being maxed.`) };
        const [done] = await tx.update(t).set({
          state: "done", endpointId: usedEndpoint, sourceWidth: sourceSize.width, sourceHeight: sourceSize.height,
          outputWidth: got.width, outputHeight: got.height, attemptId,
          recipe: { ...run.recipe, fellBack }, finishedAt: sql`now()` as never, updatedAt: sql`now()` as never,
        }).where(and(eq(t.id, runId), eq(t.state, "running"))).returning({ id: t.id });
        // Every eligible meme of the source gets its larger file, scheduled with the run's done (D5).
        if (done) await scheduleMemeRedraws(tx, { runId });
        return done ? { done: true as const } : { queued: null };
      });
      if ("done" in published) return { ok: true, result: { runId, endpoint: usedEndpoint, fellBack } };
      if (published.queued?.length) await cleanUpQueuedFiles(published.queued);
      // Ended here, its named files were queued with it; ended elsewhere, possibly before they landed: queue them now.
      else await discardStored();
      return terminalFailure(ENLARGEMENT_FAILURES.pictureGone, `This ${noun} was removed while it was being maxed.`);
    } finally {
      await releaseCopy();
    }
  },
  // Retries ran out: the run ends failed, its place given back (M3). The sweep covers a hook that never runs.
  async onAbandon(row: AsyncJobRow): Promise<void> {
    const runId = (row.payload as { enlargementId?: unknown } | null)?.enlargementId;
    if (typeof runId !== "number") return;
    await failRun(runId, ENLARGEMENT_FAILURES.exhausted, "Maxing this picture kept failing, so it was stopped.");
  },
};

export function registerEnlargementHandler(): void {
  // Execution limit: a collect waits up to eight minutes per endpoint and a lost receipt up to six, then
  // the larger files are stored; twenty minutes covers both endpoints. A request already submitted is
  // collected by the next run, never paid for again (M3).
  registerJobHandler(ENLARGEMENT_QUEUE, enlargementHandler, {
    lane: "render",
    executionLimitMs: 20 * 60_000,
    recoveryProtocol: 1,
    fastReclaim: true,
  });
}
