/**
 * @purpose Starting a "Max it" run (Phase 17 plan 3, M1, M2; PLAN_PHASE17_MEME_MAXIT.md D1, D3): who may max which picture, decided on the server; the picture's size as the meme renderer draws it, read from the stored original before anything is reserved, which decides whether it is too small or not needed and fixes the output the run makes (at most 36 MP); and the reservation of the picture's one run and a place in the member's allowance under the account's lock, with the job enqueued in the same transaction. A resend of a press, or a second press with a new request id, answers the run that already exists and reserves nothing.
 * @subsystem studio
 */
import type { Request } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { pictureEnlargementsTable, ACTIVE_ENLARGEMENT_STATES, type PictureEnlargement } from "@workspace/db/schema";
import { can, principalFromRequest } from "../featureAccess";
import { lockAccountForSpend } from "../credits/pictures";
import { ensureLegendaryStart } from "../credits/redo";
import { loadOverhype, accessOf, type OverhypeRecord } from "../overhypes";
import { countryOf, someoneElseRefusal, type SomeoneElseRefusal } from "../memberPictures/someoneElse";
import { assertAiNotPaused, isAiPaused } from "../costLedger/pause";
import { withCostContext } from "../costLedger/context";
import { enqueueJob } from "../asyncJobs";
import { ObjectStorageService } from "../objectStorage";
import { readStoredOrMissing } from "../reports/handlingCopies";
import { enlargementAllowance } from "./allowance";
import { ENLARGEMENT_OUTPUT_FORMAT, ENLARGEMENT_QUEUE, endpointsFor, plannedEnlargement, sizeRefuses, sizeVerdict, type Size, type SizeVerdict } from "./recipe";
import { drawnSize } from "./sourcePicture";
import type { Executor } from "../visualConceptOwner";

/** Why a run cannot start, as the route answers it and the page words it. */
export type EnlargementRefusal =
  | "not_found"
  | "not_entitled"
  | "not_available"
  | SomeoneElseRefusal
  | SizeVerdict
  | "over_limit"
  | "ai_paused";

export class EnlargementRefusedError extends Error {
  constructor(readonly reason: EnlargementRefusal, readonly renewsAt: Date | null = null) {
    super(`"Max it" refused: ${reason}`);
    this.name = "EnlargementRefusedError";
  }
}

/** The stored original could not be read just now: nothing was reserved, and a press later may succeed. */
export class EnlargementSourceUnreadableError extends Error {
  constructor(readonly objectPath: string) {
    super(`"Max it" could not read ${objectPath} now`);
    this.name = "EnlargementSourceUnreadableError";
  }
}

const storage = new ObjectStorageService();

/**
 * A source's size as the meme renderer draws it, read from its stored file (D3): the one size
 * eligibility, the planned output and the run's checks use. A file verifiably gone, or one the renderer
 * cannot decode, is `not_available`; one unreadable now throws `EnlargementSourceUnreadableError`.
 */
export async function sourceSizeOf(objectPath: string): Promise<Size> {
  const stored = await readStoredOrMissing(storage, objectPath);
  if (stored === "missing") throw new EnlargementRefusedError("not_available");
  if (!stored) throw new EnlargementSourceUnreadableError(objectPath);
  const size = await drawnSize(stored.bytes);
  if (!size) throw new EnlargementRefusedError("not_available");
  return size;
}

/** The run the member's request names or holds: the route answers it as is. */
export type StartedRun = Pick<PictureEnlargement, "id" | "state" | "imageId" | "failureCode" | "createdAt" | "finishedAt">;

const runColumns = {
  id: pictureEnlargementsTable.id, state: pictureEnlargementsTable.state, imageId: pictureEnlargementsTable.imageId,
  failureCode: pictureEnlargementsTable.failureCode, createdAt: pictureEnlargementsTable.createdAt, finishedAt: pictureEnlargementsTable.finishedAt,
};

async function runByRequest(userId: string, requestId: string, executor: Executor): Promise<StartedRun | null> {
  const t = pictureEnlargementsTable;
  const [r] = await executor.select(runColumns).from(t).where(and(eq(t.userId, userId), eq(t.requestId, requestId))).limit(1);
  return r ?? null;
}

/** The picture's one queued, running or done run, if it has one. */
export async function activeRunOf(imageId: number, executor: Executor = db): Promise<StartedRun | null> {
  const t = pictureEnlargementsTable;
  const [r] = await executor.select(runColumns).from(t).where(and(eq(t.imageId, imageId), inArray(t.state, [...ACTIVE_ENLARGEMENT_STATES]))).limit(1);
  return r ?? null;
}

/**
 * The rule for a picture, over what has been read, in the order a member reads the reasons. The
 * picture must be the caller's own, viewable to them (live, not restricted, its fact on the site: an
 * Overhype whose fact is off is its owner's to open, download and delete under Q61, not to enlarge),
 * and carry a marked copy (the larger marked copy is made the same way).
 */
export function pictureRefusal(o: OverhypeRecord | null, req: Request): "not_found" | "not_available" | null {
  if (!o || !req.user || o.ownerId !== req.user.id) return "not_found";
  const access = accessOf(o, req);
  if (access.status === "retained") return "not_available";
  if (access.status !== "viewable") return "not_found";
  if (o.servedPath === o.storagePath) return "not_available";
  return null;
}

/**
 * Start a run on the Overhype at `slug`, or answer the run that already exists. Throws
 * `EnlargementRefusedError` when the rule refuses.
 */
export async function startEnlargement(input: { req: Request; slug: string; requestId: string; override?: boolean }, now = new Date()): Promise<StartedRun> {
  const { req, slug, requestId } = input;
  const userId = req.user?.id;
  if (!userId) throw new EnlargementRefusedError("not_found");

  // A known request is answered first, before anything about the picture is read: the resend after a
  // lost response gets its run, whatever has happened since.
  const earlier = await runByRequest(userId, requestId, db);
  if (earlier) return earlier;

  const o = await loadOverhype(slug);
  const refusal = pictureRefusal(o, req);
  if (refusal) throw new EnlargementRefusedError(refusal);
  const picture = o!;
  // A second press, with a new request id, answers the picture's run (M2).
  const existing = await activeRunOf(picture.id);
  if (existing) return existing;

  if (!(await can(principalFromRequest(req), "max_it"))) throw new EnlargementRefusedError("not_entitled");
  // A picture of someone else can be maxed exactly where one can be made (Q84: 1).
  if (picture.someone) {
    const someone = await someoneElseRefusal(countryOf(req), userId);
    if (someone) throw new EnlargementRefusedError(someone);
  }
  try {
    await assertAiNotPaused();
  } catch (err) {
    if (isAiPaused(err)) throw new EnlargementRefusedError("ai_paused");
    throw err;
  }

  // The size decides before anything is reserved (D3): an Overhype is about 1,024 px a side, so in
  // practice it is never too small or not needed, but the rule is the one every source passes.
  const size = await sourceSizeOf(picture.storagePath);
  const verdict = sizeVerdict(size);
  if (sizeRefuses(verdict, input.override === true)) throw new EnlargementRefusedError(verdict!);
  const planned = plannedEnlargement(size);

  // The membership month the allowance counts in is stable: a missing start is recorded first, as the redo does.
  await ensureLegendaryStart(userId, now);

  return db.transaction(async (tx) => {
    await lockAccountForSpend(userId, tx);
    // Under the lock nothing else of this account's can reserve: these reads decide.
    const again = (await runByRequest(userId, requestId, tx)) ?? (await activeRunOf(picture.id, tx));
    if (again) return again;
    const allowance = await enlargementAllowance(userId, tx, now);
    if (allowance.used >= allowance.limit) throw new EnlargementRefusedError("over_limit", allowance.renewsAt);
    const { factor, output } = planned;
    const [run] = await tx.insert(pictureEnlargementsTable).values({
      sourceKind: "overhype",
      imageId: picture.id,
      userId,
      attemptId: null,
      factId: picture.factId,
      requestId,
      state: "queued",
      periodRef: allowance.periodRef,
      factor,
      sourceWidth: size.width,
      sourceHeight: size.height,
      intendedWidth: output.width,
      intendedHeight: output.height,
      recipe: { factor, endpoints: endpointsFor(size), outputFormat: ENLARGEMENT_OUTPUT_FORMAT },
    }).returning(runColumns);
    // Paid for by no Hy: the member's own unpaid work, named so the ledger counts it as "Max it" (M8).
    await withCostContext({ kind: "picture_enlargement", initiator: "member", funding: "unpaid" }, () =>
      enqueueJob({ queue: ENLARGEMENT_QUEUE, payload: { enlargementId: run!.id }, dedupeKey: `enlargement:${run!.id}` }, tx));
    return run!;
  });
}
