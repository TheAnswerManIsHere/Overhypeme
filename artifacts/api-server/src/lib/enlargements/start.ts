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
import { aiPauseReasonOf, isAccountReason, memberRefusalFor } from "../costLedger/pause";
import { assertAiAllowed } from "../costLedger/accountStop";
import type { AiAccountRefusalCode } from "@workspace/api-zod";
import { withCostContext } from "../costLedger/context";
import { enqueueJob } from "../asyncJobs";
import { ObjectStorageService } from "../objectStorage";
import { readStoredOrMissing } from "../reports/handlingCopies";
import { enlargementAllowance } from "./allowance";
import { ENLARGEMENT_OUTPUT_FORMAT, ENLARGEMENT_QUEUE, endpointsFor, plannedEnlargement, sizeRefuses, sizeVerdict, type Size, type SizeVerdict } from "./recipe";
import { drawnSize } from "./sourcePicture";
import { userOwnsUpload } from "../uploadOwnership";
import { isPhotoConfirmed } from "../photoConfirmation";
import type { Executor } from "../visualConceptOwner";

/** Why a run cannot start, as the route answers it and the page words it. */
export type EnlargementRefusal =
  | "not_found"
  | "not_entitled"
  | "not_available"
  | SomeoneElseRefusal
  | SizeVerdict
  | "over_limit"
  | "ai_paused"
  /** This account's own daily stop, or its AI work turned off (Issue #2071). */
  | AiAccountRefusalCode
  /** A meme saved before its watermark choice was recorded: never redrawn, so never maxed from (Q2: 1). */
  | "before_max_it"
  /** A meme its source's enlargement could not make larger (a source far wider than the meme's frame; Q1: 1). */
  | "already_largest";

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
  const known = sizeCache.get(objectPath);
  if (known) return known;
  const stored = await readStoredOrMissing(storage, objectPath);
  if (stored === "missing") throw new EnlargementRefusedError("not_available");
  if (!stored) throw new EnlargementSourceUnreadableError(objectPath);
  const size = await drawnSize(stored.bytes);
  if (!size) throw new EnlargementRefusedError("not_available");
  rememberSize(objectPath, size);
  return size;
}

/**
 * Sizes already read, by path. A stored file is written once and never rewritten, so a path's size never
 * changes and this can never be stale; it only spares the page a second decode of the same file.
 */
const sizeCache = new Map<string, Size>();
const SIZE_CACHE_LIMIT = 1_000;
function rememberSize(objectPath: string, size: Size): void {
  if (sizeCache.size >= SIZE_CACHE_LIMIT) sizeCache.delete(sizeCache.keys().next().value!);
  sizeCache.set(objectPath, size);
}

/**
 * The size rule's verdict for a page to show before a press (D3, D8), or null when the file cannot be read
 * now (the press then decides). `recorded` is a size stored at upload: the rule reads only the shorter
 * side and the area, which a quarter turn of orientation and an animation's first frame leave unchanged,
 * so a recorded size answers it as the renderer's would; an avatar records 0 × 0, and is read from its file.
 */
export async function sizeVerdictFor(objectPath: string, recorded?: Size | null): Promise<{ verdict: SizeVerdict | null } | null> {
  if (recorded && recorded.width > 0 && recorded.height > 0) return { verdict: sizeVerdict(recorded) };
  try {
    return { verdict: sizeVerdict(await sourceSizeOf(objectPath)) };
  } catch (err) {
    if (err instanceof EnlargementSourceUnreadableError) return null;
    if (err instanceof EnlargementRefusedError) return null;
    throw err;
  }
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

/** What a run enlarges, as it is reserved: an Overhype by its row, or a photo by its stored path (D1). */
export type RunSource = { kind: "overhype"; imageId: number } | { kind: "photo"; photoPath: string };

/** The runs of `source`: the one place a source names its runs. */
export const runsOfSource = (source: RunSource) =>
  source.kind === "overhype" ? eq(pictureEnlargementsTable.imageId, source.imageId) : eq(pictureEnlargementsTable.photoPath, source.photoPath);

/** The source's one queued, running or done run, if it has one (D1: one per picture, and one per photo path). */
export async function activeRunOf(source: RunSource, executor: Executor = db): Promise<StartedRun | null> {
  const t = pictureEnlargementsTable;
  const [r] = await executor.select(runColumns).from(t).where(and(runsOfSource(source), inArray(t.state, [...ACTIVE_ENLARGEMENT_STATES]))).limit(1);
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

/** No run, and no place in the allowance, while the site's AI is paused or this account's is stopped. */
async function assertMayUseAi(userId: string): Promise<void> {
  try {
    await assertAiAllowed(userId);
  } catch (err) {
    const reason = aiPauseReasonOf(err);
    if (!reason) throw err;
    throw new EnlargementRefusedError(isAccountReason(reason) ? (memberRefusalFor(reason).code as AiAccountRefusalCode) : "ai_paused");
  }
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
  const existing = await activeRunOf({ kind: "overhype", imageId: picture.id });
  if (existing) return existing;

  if (!(await can(principalFromRequest(req), "max_it"))) throw new EnlargementRefusedError("not_entitled");
  // A picture of someone else can be maxed exactly where one can be made (Q84: 1).
  if (picture.someone) {
    const someone = await someoneElseRefusal(countryOf(req), userId);
    if (someone) throw new EnlargementRefusedError(someone);
  }
  await assertMayUseAi(userId);

  // The size decides before anything is reserved (D3): an Overhype is about 1,024 px a side, so in
  // practice it is never too small or not needed, but the rule is the one every source passes.
  const size = await sourceSizeOf(picture.storagePath);

  return reserveRun({ userId, requestId, source: { kind: "overhype", imageId: picture.id }, factId: picture.factId, size, override: input.override === true }, now);
}

/**
 * The size rule, then the reservation of the source's one run and a place in the member's allowance under
 * the account's lock, with the job enqueued in the same transaction: the one tail every start shares, so an
 * Overhype's page and a meme's can never reserve two runs, or two places, for one source (D1).
 */
async function reserveRun(input: { userId: string; requestId: string; source: RunSource; factId: number | null; size: Size; override: boolean }, now: Date): Promise<StartedRun> {
  const { userId, requestId, source, size } = input;
  const verdict = sizeVerdict(size);
  if (sizeRefuses(verdict, input.override)) throw new EnlargementRefusedError(verdict!);
  const { factor, output } = plannedEnlargement(size);

  // The membership month the allowance counts in is stable: a missing start is recorded first, as the redo does.
  await ensureLegendaryStart(userId, now);

  return db.transaction(async (tx) => {
    await lockAccountForSpend(userId, tx);
    // Under the lock nothing else of this account's can reserve: these reads decide.
    const again = (await runByRequest(userId, requestId, tx)) ?? (await activeRunOf(source, tx));
    if (again) return again;
    const allowance = await enlargementAllowance(userId, tx, now);
    if (allowance.used >= allowance.limit) throw new EnlargementRefusedError("over_limit", allowance.renewsAt);
    const [run] = await tx.insert(pictureEnlargementsTable).values({
      sourceKind: source.kind,
      imageId: source.kind === "overhype" ? source.imageId : null,
      photoPath: source.kind === "photo" ? source.photoPath : null,
      userId,
      attemptId: null,
      factId: input.factId,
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

/**
 * The photo a meme was made from, as Max it may enlarge it (D2, Q1: 1): the member's own live, unrestricted,
 * plain upload (never a friend's photo), carrying their confirmation. Null when it is not; the meme's own
 * checks are the caller's.
 */
export async function maxablePhotoRefusal(userId: string, photoPath: string): Promise<"not_available" | null> {
  if (!(await userOwnsUpload(photoPath, userId))) return "not_available";
  if (!(await isPhotoConfirmed(userId, photoPath))) return "not_available";
  return null;
}

/**
 * Start the run on the uploaded photo at `photoPath` a meme of `userId`'s was made from (D1, D2, D4), or
 * answer the run that already exists. The meme's own checks (owner, live, unrestricted, a recorded
 * watermark choice) are the caller's; this checks the photo, the entitlement, the pause, the size and the
 * allowance, in the order an Overhype's start does. Throws `EnlargementRefusedError` when the rule refuses.
 */
export async function startPhotoEnlargement(input: { req: Request; photoPath: string; factId: number | null; requestId: string; override?: boolean }, now = new Date()): Promise<StartedRun> {
  const { req, photoPath, requestId } = input;
  const userId = req.user?.id;
  if (!userId) throw new EnlargementRefusedError("not_found");
  const earlier = await runByRequest(userId, requestId, db);
  if (earlier) return earlier;

  const refusal = await maxablePhotoRefusal(userId, photoPath);
  if (refusal) throw new EnlargementRefusedError(refusal);
  const existing = await activeRunOf({ kind: "photo", photoPath });
  if (existing) return existing;

  if (!(await can(principalFromRequest(req), "max_it"))) throw new EnlargementRefusedError("not_entitled");
  await assertMayUseAi(userId);
  const size = await sourceSizeOf(photoPath);
  return reserveRun({ userId, requestId, source: { kind: "photo", photoPath }, factId: input.factId, size, override: input.override === true }, now);
}
