/**
 * @purpose The closed set of named copy sizes and the one per-kind applicability table that generation, serving, backfill and repair all read (plan PLAN_SCREEN_SIZE_COPIES.md, Settled Decisions; Issue #2017), and the resize itself: a copy keeps its source's format family, transparency and animation, is oriented, and is never upscaled.
 * @subsystem media
 */
import sharp, { type Metadata, type OutputInfo } from "sharp";
import { COPY_SIZES, type CopySize } from "@workspace/db/schema";

export { COPY_SIZES, type CopySize };

/** How a size bounds its copy: a centre square crop of `side`, or the whole picture inside `w`×`h`. */
export type SizeRule = { crop: "square"; side: number } | { crop: "none"; w: number; h: number };

export const SIZE_RULES: Readonly<Record<CopySize, SizeRule>> = {
  // A profile photo's avatar: the same centre framing `object-cover` shows (Profile draws a 120 CSS px square).
  avatar: { crop: "square", side: 320 },
  thumb: { crop: "none", w: 160, h: 160 },
  tile: { crop: "none", w: 640, h: 640 },
  screen: { crop: "none", w: 1600, h: 1600 },
  // The Open Graph large card: a portrait is bounded by its height.
  og: { crop: "none", w: 1200, h: 1200 },
};

/** What kind of stored picture a source is, for the applicability table. */
export type SourceKind = "member_upload" | "meme_bake" | "overhype";

/**
 * The one applicability table. Member uploads have no `screen` (a photo's own views use the original); memes
 * and Overhypes are never cropped (their "Made with AI" label sits near a corner); an Overhype's `screen` is
 * its served file itself.
 */
export const APPLICABLE_SIZES: Readonly<Record<SourceKind, readonly CopySize[]>> = {
  member_upload: ["avatar", "thumb", "tile"],
  meme_bake: ["thumb", "tile", "screen", "og"],
  overhype: ["thumb", "tile", "og"],
};

/**
 * The kinds this release makes copies of, through every producer, read-triggered repair included. Phase 1:
 * member uploads only; memes and Overhypes keep today's behaviour until Phase 2.
 */
export const GENERATED_KINDS: readonly SourceKind[] = ["member_upload"];

function isCopySize(v: unknown): v is CopySize {
  return typeof v === "string" && (COPY_SIZES as readonly string[]).includes(v);
}

/**
 * A request's `size` query value: absent (no size: the route behaves exactly as today), a named size, or
 * invalid (a 400, before any read). Only one value is accepted; a repeated parameter is invalid.
 */
export function parseSizeParam(raw: unknown): { ok: true; size: CopySize | null } | { ok: false } {
  if (raw === undefined) return { ok: true, size: null };
  return isCopySize(raw) ? { ok: true, size: raw } : { ok: false };
}

/** True when the source already fits the size's bound, so the size serves the source itself (never upscaled). */
export function withinBound(size: CopySize, width: number, height: number): boolean {
  const rule = SIZE_RULES[size];
  if (rule.crop === "square") return width <= rule.side && height <= rule.side && width === height;
  return width <= rule.w && height <= rule.h;
}

/** A copy's format family, named for its stored extension and type: JPEG from JPEG; PNG, WebP and GIF kept. */
export type CopyFormat = "jpeg" | "png" | "webp" | "gif";
const EXT: Record<CopyFormat, string> = { jpeg: "jpg", png: "png", webp: "webp", gif: "gif" };
export function extOf(format: CopyFormat): string {
  return EXT[format];
}

export interface ResizedCopy {
  bytes: Buffer;
  format: CopyFormat;
  width: number;
  height: number;
}

/** Thrown for a source sharp cannot read, or one in a format a copy cannot keep. */
export class UnreadableSourceError extends Error {}

/**
 * Make the copy's pixels from the exact source bytes: oriented, to the size's rule, in the source's format
 * family, transparency and animation kept, never larger than the source in either dimension. The caller has
 * already ruled out a source within the bound. Marks (stamp, watermark) are not this function's: a member
 * upload is never marked, and Phase 2's marked kinds add theirs after.
 */
export async function resizeForSize(source: Buffer, size: CopySize): Promise<ResizedCopy> {
  let meta: Metadata;
  try {
    meta = await sharp(source, { failOn: "none" }).metadata();
  } catch (err) {
    throw new UnreadableSourceError(err instanceof Error ? err.message : String(err));
  }
  const format = familyOf(meta.format);
  if (!format) throw new UnreadableSourceError(`a copy cannot keep the format "${meta.format ?? "unknown"}"`);
  const animated = (format === "gif" || format === "webp") && (meta.pages ?? 1) > 1;
  // `autoOrient` applies the EXIF orientation before any geometry, so width/height below are as displayed.
  let img = sharp(source, { failOn: "none", animated }).autoOrient();
  const oriented = orientedSize(meta);
  const rule = SIZE_RULES[size];
  if (rule.crop === "square") {
    const side = Math.min(rule.side, oriented.width, oriented.height);
    img = img.resize({ width: side, height: side, fit: "cover", position: "centre", withoutEnlargement: true });
  } else {
    img = img.resize({ width: rule.w, height: rule.h, fit: "inside", withoutEnlargement: true });
  }
  switch (format) {
    case "jpeg": img = img.jpeg({ quality: 85, mozjpeg: true }); break;
    case "png": img = img.png({ compressionLevel: 9 }); break;
    case "webp": img = img.webp({ quality: 85 }); break;
    case "gif": img = img.gif(); break;
  }
  const { data, info } = await img.toBuffer({ resolveWithObject: true });
  // An animated image reports the stacked height of all its frames; one frame's is `pageHeight`.
  const height = animated ? (info as OutputInfo & { pageHeight?: number }).pageHeight ?? info.height : info.height;
  return { bytes: data, format, width: info.width, height };
}

function familyOf(format: string | undefined): CopyFormat | null {
  if (format === "jpeg" || format === "jpg") return "jpeg";
  if (format === "png") return "png";
  if (format === "webp") return "webp";
  if (format === "gif") return "gif";
  return null;
}

/** The source's displayed size: EXIF orientations 5 to 8 swap width and height. */
export function orientedSize(meta: Pick<Metadata, "width" | "height" | "orientation" | "pageHeight" | "pages">): { width: number; height: number } {
  const w = meta.width ?? 0;
  const h = (meta.pages ?? 1) > 1 && meta.pageHeight ? meta.pageHeight : meta.height ?? 0;
  return (meta.orientation ?? 1) >= 5 ? { width: h, height: w } : { width: w, height: h };
}
