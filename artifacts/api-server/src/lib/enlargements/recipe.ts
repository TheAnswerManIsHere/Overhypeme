/**
 * @purpose "Max it"'s pinned recipe (Phase 17 plan 3, M4; Amendments 1 and 2): the two upscalers in the order a run uses them (SeedVR2, then Bria when SeedVR2 refuses the picture, Q91: 1), each one's exact input, the size a result must have, and what a submission is expected to cost. The one statement of the recipe the job, the pricer and the tests read.
 * @subsystem visual-pipeline
 */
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

/** The copy of a finished Overhype handed to fal expires after a day in any case (Privacy: "fal-enlargement-source"). */
export const ENLARGEMENT_UPLOAD_LIFECYCLE = 24 * 60 * 60;
/**
 * The copy is kept at least this long, then goes: a run submits within seconds of uploading it, and a
 * resumed run collects its submission without it. Ended early when the run is done or has failed.
 */
export const ENLARGEMENT_COPY_HOLD_MS = 45 * 60_000;

/** How far a result's side may be from the intended size, in pixels (rounding at the upscaler). */
export const SIZE_TOLERANCE_PX = 2;

/** The factor in force: twice, three times… each side, as David chose it (Amendment 1; Q96). */
export function enlargementFactor(): number {
  return CODE_SETTINGS.maxItFactor;
}

/** The exact input one endpoint is sent for a picture at `imageUrl`. */
export function enlargementInput(endpoint: EnlargementEndpoint, imageUrl: string, factor: number): Record<string, unknown> {
  if (endpoint === SEEDVR_ENDPOINT) {
    return { image_url: imageUrl, upscale_mode: "factor", upscale_factor: factor, output_format: ENLARGEMENT_OUTPUT_FORMAT };
  }
  return { image_url: imageUrl, upscale_factor: factor, output_format: ENLARGEMENT_OUTPUT_FORMAT };
}

export interface Size { width: number; height: number }

/** The size a result must have: each side times the factor, rounded. */
export function intendedSize(source: Size, factor: number): Size {
  return { width: Math.round(source.width * factor), height: Math.round(source.height * factor) };
}

/**
 * A result is the intended size, each side within the tolerance of the source's side times the factor
 * (M4). That is also the aspect-ratio check: each side is pinned to its own scaled side, so the ratio
 * can differ only by the upscaler's rounding. A result that is not publishes nothing.
 */
export function resultSizeOk(source: Size, result: Size, factor: number): boolean {
  const want = intendedSize(source, factor);
  return Math.abs(result.width - want.width) <= SIZE_TOLERANCE_PX && Math.abs(result.height - want.height) <= SIZE_TOLERANCE_PX;
}

/** fal's rates, as last read (2026-12-17): SeedVR2 $0.001 a megapixel of output; Bria $0.08 a picture. */
export const SEEDVR_USD_PER_MEGAPIXEL = 0.001;
export const BRIA_USD_PER_PICTURE = 0.08;

/**
 * What one submission is expected to cost, for the account gate and when no published rate is fresh.
 * SeedVR2 bills the output's megapixels (rounded up, as `falCallPrice` prices a megapixel unit).
 */
export function expectedSubmissionUsd(endpoint: EnlargementEndpoint, output: Size): number {
  if (endpoint === BRIA_ENDPOINT) return BRIA_USD_PER_PICTURE;
  return SEEDVR_USD_PER_MEGAPIXEL * Math.ceil((output.width * output.height) / 1_000_000);
}
