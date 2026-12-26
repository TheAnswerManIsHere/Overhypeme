/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): a Reel's takes, and the job that renders one on Muse Video 2. A take is saved before anything is sent, sent once, and collected by its receipt after any interruption; a submission nobody heard back from is left `unresolved` and never sent again.
 * @subsystem visual-pipeline
 *
 * saved → sending → rendering → done, or failed. `sending` is written, fenced,
 * just before the one POST, so a run that finds a take still `sending` knows a
 * request may have been paid for and stops. The receipt is written the moment
 * fal gives it, whoever then owns the job.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { reelGagsTable, reelTakesTable, type ReelTake } from "@workspace/db/schema";
import {
  REEL_ENDPOINT, REEL_PROMPT_MAX, REEL_RESOLUTION, compileReel, reelImages, reelPriceUsd,
  type ReelDirection, type ReelImage, type ReelOutfit, type ReelStar, type ReelTakeView,
} from "@workspace/api-zod/reelDirection";
import { RESUMES_FROM_CHECKPOINTS, enqueueJob, registerJobHandler, terminalFailure, type HandlerResult } from "../asyncJobs";
import { fencedTransaction, rethrowIfOwnershipLost } from "../jobFence";
import { withCostContext } from "../costLedger/context";
import { aiPauseReasonOf } from "../costLedger/pause";
import { falContentRefusal, falPermanentRejection } from "../falClient";
import { FAL_PENDING_STATUSES, FalHttpError, renderFal } from "../renderFalTransport";
import { downloadToBuffer } from "../imageEngineRequest";
import { resolveBundledPictureUrl, resolveDefaultReferenceUrl } from "../defaultReferenceResolver";
import { freezeOutfit, offeredOutfit } from "../memberPictures/outfits";
import { ObjectStorageService } from "../objectStorage";
import { logger } from "../logger";

export const REEL_TAKE_QUEUE = "reel_take";
const PHOTO_MAX_EDGE_PX = 1024;
const storage = new ObjectStorageService();

export const takeView = (t: ReelTake): ReelTakeView => ({
  id: t.id, gagId: t.gagId, star: t.star as ReelStar, direction: t.direction as ReelDirection, prompt: t.prompt, seconds: t.seconds,
  priceUsd: reelPriceUsd(t.seconds), status: t.status, error: t.error, hasVideo: t.videoPath != null, createdAt: t.createdAt.toISOString(),
});

/** Why a direction cannot be rendered, in words for the page. */
export class ReelRefused extends Error {}

/** The designed outfit a direction names, checked against the star; null when it names none. */
export function outfitOf(d: ReelDirection, star: ReelStar): ReelOutfit | null {
  if (!d.outfit.id) return null;
  const outfit = offeredOutfit(d.outfit.id);
  if (!outfit) throw new ReelRefused("That outfit is not one we have.");
  if (outfit.fits !== (star === "nonhuman_animal" ? "pet" : "person")) throw new ReelRefused(`${outfit.label} does not fit this star. Pick another outfit.`);
  return { id: outfit.id, fits: outfit.fits, lettering: outfit.lettering === true };
}

/** A video gag's newest takes, and its chosen one however old it is. */
export async function listTakes(gagId: number): Promise<ReelTakeView[]> {
  const ofGag = eq(reelTakesTable.gagId, gagId);
  const rows = await db.select().from(reelTakesTable).where(ofGag).orderBy(desc(reelTakesTable.id)).limit(100);
  const [gag] = await db.select({ chosen: reelGagsTable.chosenTakeId }).from(reelGagsTable).where(eq(reelGagsTable.id, gagId)).limit(1);
  if (gag?.chosen != null && !rows.some((r) => r.id === gag.chosen)) rows.push(...await db.select().from(reelTakesTable).where(and(ofGag, eq(reelTakesTable.id, gag.chosen))));
  return rows.map(takeView);
}

export async function readTake(id: number): Promise<ReelTake | null> {
  const [row] = await db.select().from(reelTakesTable).where(eq(reelTakesTable.id, id)).limit(1);
  return row ?? null;
}

const enqueue = (id: number, tx?: Parameters<typeof enqueueJob>[1]) =>
  enqueueJob({ queue: REEL_TAKE_QUEUE, payload: { takeId: id }, dedupeKey: `reel_take:${id}` }, tx);

/** Save a take and queue its render, in one step. A key already used answers with the take it made. */
export async function createTake(input: { factId: number; gagId: number; star: ReelStar; direction: ReelDirection; clientKey: string }): Promise<ReelTakeView> {
  const { prompt } = compileReel(input.direction, input.star, outfitOf(input.direction, input.star));
  if (prompt.length > REEL_PROMPT_MAX) throw new ReelRefused("The prompt is too long for the engine. Shorten some of the parts.");
  return withCostContext({ kind: "reel_builder" }, () => db.transaction(async (tx) => {
    const [made] = await tx.insert(reelTakesTable).values({ ...input, prompt, seconds: input.direction.seconds }).onConflictDoNothing({ target: reelTakesTable.clientKey }).returning();
    if (made) { await enqueue(made.id, tx); return takeView(made); }
    const [earlier] = await tx.select().from(reelTakesTable).where(eq(reelTakesTable.clientKey, input.clientKey)).limit(1);
    return takeView(earlier!);
  }));
}

/** Look again for a take that has its receipt but not its clip. Collecting is free. */
export async function collectAgain(id: number): Promise<ReelTakeView | null> {
  const take = await readTake(id);
  if (!take) return null;
  if (take.status === "rendering" || take.status === "saved") await enqueue(id);
  return takeView(take);
}

// ─── The render ─────────────────────────────────────────────────────────────

let pollMs = 4_000;
let waitLimitMs = 15 * 60_000;
/** Test seam: poll faster, and give up sooner. */
export function __setReelTimingForTest(t: { pollMs: number; waitLimitMs: number } | null): void {
  pollMs = t?.pollMs ?? 4_000;
  waitLimitMs = t?.waitLimitMs ?? 15 * 60_000;
}

function pictureUrl(kind: ReelImage, star: ReelStar, direction: ReelDirection): Promise<string> {
  if (kind === "photo") return resolveDefaultReferenceUrl(star, { maxEdgePx: PHOTO_MAX_EDGE_PX }).then((r) => r.url);
  if (kind === "face") return resolveBundledPictureUrl("reel-face:female@1", "render-references/female-face.jpg", PHOTO_MAX_EDGE_PX);
  return freezeOutfit(offeredOutfit(direction.outfit.id!)!).then((o) => o.imageUrl);
}

async function setTake(id: number, from: ReelTake["status"][], patch: Partial<ReelTake>): Promise<void> {
  await db.update(reelTakesTable).set({ ...patch, updatedAt: new Date() }).where(and(eq(reelTakesTable.id, id), inArray(reelTakesTable.status, from)));
}

const words = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

async function fail(id: number, from: ReelTake["status"][], error: string): Promise<HandlerResult> {
  await setTake(id, from, { status: "failed", error });
  return terminalFailure("reel_failed", error);
}
async function unresolved(id: number, detail: string): Promise<HandlerResult> {
  const error = `We asked for this clip and never heard back, so we don't know whether fal has it. It will not be asked for again by itself. ${detail}`.trim();
  await setTake(id, ["sending"], { status: "unresolved", error });
  return terminalFailure("reel_unresolved", error);
}

/** fal's own reason for turning a request down for good, else null. */
function refusal(err: unknown): string | null {
  const content = falContentRefusal(err);
  if (content) return `Muse refused this prompt under its content policy (${content}).`;
  const rejected = falPermanentRejection(err);
  return rejected ? `Muse could not take this request (${rejected}).` : null;
}

async function submit(take: ReelTake): Promise<string | HandlerResult> {
  const star = take.star as ReelStar;
  const direction = take.direction as ReelDirection;
  let urls: string[];
  try {
    urls = await Promise.all(reelImages(star, outfitOf(direction, star)).map((k) => pictureUrl(k, star, direction)));
  } catch (err) {
    if (err instanceof ReelRefused) return fail(take.id, ["saved"], err.message);
    // Nothing has been sent, so a retry is safe.
    return { ok: false, error: `the reference pictures could not be prepared: ${words(err)}` };
  }
  const claimed = await fencedTransaction(db, (tx) => tx.update(reelTakesTable).set({ status: "sending", updatedAt: new Date() })
    .where(and(eq(reelTakesTable.id, take.id), eq(reelTakesTable.status, "saved"))).returning({ id: reelTakesTable.id }));
  if (!claimed.length) return { ok: false, error: "the take was taken by another run" };
  try {
    const requestId = await withCostContext({ kind: "reel_builder", estimateUsd: reelPriceUsd(take.seconds) }, () => renderFal().submit(REEL_ENDPOINT, {
      prompt: take.prompt, reference_image_urls: urls, aspect_ratio: direction.shape === "wide" ? "16:9" : "9:16", duration: take.seconds, resolution: REEL_RESOLUTION,
    }));
    await setTake(take.id, ["sending", "unresolved"], { status: "rendering", requestId, error: null });
    return requestId;
  } catch (err) {
    rethrowIfOwnershipLost(err);
    logger.warn({ err, takeId: take.id }, "[reels] a render was not accepted");
    if (aiPauseReasonOf(err)) return fail(take.id, ["sending"], "AI work is paused, so nothing was sent.");
    const why = refusal(err);
    if (why) return fail(take.id, ["sending"], why);
    // Any other 4xx is fal saying no; a 5xx or a broken connection may have been accepted.
    if (err instanceof FalHttpError && err.status < 500) return fail(take.id, ["sending"], `fal turned the request away (${err.status}), so nothing was rendered.`);
    return unresolved(take.id, `(${words(err)})`);
  }
}

async function collect(take: ReelTake, requestId: string): Promise<HandlerResult> {
  const until = Date.now() + waitLimitMs;
  try {
    while (FAL_PENDING_STATUSES.has(await renderFal().status(REEL_ENDPOINT, requestId))) {
      if (Date.now() > until) return { ok: false, error: "the clip is still rendering" };
      await new Promise((r) => setTimeout(r, pollMs));
    }
  } catch (err) {
    rethrowIfOwnershipLost(err);
    return { ok: false, error: `the render's progress could not be read: ${words(err)}` };
  }
  let url: string | undefined;
  try {
    const out = (await renderFal().result(REEL_ENDPOINT, requestId)) as { video?: { url?: unknown } } | null;
    url = typeof out?.video?.url === "string" ? out.video.url : undefined;
  } catch (err) {
    const why = refusal(err);
    return why ? fail(take.id, ["rendering"], why) : { ok: false, error: `the clip could not be read: ${words(err)}` };
  }
  if (!url) return fail(take.id, ["rendering"], "Muse finished without a clip.");
  try {
    const buffer = await downloadToBuffer(url);
    const subPath = `reel-takes/${take.id}.mp4`;
    // Write-once: a run stopped between storing and recording finds its file already there.
    const videoPath = await storage.uploadObjectBuffer({ subPath, buffer, contentType: "video/mp4" }).catch((err: unknown) => {
      if ((err as { code?: unknown } | null)?.code === 412) return `/objects/${subPath}`;
      throw err;
    });
    await setTake(take.id, ["rendering"], { status: "done", videoPath, error: null });
    return { ok: true, result: { takeId: take.id } };
  } catch (err) {
    return { ok: false, error: `the clip could not be saved: ${words(err)}` };
  }
}

export async function runReelTake(payload: unknown): Promise<HandlerResult> {
  const id = (payload as { takeId?: unknown } | null)?.takeId;
  if (typeof id !== "number") return terminalFailure("bad_payload", "reel_take: bad payload");
  const take = await readTake(id);
  if (!take) return terminalFailure("take_missing", "the take is gone");
  if (take.status === "sending") return unresolved(id, "The server stopped while it was being sent.");
  if (take.status === "rendering" && take.requestId) return collect(take, take.requestId);
  if (take.status !== "saved") return { ok: true, result: { takeId: id } };
  const sent = await submit(take);
  return typeof sent === "string" ? collect({ ...take, status: "rendering" }, sent) : sent;
}

export function registerReelTakeHandler(): void {
  // Execution limit: one submission, up to 15 minutes of waiting (a clip takes about one), then the download, plus margin.
  registerJobHandler(REEL_TAKE_QUEUE, { run: runReelTake }, { lane: "render", executionLimitMs: 25 * 60_000, ...RESUMES_FROM_CHECKPOINTS });
}
