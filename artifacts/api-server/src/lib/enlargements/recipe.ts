/**
 * @purpose "Max it"'s pinned recipe (Phase 17 plan 3, M4; Amendments 1 and 2; PLAN_PHASE17_MEME_MAXIT.md D3): the two upscalers in the order a run uses them (SeedVR2, then Bria when SeedVR2 refuses the picture, Q91: 1, and only within Bria's input limits), each one's exact input, which sources may be maxed by size (too small, not needed, not needed and final), the output a run plans (the source's ratio, at most the factor a side, at most 36 MP), the size each upscaler returns for that output and the check a result must pass (SeedVR2 rounds its sides up, Issue #2073), and what a submission is expected to cost by endpoint and output size. The one statement of the recipe the start, the job, the pricers and the tests read.
 * @subsystem visual-pipeline
 */
import { MIN_PHOTO_SHORT_SIDE_PX } from "@workspace/api-zod";
import { ENLARGEMENT_MAX_PIXELS } from "@workspace/db/schema";
import { CODE_SETTINGS } from "../codeSettings";

/** SeedVR2 (Q88, confirmed head to head, Q89): factor mode, PNG. */
export const SEEDVR_ENDPOINT = "fal-ai/seedvr/upscale/image";
/** Bria Upscale Exact, for a picture SeedVR2 refuses (Q91: 1), with the factor set explicitly. */
export const BRIA_ENDPOINT = "bria/upscale/image/exact";
/** The endpoints a run may use, in order. */
export const ENLARGEMENT_ENDPOINTS = [SEEDVR_ENDPOINT, BRIA_ENDPOINT] as const;
export type EnlargementEndpoint = (typeof ENLARGEMENT_ENDPOINTS)[number];

export const ENLARGEMENT_QUEUE = "picture_enlargement";
/** The output format both upscalers are asked for: lossless, so the larger original keeps what the model drew. */
export const ENLARGEMENT_OUTPUT_FORMAT = "png";

/** The copy of a finished AI Image handed to fal expires after a day in any case (Privacy: "fal-enlargement-source"). */
export const ENLARGEMENT_UPLOAD_LIFECYCLE = 24 * 60 * 60;
/**
 * The hold written on the copy's record. The copy follows its run (`enlargement_id`, Issue #1993): kept
 * while the run is queued or running, deleted once it is done or has failed. The hold decides only for a
 * release that does not read that column (a publish's overlap, a rollback).
 */
export const ENLARGEMENT_COPY_HOLD_MS = 45 * 60_000;

/** How far a result's side may be from the intended size, in pixels (rounding at the upscaler). */
export const SIZE_TOLERANCE_PX = 2;

/** The factor in force: twice, three times… each side, as David chose it (Amendment 1; Q96). The most a run enlarges a side. */
export function enlargementFactor(): number {
  return CODE_SETTINGS.maxItFactor;
}

/**
 * Below this on its shorter side a picture is too small to max (Q5: 2): the
 * product's one minimum photo size, shared with every upload and AI path
 * (plan PLAN_MIN_PHOTO_SIZE.md, Settled Decisions).
 */
export const MAX_IT_MIN_SIDE_PX = MIN_PHOTO_SHORT_SIDE_PX;
/** From this on its shorter side a picture is already large: "not needed", with an override (Q101: 1). */
export const MAX_IT_NOT_NEEDED_SIDE_PX = 3_000;
/** From this many pixels a picture is "not needed" with no override (Q108: 1). */
export const MAX_IT_NO_OVERRIDE_PX = 24_000_000;

/** Why a source's size keeps it from being maxed, or null when it may be (D3). */
export type SizeVerdict = "too_small" | "not_needed" | "not_needed_final";

/**
 * The size rule, in the order a member reads it: too small first, then so large that maxing is not
 * needed and cannot be overridden, then large enough that it is not needed but may be overridden.
 */
export function sizeVerdict(source: Size): SizeVerdict | null {
  const shorter = Math.min(source.width, source.height);
  if (shorter < MAX_IT_MIN_SIDE_PX) return "too_small";
  if (source.width * source.height >= MAX_IT_NO_OVERRIDE_PX) return "not_needed_final";
  if (shorter >= MAX_IT_NOT_NEEDED_SIDE_PX) return "not_needed";
  return null;
}

/** Whether `verdict` refuses a run, given the member's override ("Max it anyway" lifts only `not_needed`). */
export function sizeRefuses(verdict: SizeVerdict | null, override: boolean): boolean {
  return verdict !== null && !(verdict === "not_needed" && override);
}

/** The factor the run stores (`numeric(4,2)`): two decimals, never rounded up. */
const twoDecimalsDown = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

/**
 * What a run makes from a source (D3): the source's ratio, each side at most `maxFactor` times, at most
 * ENLARGEMENT_MAX_PIXELS. The factor is the one sent to the upscaler and stored on the run (two decimals);
 * the output is that factor applied. The ceiling holds for what the upscaler returns, its rounding
 * included (`returnedSize`), so a result is never refused for the plan's own size. Never less than 1: a
 * source already over the ceiling is refused by `sizeVerdict` before any run is planned.
 */
export function plannedEnlargement(source: Size, maxFactor = enlargementFactor()): { factor: number; output: Size } {
  let factor = twoDecimalsDown(Math.min(maxFactor, Math.sqrt(ENLARGEMENT_MAX_PIXELS / (source.width * source.height))));
  factor = Math.max(1, factor);
  let output = intendedSize(source, factor);
  while (factor > 1 && !ENLARGEMENT_ENDPOINTS.every((e) => withinCeiling(returnedSize(e, output)))) {
    factor = twoDecimalsDown(factor - 0.01);
    output = intendedSize(source, factor);
  }
  return { factor, output };
}

/** Bria Upscale Exact's published input limits (fal's schema, read 2026-12-18): 256 px a side, 16.8 MP. */
export const BRIA_MIN_SIDE_PX = 256;
export const BRIA_MAX_INPUT_PX = 16_800_000;

/** Whether Bria may be sent this source: outside its limits a SeedVR2 refusal ends the run (D3). */
export function briaAccepts(source: Size): boolean {
  return Math.min(source.width, source.height) >= BRIA_MIN_SIDE_PX && source.width * source.height <= BRIA_MAX_INPUT_PX;
}

/** The endpoints a run may use for this source, in order. */
export function endpointsFor(source: Size): EnlargementEndpoint[] {
  return briaAccepts(source) ? [...ENLARGEMENT_ENDPOINTS] : [SEEDVR_ENDPOINT];
}

/** The exact input one endpoint is sent for a picture at `imageUrl`. */
export function enlargementInput(endpoint: EnlargementEndpoint, imageUrl: string, factor: number): Record<string, unknown> {
  if (endpoint === SEEDVR_ENDPOINT) {
    return { image_url: imageUrl, upscale_mode: "factor", upscale_factor: factor, output_format: ENLARGEMENT_OUTPUT_FORMAT };
  }
  return { image_url: imageUrl, upscale_factor: factor, output_format: ENLARGEMENT_OUTPUT_FORMAT };
}

export interface Size { width: number; height: number }

/** The output a run plans: each side times the factor, rounded. Bria returns exactly this; SeedVR2 rounds it up. */
export function intendedSize(source: Size, factor: number): Size {
  return { width: Math.round(source.width * factor), height: Math.round(source.height * factor) };
}

const withinCeiling = (size: Size) => size.width * size.height <= ENLARGEMENT_MAX_PIXELS;

/** SeedVR2 returns each side rounded up to a multiple of this (measured 2026-12-21, Issue #2073). */
export const SEEDVR_SIDE_MULTIPLE_PX = 16;

/**
 * The size `endpoint` returns for a planned output: SeedVR2 rounds each side up to a multiple of 16 and
 * stretches the whole picture to fill it, so its ratio is off by up to 15 px a side; Bria returns the
 * planned size. The larger Overhype is drawn at the planned ratio, not the returned one (overhypes.ts).
 */
export function returnedSize(endpoint: EnlargementEndpoint, planned: Size): Size {
  if (endpoint !== SEEDVR_ENDPOINT) return planned;
  const up = (side: number) => Math.ceil(side / SEEDVR_SIDE_MULTIPLE_PX) * SEEDVR_SIDE_MULTIPLE_PX;
  return { width: up(planned.width), height: up(planned.height) };
}

/**
 * Whether `result` is `endpoint`'s answer to a planned output (M4): each side from the planned one to the
 * one the endpoint rounds it to, within the tolerance, and at most ENLARGEMENT_MAX_PIXELS by its actual
 * size (D3). That is also the aspect-ratio check: each side is pinned to its own planned side, so the
 * ratio can differ only by the upscaler's rounding. A result that is not publishes nothing.
 */
export function resultSizeOk(endpoint: EnlargementEndpoint, planned: Size, result: Size): boolean {
  const most = returnedSize(endpoint, planned);
  const sideOk = (side: number, from: number, to: number) => side >= from - SIZE_TOLERANCE_PX && side <= to + SIZE_TOLERANCE_PX;
  return sideOk(result.width, planned.width, most.width)
    && sideOk(result.height, planned.height, most.height)
    && withinCeiling(result);
}

/**
 * fal's rates, as last read: SeedVR2 $0.001 a megapixel of output (2026-12-17); Bria $0.08 a picture up
 * to 24 MP of output and $0.16 above (fal's page, read 2026-12-18).
 */
export const SEEDVR_USD_PER_MEGAPIXEL = 0.001;
export const BRIA_USD_PER_PICTURE = 0.08;
/** Above this many pixels of output, a Bria picture is billed as two. */
export const BRIA_LARGE_OUTPUT_PX = 24_000_000;

/**
 * How many of an endpoint's per-picture units one submission is billed: two for a Bria output above
 * BRIA_LARGE_OUTPUT_PX, else one. A per-megapixel rate (SeedVR2) is sized by the output instead.
 */
export function pictureUnits(endpoint: string, output: Size): number {
  return endpoint === BRIA_ENDPOINT && output.width * output.height > BRIA_LARGE_OUTPUT_PX ? 2 : 1;
}

/**
 * The units a cached rate in `unit` is multiplied by for one submission to `endpoint` making `output`
 * (D3): a per-picture rate by `pictureUnits`, a per-megapixel rate not at all (`falCallPrice` sizes it).
 * The one rule both pricers apply, so a cached flat rate never prices a large output as a small one.
 */
export function rateUnits(endpoint: string, unit: string, output: Size | null | undefined): number {
  return output && !/megapixel/i.test(unit) ? pictureUnits(endpoint, output) : 1;
}

/**
 * What one submission is expected to cost, for the account gate and when no published rate is fresh.
 * SeedVR2 bills the output's megapixels (rounded up, as `falCallPrice` prices a megapixel unit); Bria a
 * picture, two above 24 MP of output.
 */
export function expectedSubmissionUsd(endpoint: EnlargementEndpoint, output: Size): number {
  if (endpoint === BRIA_ENDPOINT) return BRIA_USD_PER_PICTURE * pictureUnits(endpoint, output);
  return SEEDVR_USD_PER_MEGAPIXEL * Math.ceil((output.width * output.height) / 1_000_000);
}
