/**
 * Shared Overhype canvas aspect-ratio constants.
 *
 * The same logical layout coordinate system is used by both the client
 * (preview canvas in `OverhypeBuilder.tsx`) and the server renderer
 * (`overhypeGenerator.ts`). Keeping the constants here guarantees the two
 * never drift apart.
 *
 * Logical units are arbitrary "design pixels" — the actual rendered output
 * is a multiple of these (renders use the cropped source resolution).
 */

export type OverhypeAspectRatio = "landscape" | "square" | "portrait";

export const OVERHYPE_ASPECT_RATIOS: Record<
  OverhypeAspectRatio,
  { w: number; h: number; label: string; ratio: string }
> = {
  landscape: { w: 800, h: 450, label: "Landscape", ratio: "16:9" },
  square:    { w: 600, h: 600, label: "Square",    ratio: "1:1"  },
  portrait:  { w: 450, h: 800, label: "Portrait",  ratio: "9:16" },
};

/** Default aspect ratio when none is specified (e.g. legacy Overhype rows). */
export const DEFAULT_OVERHYPE_ASPECT_RATIO: OverhypeAspectRatio = "landscape";
