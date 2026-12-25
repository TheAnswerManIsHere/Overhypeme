/**
 * @purpose "Max it" from a meme (PLAN_PHASE17_MEME_MAXIT.md D2, D8): what a meme's page shows about it, and the press. A meme's source decides what is maxed: its maker's Overhype, through the Overhype's own start (one run per picture, whichever page pressed), or the uploaded photo it was made from, through the photo's start. Only the meme's owner, holding `max_it`, on their own live, unrestricted meme with a recorded watermark choice (Q2: 1), may start it; everyone else learns only whether the meme's larger file is published. The owner's answer covers both steps: the source's run (working, failed, done) and the meme's own larger file (preparing, failed after its free retries, done), read from the same rules the press and the redraw enforce.
 * @subsystem studio
 */
import type { Request } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { pictureEnlargementsTable, uploadImageMetadataTable } from "@workspace/db/schema";
import { can, principalFromRequest } from "../featureAccess";
import { loadOverhypeById } from "../overhypes";
import { countryOf, someoneElseRefusal } from "../memberPictures/someoneElse";
import { allowanceView, enlargementAllowance, type AllowanceView } from "./allowance";
import {
  EnlargementRefusedError, EnlargementSourceUnreadableError, maxablePhotoRefusal, pictureRefusal, runsOfSource, sizeVerdictFor, sourceSizeOf,
  startEnlargement, startPhotoEnlargement,
  type EnlargementRefusal, type RunSource,
} from "./start";
import { enlargementFailureWords } from "./view";
import { MEME_REDRAW_MAX_FAILURES, largerMemeWouldGrow, memeRedrawState, scheduleMemeRedraws } from "./memes";

/** The meme fields the rule reads. */
export interface MemeForMaxIt {
  id: number;
  permalinkSlug: string;
  factId: number;
  createdById: string | null;
  /** The recorded watermark choice: null for every meme saved before PR #2019, never redrawn (Q2: 1). */
  watermark: boolean | null;
  bakedAt: Date | null;
  isLive: boolean;
  restricted: boolean;
  /** Moderation status: anything but null or `live` (quarantined, rejected) is not maxable, as `itemAccess` reads it. */
  status: string | null;
  imageSource: unknown;
}

/** What a meme was made from, as Max it reads it; null for a meme with no picture of the member's (D1). */
export type MemeSource = RunSource;

export function memeSourceOf(meme: Pick<MemeForMaxIt, "imageSource">): MemeSource | null {
  const s = meme.imageSource as { type?: unknown; aiImageId?: unknown; uploadKey?: unknown } | null;
  if (s?.type === "ai_picture" && s.aiImageId != null && Number.isInteger(Number(s.aiImageId))) return { kind: "overhype", imageId: Number(s.aiImageId) };
  // An "identity" source is saved as its upload (Settled Decisions), so every photo meme reads `upload`.
  if (s?.type === "upload" && typeof s.uploadKey === "string" && s.uploadKey) return { kind: "photo", photoPath: s.uploadKey };
  return null;
}

/** Why a meme's Max it cannot start: the source's reasons, and `before_max_it` (`EnlargementRefusal` carries both). */
export type MemeMaxItRefusal = EnlargementRefusal;

/** Where a meme's Max it stands for its owner (D8). */
export type MemeMaxItState =
  /** Nothing has happened: `available` says whether it can start, `reason` why not. */
  | "idle"
  /** The source is being maxed. */
  | "working"
  /** The source is maxed; the meme's larger file is being made (its free retries included). */
  | "preparing"
  /** The meme's larger file is published. */
  | "done"
  /** The source's last run failed: `failure` says why, and it may start again. */
  | "source_failed"
  /** The source is maxed but the meme's larger file failed after its free retries: "Try again", free. */
  | "redraw_failed"
  /** The source is maxed but left (deleted or restricted) before the meme's larger file was made. */
  | "source_gone";

export interface MemeMaxItView {
  /** The meme's larger file is published: its full-screen view and download are the larger one. Everyone reads this. */
  maxed: boolean;
  /** The viewer owns the meme: only then do the fields below say anything about its source or the allowance. */
  mine: boolean;
  state: MemeMaxItState | null;
  /** What the meme's source is, for the owner's words; null for everyone else. */
  sourceKind: MemeSource["kind"] | null;
  failure: string | null;
  /** A press would start (or, at `redraw_failed`, schedule) something now. */
  available: boolean;
  reason: MemeMaxItRefusal | null;
  /** "Max it anyway" is offered: the only reason is `not_needed` (D3). */
  canOverride: boolean;
  /** The owner holds `max_it`. */
  entitled: boolean;
  allowance: AllowanceView | null;
}

/** The latest run of a meme's source, whatever its state. */
async function latestRunOf(source: MemeSource | null): Promise<{ id: number; state: string; failureCode: string | null; sourceWidth: number | null; sourceHeight: number | null } | null> {
  if (!source) return null;
  const t = pictureEnlargementsTable;
  const [r] = await db.select({ id: t.id, state: t.state, failureCode: t.failureCode, sourceWidth: t.sourceWidth, sourceHeight: t.sourceHeight }).from(t)
    .where(runsOfSource(source)).orderBy(desc(t.id)).limit(1);
  return r ?? null;
}

/** The meme's larger file failed after its free retries: only the owner's "Try again" schedules another (D8). */
const redrawExhausted = (redraw: Awaited<ReturnType<typeof memeRedrawState>>) =>
  redraw.eligible && redraw.latest === "failed" && redraw.failures >= MEME_REDRAW_MAX_FAILURES;

/**
 * `already_largest` when maxing a source of this size could not make this meme's file larger (Q1: 1): a source
 * far wider than the meme's frame. Read from the source as the renderer draws it; null when it may grow or
 * cannot be told now (the start and the redraw decide then).
 */
async function growthRefusal(slug: string, size: { width: number; height: number } | null): Promise<"already_largest" | null> {
  if (!size) return null;
  return (await largerMemeWouldGrow(slug, size)) === false ? "already_largest" : null;
}

/** A source's size as the renderer draws it, or null when it cannot be read now. */
async function drawnSizeOrNull(objectPath: string): Promise<{ width: number; height: number } | null> {
  try {
    return await sourceSizeOf(objectPath);
  } catch (err) {
    if (err instanceof EnlargementSourceUnreadableError || err instanceof EnlargementRefusedError) return null;
    throw err;
  }
}

const sourcePathOf = async (source: MemeSource): Promise<string | null> =>
  source.kind === "photo" ? source.photoPath : (await loadOverhypeById(source.imageId))?.storagePath ?? null;

/** The meme's own refusal, before its source is read: not the viewer's, not live, held by moderation, or saved before Max it for memes. */
function memeRefusal(meme: MemeForMaxIt, req: Request): MemeMaxItRefusal | null {
  if (!req.user || meme.createdById !== req.user.id) return "not_found";
  if (!meme.isLive || meme.restricted || !meme.bakedAt) return "not_available";
  // The same moderation reading as `itemAccess` (memeVisibility.ts): only a live status is maxable (D2).
  if (meme.status !== null && meme.status !== "live") return "not_available";
  if (meme.watermark == null) return "before_max_it";
  return null;
}

/**
 * Why the source cannot be maxed now, in the order the start reads it, or null when it can; the size rule
 * included. `entitled` is the caller's, read once.
 */
async function sourceRefusal(source: MemeSource | null, req: Request, entitled: boolean, slug: string): Promise<EnlargementRefusal | null> {
  if (!source) return "not_available";
  const userId = req.user!.id;
  if (source.kind === "overhype") {
    const o = await loadOverhypeById(source.imageId);
    return pictureRefusal(o, req)
      ?? (!entitled ? "not_entitled" : null)
      ?? (o!.someone ? await someoneElseRefusal(countryOf(req), userId) : null)
      ?? (await sizeVerdictFor(o!.storagePath))?.verdict
      ?? (await growthRefusal(slug, await drawnSizeOrNull(o!.storagePath)));
  }
  const [refusal, [u]] = await Promise.all([
    maxablePhotoRefusal(userId, source.photoPath),
    db.select({ width: uploadImageMetadataTable.width, height: uploadImageMetadataTable.height }).from(uploadImageMetadataTable)
      .where(eq(uploadImageMetadataTable.objectPath, source.photoPath)).limit(1),
  ]);
  if (refusal) return refusal;
  if (!entitled) return "not_entitled";
  return (await sizeVerdictFor(source.photoPath, u ?? null))?.verdict
    ?? (await growthRefusal(slug, await drawnSizeOrNull(source.photoPath)));
}

/** What `meme`'s page shows about Max it to the caller; `maxed` is whether its larger file is published. */
export async function memeMaxItView(req: Request, meme: MemeForMaxIt, maxed: boolean, now = new Date()): Promise<MemeMaxItView> {
  const none = { sourceKind: null, failure: null, available: false, reason: null, canOverride: false, entitled: false, allowance: null } as const;
  if (!req.user || meme.createdById !== req.user.id) return { maxed, mine: false, state: null, ...none };
  const source = memeSourceOf(meme);
  const [entitled, run] = await Promise.all([can(principalFromRequest(req), "max_it"), maxed ? null : latestRunOf(source)]);
  if (maxed) return { maxed, mine: true, state: "done", ...none, entitled };
  // An owner without `max_it` sees the locked offer and nothing of a run or the allowance (D9), a run under way included.
  if (!entitled) return { maxed, mine: true, state: "idle", ...none, sourceKind: source?.kind ?? null, reason: "not_entitled" };
  const own = memeRefusal(meme, req);
  const sourceKind = source?.kind ?? null;
  const base = { maxed, mine: true as const, sourceKind, entitled, canOverride: false, failure: null, allowance: null };

  if (run?.state === "queued" || run?.state === "running") return { ...base, state: "working", available: false, reason: null };
  if (run?.state === "done") {
    // The source is maxed; what is left is the meme's own larger file (D5, D9).
    if (own) return { ...base, state: "idle", available: false, reason: own };
    // A meme its source's enlargement cannot make larger is told so, never offered a pointless try again (Q1: 1).
    const grows = await growthRefusal(meme.permalinkSlug, run.sourceWidth && run.sourceHeight ? { width: run.sourceWidth, height: run.sourceHeight } : null);
    if (grows) return { ...base, state: "idle", available: false, reason: grows };
    const redraw = await memeRedrawState(meme.id, run.id);
    if (!redraw.eligible) return { ...base, state: "source_gone", available: false, reason: null };
    if (redrawExhausted(redraw)) return { ...base, state: "redraw_failed", available: true, reason: null };
    return { ...base, state: "preparing", available: false, reason: null };
  }

  // Independent reads, together: the allowance, and the source's own refusal (the meme's comes first, read already).
  const [allowance, sourceReason] = await Promise.all([
    entitled ? enlargementAllowance(req.user.id, db, now) : null,
    own ? null : sourceRefusal(source, req, entitled, meme.permalinkSlug),
  ]);
  const reason: MemeMaxItRefusal | null = own ?? sourceReason
    ?? (allowance && allowance.used >= allowance.limit ? "over_limit" : null);
  return {
    ...base,
    state: run?.state === "failed" ? "source_failed" : "idle",
    failure: run?.state === "failed" ? enlargementFailureWords(run.failureCode, source?.kind === "photo" ? "photo" : "AI Image") : null,
    available: reason === null,
    reason,
    canOverride: reason === "not_needed",
    allowance: allowance ? allowanceView(allowance) : null,
  };
}

/** What a press from a meme did: started (or answered) the source's run, or scheduled the meme's free redraw. */
export type MemeMaxItStarted = { run: { id: number; state: string } } | { redraw: "scheduled" };

/**
 * A press of Max it on `meme` (D2). The meme is checked here; the source by its own start, so the Overhype's
 * page and the meme's can never make two runs for one picture. Once the source is maxed, a press after the
 * meme's free retries ran out schedules one more, free (D8). Throws `EnlargementRefusedError` (its reason may
 * be `before_max_it`) when the rule refuses.
 */
export async function startMaxItFromMeme(input: { req: Request; meme: MemeForMaxIt; requestId: string; override?: boolean }): Promise<MemeMaxItStarted> {
  const { req, meme, requestId } = input;
  const own = memeRefusal(meme, req);
  if (own) throw new EnlargementRefusedError(own);
  const source = memeSourceOf(meme);
  if (!source) throw new EnlargementRefusedError("not_available");

  const run = await latestRunOf(source);
  if (run?.state === "done") {
    // The free "Try again" is Max it too: Legendary only (D9); a fresh start checks it in the source's own start.
    if (!(await can(principalFromRequest(req), "max_it"))) throw new EnlargementRefusedError("not_entitled");
    const grows = await growthRefusal(meme.permalinkSlug, run.sourceWidth && run.sourceHeight ? { width: run.sourceWidth, height: run.sourceHeight } : null);
    if (grows) throw new EnlargementRefusedError(grows);
    const redraw = await memeRedrawState(meme.id, run.id);
    if (redrawExhausted(redraw)) {
      await db.transaction((tx) => scheduleMemeRedraws(tx, { memeId: meme.id }, 1, true));
    }
    return { redraw: "scheduled" };
  }
  // Nothing is reserved for a meme the enlargement could not make larger (Q1: 1); its source's size decides.
  if (!run || run.state === "failed") {
    const path = await sourcePathOf(source);
    const grows = path ? await growthRefusal(meme.permalinkSlug, await drawnSizeOrNull(path)) : null;
    if (grows) throw new EnlargementRefusedError(grows);
  }

  if (source.kind === "overhype") {
    const o = await loadOverhypeById(source.imageId);
    if (!o) throw new EnlargementRefusedError("not_available");
    const started = await startEnlargement({ req, slug: o.slug, requestId, override: input.override === true });
    return { run: { id: started.id, state: started.state } };
  }
  const started = await startPhotoEnlargement({ req, photoPath: source.photoPath, factId: meme.factId, requestId, override: input.override === true });
  return { run: { id: started.id, state: started.state } };
}
